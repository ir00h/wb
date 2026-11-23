use alloc::borrow::ToOwned;
use alloc::string::{String, ToString};
use alloc::vec::Vec;

use crate::canvas::{CardPosition, SectionPosition};
use crate::error::Invalid;
use crate::history::VersionId;
use crate::note::{KNOWN_KEYS, Note, Placement, can_keep, clean_body, clean_title, is_plain_key};
use crate::section_path::{SectionPath, same_section_name};
use crate::sections::{SectionRef, SectionTree};
use crate::tag::Tag;
use crate::text;
use crate::wire::{
    BodyChange, Change, ExtraChange, ExtraKey, KeysEdit, NoteEdit, Op, Place, TagsChange,
};

const PARAGRAPH_BREAK: &str = "\n\n";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StaleBase {
    Title,
    Body,
    Tags,
    Source,
    Extra,
    Place,
    Position,
    Section,
    Board,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    Stale(StaleBase),
    Invalid(Invalid),
    NoSection(SectionRef),
}

impl From<StaleBase> for Refused {
    fn from(stale: StaleBase) -> Refused {
        Refused::Stale(stale)
    }
}

impl From<Invalid> for Refused {
    fn from(problem: Invalid) -> Refused {
        Refused::Invalid(problem)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct NoteState {
    pub note: Note,
    pub head: Option<VersionId>,
}

pub fn edit_note(note: &Note, edit: &NoteEdit) -> Result<Note, Refused> {
    let mut edited = note.clone();
    if let Some(title) = &edit.title {
        if is_stale(title, &note.title, clean_title) {
            return Err(StaleBase::Title.into());
        }
        edited.title = clean_title(&title.to);
    }
    match &edit.body {
        Some(BodyChange::Set(body)) => {
            if is_stale(body, &note.body, clean_body) {
                return Err(StaleBase::Body.into());
            }
            edited.body = clean_body(&body.to);
        }
        Some(BodyChange::Append { text }) => edited.body = appended(&note.body, text),
        None => {}
    }
    Ok(edited)
}

pub fn set_keys(note: &Note, keys: &KeysEdit) -> Result<Note, Refused> {
    let mut set = note.clone();
    match &keys.tags {
        Some(TagsChange::Set(change)) => {
            if change
                .base
                .as_ref()
                .is_some_and(|base| Tag::list(base) != note.tags)
            {
                return Err(StaleBase::Tags.into());
            }
            set.tags = well_formed(Tag::list(&change.to))?;
        }
        Some(TagsChange::Adjust { add, remove }) => {
            if let Some(missing) = remove.iter().find(|tag| !note.tags.contains(tag)) {
                return Err(Invalid::NoSuchTag {
                    tag: missing.clone(),
                    tags: note.tags.clone(),
                }
                .into());
            }
            set.tags.retain(|tag| !remove.contains(tag));
            for tag in well_formed(Tag::list(add))? {
                if !set.tags.contains(&tag) {
                    set.tags.push(tag);
                }
            }
        }
        None => {}
    }
    if let Some(source) = &keys.source {
        if is_stale(source, &note.source, |source| text::trim(source).to_owned()) {
            return Err(StaleBase::Source.into());
        }
        text::trim(&source.to).clone_into(&mut set.source);
    }
    match &keys.extra {
        Some(ExtraChange::Set(change)) => {
            if change
                .base
                .as_ref()
                .is_some_and(|base| pairs(base) != note.extra)
            {
                return Err(StaleBase::Extra.into());
            }
            set.extra = settable(&change.to)?;
        }
        Some(ExtraChange::Put { keys }) => {
            for (key, value) in settable(keys)? {
                let at = set.extra.iter().position(|(written, _)| *written == key);
                match (at, value.is_empty()) {
                    (Some(at), true) => {
                        set.extra.remove(at);
                    }
                    (Some(at), false) => set.extra[at].1 = value,
                    (None, false) => set.extra.push((key, value)),
                    (None, true) => {}
                }
            }
        }
        None => {}
    }
    Ok(set)
}

pub fn move_note(
    note: &Note,
    place: &Change<Place>,
    sections: &SectionTree,
) -> Result<Note, Refused> {
    if let Some(base) = &place.base
        && !is_at(&note.placement, base, sections)
    {
        return Err(StaleBase::Place.into());
    }
    let section = match &place.to.section {
        None => None,
        Some(SectionRef::Path { path }) => Some(path.clone()),
        Some(reference @ SectionRef::Id { id }) => Some(
            sections
                .path_of(id)
                .filter(|_| sections.contains(id))
                .ok_or_else(|| Refused::NoSection(reference.clone()))?,
        ),
    };
    Ok(Note {
        placement: Placement {
            section,
            stack: place
                .to
                .stack
                .as_deref()
                .map(text::trim)
                .filter(|stack| !stack.is_empty())
                .map(ToOwned::to_owned),
            order: place.to.order.filter(|order| order.is_finite()),
        },
        ..note.clone()
    })
}

fn is_at(placement: &Placement, place: &Place, sections: &SectionTree) -> bool {
    let section = match (&place.section, &placement.section) {
        (None, None) => true,
        (Some(SectionRef::Id { id }), Some(path)) => sections.of_note_line(path) == Some(id),
        (Some(SectionRef::Path { path: named }), Some(path)) => same_path(named, path),
        _ => false,
    };
    let stack = place
        .stack
        .as_deref()
        .map(text::trim)
        .filter(|stack| !stack.is_empty());
    section && stack == placement.stack.as_deref() && place.order == placement.order
}

fn same_path(one: &SectionPath, other: &SectionPath) -> bool {
    one.names().len() == other.names().len()
        && one
            .names()
            .iter()
            .zip(other.names())
            .all(|(one, other)| same_section_name(one, other))
}

#[must_use]
pub fn extra_keys(note: &Note) -> Vec<ExtraKey> {
    note.extra
        .iter()
        .map(|(key, value)| ExtraKey {
            key: key.clone(),
            value: value.clone(),
        })
        .collect()
}

#[must_use]
pub fn inverse(op: &Op, before: Option<&NoteState>, after: Option<&NoteState>) -> Option<Op> {
    match op {
        Op::AddSection { .. }
        | Op::SaveView { .. }
        | Op::ChangeSection { .. }
        | Op::SetBoard { .. } => None,
        Op::AddNote { .. } | Op::RestoreNote { .. } => Some(Op::RemoveNote {
            note: after?.note.id.clone(),
        }),
        Op::RemoveNote { note } => before.map(|_| Op::RestoreNote { note: note.clone() }),
        Op::EditNote { note, .. } => {
            let (before, after) = (&before?.note, &after?.note);
            Some(Op::EditNote {
                note: note.clone(),
                edit: NoteEdit {
                    title: back(&after.title, &before.title),
                    body: back(&after.body, &before.body).map(BodyChange::Set),
                },
            })
        }
        Op::SetKeys { note, .. } => {
            let (before, after) = (&before?.note, &after?.note);
            Some(Op::SetKeys {
                note: note.clone(),
                keys: KeysEdit {
                    tags: back(&after.tags, &before.tags).map(TagsChange::Set),
                    source: back(&after.source, &before.source),
                    extra: back(&extra_keys(after), &extra_keys(before)).map(ExtraChange::Set),
                },
            })
        }
        Op::MoveNote { note, .. } => Some(Op::MoveNote {
            note: note.clone(),
            place: Change {
                base: Some(Place::of(&after?.note.placement)),
                to: Place::of(&before?.note.placement),
            },
        }),
        Op::PlaceCards { cards, sections } => Some(Op::PlaceCards {
            cards: cards
                .iter()
                .map(|card| CardPosition {
                    note: card.note.clone(),
                    from: card.to.clone(),
                    to: card.from.clone(),
                })
                .collect(),
            sections: sections
                .iter()
                .map(|section| SectionPosition {
                    section: section.section.clone(),
                    from: section.to,
                    to: section.from,
                })
                .collect(),
        }),
        Op::SetHead { note, .. } => Some(Op::SetHead {
            note: note.clone(),
            head: Change {
                base: Some(after?.head.as_ref()?.as_str().to_owned()),
                to: before?.head.as_ref()?.as_str().to_owned(),
            },
        }),
    }
}

fn back<T: Clone + PartialEq>(now: &T, then: &T) -> Option<Change<T>> {
    (now != then).then(|| Change {
        base: Some(now.clone()),
        to: then.clone(),
    })
}

fn pairs(keys: &[ExtraKey]) -> Vec<(String, String)> {
    keys.iter()
        .map(|entry| (entry.key.clone(), entry.value.clone()))
        .collect()
}

fn settable(keys: &[ExtraKey]) -> Result<Vec<(String, String)>, Invalid> {
    for entry in keys {
        let reserved = KNOWN_KEYS
            .iter()
            .any(|known| known.eq_ignore_ascii_case(&entry.key));
        if reserved || !is_plain_key(&entry.key) || !can_keep(&entry.key, &entry.value) {
            return Err(Invalid::UnusableKey {
                key: entry.key.clone(),
            });
        }
    }
    Ok(pairs(keys))
}

fn well_formed(tags: Vec<Tag>) -> Result<Vec<Tag>, Invalid> {
    match tags.iter().find(|tag| !tag.is_well_formed()) {
        Some(tag) => Err(Invalid::MalformedTag {
            tag: tag.to_string(),
        }),
        None => Ok(tags),
    }
}

fn is_stale(change: &Change<String>, current: &str, clean: fn(&str) -> String) -> bool {
    change
        .base
        .as_deref()
        .is_some_and(|base| clean(base) != clean(current))
}

fn appended(body: &str, more: &str) -> String {
    let body = clean_body(body);
    if text::trim(more).is_empty() {
        return body;
    }
    if body.is_empty() {
        return clean_body(more);
    }
    body + PARAGRAPH_BREAK + text::trim(more)
}
