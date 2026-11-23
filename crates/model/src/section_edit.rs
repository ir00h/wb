use alloc::borrow::ToOwned;
use alloc::string::{String, ToString};
use alloc::vec;
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::{BoardConfig, SectionEntry};
use crate::edit::{Refused, StaleBase};
use crate::error::Invalid;
use crate::id::{NoteId, SectionId};
use crate::layout::{LayoutSetting, adjusted};
use crate::section_path::{SectionPath, same_section_name, section_name};
use crate::sections::{SectionRef, SectionTree};
use crate::text;
use crate::wire::Change;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum SectionChange {
    Rename {
        section: SectionId,
        name: Change<String>,
    },
    Move {
        section: SectionId,
        parent: Change<Option<SectionId>>,
    },
    Remove {
        section: SectionId,
        recursive: bool,
        move_to: Option<SectionId>,
    },
    Restore {
        sections: Vec<RemovedSection>,
        notes: Vec<NoteBack>,
    },
    SetRole {
        role: Role,
        section: Change<Option<SectionId>>,
    },
    Set {
        section: SectionId,
        settings: SectionSettings,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum Role {
    Default,
    Archive,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct SectionSettings {
    pub layout: Option<LayoutChange>,
    pub next: Option<Change<Option<SectionId>>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum LayoutChange {
    Set {
        #[cfg_attr(feature = "ts", ts(type = "{ base: unknown, to: unknown }"))]
        layout: Change<Option<Value>>,
    },
    Adjust {
        settings: Vec<LayoutSetting>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct RemovedSection {
    pub at: u32,
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub entry: Value,
    pub default: bool,
    pub archive: bool,
    pub next_of: Vec<SectionId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct NoteBack {
    pub note: NoteId,
    pub section: SectionId,
    pub from: Option<SectionId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct MovedNote {
    pub note: NoteId,
    pub from: SectionPath,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Removal {
    pub removed: Vec<SectionId>,
}

pub const NEXT_KEY: &str = "next";
pub const LAYOUT_KEY: &str = "layout";
const ID_KEY: &str = "id";

fn missing(id: &SectionId) -> Refused {
    Refused::NoSection(SectionRef::Id { id: id.clone() })
}

fn entry_of<'c>(config: &'c BoardConfig, id: &SectionId) -> Option<&'c SectionEntry> {
    config
        .section_entries()
        .iter()
        .find(|entry| entry.id == id.as_str())
}

fn entry_mut<'c>(
    config: &'c mut BoardConfig,
    id: &SectionId,
) -> Result<&'c mut SectionEntry, Refused> {
    config
        .sections
        .get_or_insert_default()
        .iter_mut()
        .find(|entry| entry.id == id.as_str())
        .ok_or_else(|| missing(id))
}

fn path_text(sections: &SectionTree, id: &SectionId) -> String {
    sections
        .path_of(id)
        .map(|path| path.to_string())
        .unwrap_or_default()
}

fn existing(sections: &SectionTree, id: &SectionId) -> Result<(), Refused> {
    if sections.contains(id) {
        Ok(())
    } else {
        Err(missing(id))
    }
}

#[must_use]
pub fn inside(sections: &SectionTree, id: &SectionId) -> Vec<SectionId> {
    let mut found = Vec::new();
    let mut stack = vec![id.clone()];
    while let Some(at) = stack.pop() {
        stack.extend(sections.children_of(&at).into_iter().rev());
        found.push(at);
    }
    found
}

fn refuse_a_taken_name(
    config: &BoardConfig,
    id: &SectionId,
    parent: Option<&SectionId>,
    name: &str,
) -> Result<(), Refused> {
    let taken = config.section_entries().iter().any(|entry| {
        entry.id != id.as_str()
            && entry.parent.as_deref() == parent.map(SectionId::as_str)
            && same_section_name(&entry.name, name)
    });
    if taken {
        return Err(Invalid::SectionNameTaken {
            name: name.to_owned(),
        }
        .into());
    }
    Ok(())
}

fn remember(former: &mut Vec<String>, path: String) {
    let written = |text: &String| SectionPath::parse(text).map(|path| path.to_string());
    if !former.iter().any(|kept| written(kept) == written(&path)) {
        former.push(path);
    }
}

fn keep_the_former_path(config: &mut BoardConfig, id: &SectionId, before: String) {
    let now = path_text(&SectionTree::from_config(config), id);
    if now != before
        && let Ok(entry) = entry_mut(config, id)
    {
        remember(&mut entry.former_paths, before);
    }
}

fn rename(config: &mut BoardConfig, id: &SectionId, name: &Change<String>) -> Result<(), Refused> {
    let sections = SectionTree::from_config(config);
    existing(&sections, id)?;
    let wanted = text::single_spaced(&name.to);
    if section_name(&wanted).is_empty() {
        return Err(Invalid::EmptySectionName.into());
    }
    let entry = entry_of(config, id).ok_or_else(|| missing(id))?;
    if name
        .base
        .as_ref()
        .is_some_and(|base| text::single_spaced(base) != entry.name)
    {
        return Err(StaleBase::Section.into());
    }
    refuse_a_taken_name(config, id, sections.parent_of(id), &wanted)?;
    let before = path_text(&sections, id);
    entry_mut(config, id)?.name = wanted;
    keep_the_former_path(config, id, before);
    Ok(())
}

fn move_into(
    config: &mut BoardConfig,
    id: &SectionId,
    parent: &Change<Option<SectionId>>,
) -> Result<(), Refused> {
    let sections = SectionTree::from_config(config);
    existing(&sections, id)?;
    if let Some(to) = &parent.to {
        existing(&sections, to)?;
        if inside(&sections, id).contains(to) {
            return Err(Invalid::MoveIntoItself {
                path: path_text(&sections, id),
            }
            .into());
        }
    }
    if parent
        .base
        .as_ref()
        .is_some_and(|base| base.as_ref() != sections.parent_of(id))
    {
        return Err(StaleBase::Section.into());
    }
    let name = entry_of(config, id)
        .ok_or_else(|| missing(id))?
        .name
        .clone();
    refuse_a_taken_name(config, id, parent.to.as_ref(), &name)?;
    let before = path_text(&sections, id);
    entry_mut(config, id)?.parent = parent.to.as_ref().map(|to| to.as_str().to_owned());
    keep_the_former_path(config, id, before);
    Ok(())
}

#[must_use]
pub fn next_of(entry: &SectionEntry) -> Option<SectionId> {
    entry
        .extra
        .get(NEXT_KEY)
        .and_then(Value::as_str)
        .and_then(|next| SectionId::parse(next).ok())
}

fn remove(
    config: &mut BoardConfig,
    id: &SectionId,
    recursive: bool,
    move_to: Option<&SectionId>,
) -> Result<Removal, Refused> {
    let sections = SectionTree::from_config(config);
    existing(&sections, id)?;
    let removed = inside(&sections, id);
    if removed.len() > 1 && !recursive {
        return Err(Invalid::HoldsSections {
            path: path_text(&sections, id),
            inner: removed[1..]
                .iter()
                .map(|inner| path_text(&sections, inner))
                .collect(),
        }
        .into());
    }
    let to = match move_to {
        Some(to) => {
            existing(&sections, to)?;
            if removed.contains(to) {
                return Err(Invalid::MoveToRemoved {
                    path: path_text(&sections, to),
                }
                .into());
            }
            Some(to.clone())
        }
        None => sections.parent_of(id).cloned(),
    };
    let mut former = Vec::new();
    for gone in &removed {
        remember(&mut former, path_text(&sections, gone));
        for path in entry_of(config, gone)
            .map(|entry| entry.former_paths.clone())
            .unwrap_or_default()
        {
            remember(&mut former, path);
        }
    }
    let kept_in = match &to {
        Some(to) => &mut entry_mut(config, to)?.former_paths,
        None => &mut config.former_paths,
    };
    for path in former {
        remember(kept_in, path);
    }
    let is_removed = |named: &str| removed.iter().any(|gone| gone.as_str() == named);
    let entries = config.sections.get_or_insert_default();
    entries.retain(|entry| !is_removed(&entry.id));
    for entry in entries.iter_mut() {
        if next_of(entry).is_some_and(|next| is_removed(next.as_str())) {
            entry.extra.remove(NEXT_KEY);
        }
    }
    for role in [&mut config.default_section, &mut config.archive_section] {
        if role.as_deref().is_some_and(is_removed) {
            *role = None;
        }
    }
    Ok(Removal { removed })
}

fn restore(config: &mut BoardConfig, sections: &[RemovedSection]) -> Result<(), Refused> {
    let mut entries: Vec<(u32, SectionEntry)> = Vec::new();
    for removed in sections {
        let entry: SectionEntry = serde_json::from_value(removed.entry.clone())
            .map_err(|_| Refused::Invalid(Invalid::UnreadableSection))?;
        if SectionId::parse(&entry.id).is_err()
            || entries.iter().any(|(_, kept)| kept.id == entry.id)
        {
            return Err(Invalid::UnreadableSection.into());
        }
        if entry_of(
            config,
            &SectionId::parse(&entry.id)
                .map_err(|_| Refused::Invalid(Invalid::UnreadableSection))?,
        )
        .is_some()
        {
            return Err(Invalid::SectionIdTaken { id: entry.id }.into());
        }
        entries.push((removed.at, entry));
    }
    entries.sort_by_key(|(at, _)| *at);
    let list = config.sections.get_or_insert_default();
    for (at, entry) in entries {
        let at = usize::try_from(at).map_or(list.len(), |at| at.min(list.len()));
        list.insert(at, entry);
    }
    for removed in sections {
        let Some(id) = removed.entry.get(ID_KEY).and_then(Value::as_str) else {
            continue;
        };
        if removed.default {
            config.default_section = Some(id.to_owned());
        }
        if removed.archive {
            config.archive_section = Some(id.to_owned());
        }
        for entry in config.sections.get_or_insert_default().iter_mut() {
            let named = removed.next_of.iter().any(|of| of.as_str() == entry.id);
            if named && !entry.extra.contains_key(NEXT_KEY) {
                entry.extra.insert(NEXT_KEY.to_owned(), Value::from(id));
            }
        }
    }
    Ok(())
}

#[must_use]
pub fn role_of(config: &BoardConfig, role: Role) -> Option<SectionId> {
    let named = match role {
        Role::Default => config.default_section.as_deref(),
        Role::Archive => config.archive_section.as_deref(),
    };
    named.and_then(|id| SectionId::parse(id).ok())
}

fn set_role(
    config: &mut BoardConfig,
    role: Role,
    section: &Change<Option<SectionId>>,
) -> Result<(), Refused> {
    if let Some(to) = &section.to {
        existing(&SectionTree::from_config(config), to)?;
    }
    if section
        .base
        .as_ref()
        .is_some_and(|base| *base != role_of(config, role))
    {
        return Err(StaleBase::Section.into());
    }
    let named = section.to.as_ref().map(|to| to.as_str().to_owned());
    match role {
        Role::Default => config.default_section = named,
        Role::Archive => config.archive_section = named,
    }
    Ok(())
}

#[must_use]
pub fn layout_of(entry: &SectionEntry) -> Option<&Value> {
    entry
        .extra
        .get(LAYOUT_KEY)
        .filter(|layout| !layout.is_null())
}

fn set(
    config: &mut BoardConfig,
    id: &SectionId,
    settings: &SectionSettings,
) -> Result<(), Refused> {
    let sections = SectionTree::from_config(config);
    existing(&sections, id)?;
    if let Some(Change { to: Some(next), .. }) = &settings.next {
        existing(&sections, next)?;
        if next == id {
            return Err(Invalid::OwnNext {
                path: path_text(&sections, id),
            }
            .into());
        }
    }
    let entry = entry_mut(config, id)?;
    if let Some(next) = &settings.next
        && next
            .base
            .as_ref()
            .is_some_and(|base| *base != next_of(entry))
    {
        return Err(StaleBase::Section.into());
    }
    let layout = match &settings.layout {
        None => None,
        Some(LayoutChange::Set { layout }) => {
            if layout
                .base
                .as_ref()
                .is_some_and(|base| base.as_ref() != layout_of(entry))
            {
                return Err(StaleBase::Section.into());
            }
            Some(layout.to.clone())
        }
        Some(LayoutChange::Adjust { settings }) => Some(adjusted(layout_of(entry), settings)?),
    };
    match layout {
        Some(Some(layout)) => {
            entry.extra.insert(LAYOUT_KEY.to_owned(), layout);
        }
        Some(None) => {
            entry.extra.remove(LAYOUT_KEY);
        }
        None => {}
    }
    match settings.next.as_ref().map(|next| &next.to) {
        Some(Some(to)) => {
            entry
                .extra
                .insert(NEXT_KEY.to_owned(), Value::from(to.as_str()));
        }
        Some(None) => {
            entry.extra.remove(NEXT_KEY);
        }
        None => {}
    }
    Ok(())
}

pub fn change_sections(
    config: &mut BoardConfig,
    change: &SectionChange,
) -> Result<Removal, Refused> {
    match change {
        SectionChange::Rename { section, name } => rename(config, section, name)?,
        SectionChange::Move { section, parent } => move_into(config, section, parent)?,
        SectionChange::Remove {
            section,
            recursive,
            move_to,
        } => return remove(config, section, *recursive, move_to.as_ref()),
        SectionChange::Restore { sections, .. } => restore(config, sections)?,
        SectionChange::SetRole { role, section } => set_role(config, *role, section)?,
        SectionChange::Set { section, settings } => set(config, section, settings)?,
    }
    Ok(Removal::default())
}

fn removed_sections(before: &BoardConfig, removed: &[SectionId]) -> Vec<RemovedSection> {
    let is_removed = |id: &str| removed.iter().any(|gone| gone.as_str() == id);
    before
        .section_entries()
        .iter()
        .enumerate()
        .filter(|(_, entry)| is_removed(&entry.id))
        .map(|(at, entry)| RemovedSection {
            at: u32::try_from(at).unwrap_or(u32::MAX),
            entry: serde_json::to_value(entry).unwrap_or(Value::Null),
            default: before.default_section.as_deref() == Some(entry.id.as_str()),
            archive: before.archive_section.as_deref() == Some(entry.id.as_str()),
            next_of: before
                .section_entries()
                .iter()
                .filter(|other| next_of(other).is_some_and(|next| next.as_str() == entry.id))
                .filter_map(|other| SectionId::parse(&other.id).ok())
                .collect(),
        })
        .collect()
}

#[must_use]
pub fn section_inverse(
    change: &SectionChange,
    before: &BoardConfig,
    after: &BoardConfig,
    moved: &[MovedNote],
) -> Option<SectionChange> {
    match change {
        SectionChange::Rename { section, .. } => Some(SectionChange::Rename {
            section: section.clone(),
            name: Change {
                base: Some(entry_of(after, section)?.name.clone()),
                to: entry_of(before, section)?.name.clone(),
            },
        }),
        SectionChange::Move { section, .. } => {
            let parent =
                |config: &BoardConfig| SectionTree::from_config(config).parent_of(section).cloned();
            entry_of(after, section)?;
            Some(SectionChange::Move {
                section: section.clone(),
                parent: Change {
                    base: Some(parent(after)),
                    to: parent(before),
                },
            })
        }
        SectionChange::Remove {
            section, move_to, ..
        } => {
            let sections = SectionTree::from_config(before);
            let to = move_to
                .clone()
                .or_else(|| sections.parent_of(section).cloned());
            let removed = inside(&sections, section);
            let notes = moved
                .iter()
                .filter_map(|note| {
                    let section = sections
                        .of_note_line(&note.from)
                        .filter(|id| removed.contains(id))?;
                    Some(NoteBack {
                        note: note.note.clone(),
                        section: section.clone(),
                        from: to.clone(),
                    })
                })
                .collect();
            Some(SectionChange::Restore {
                sections: removed_sections(before, &removed),
                notes,
            })
        }
        SectionChange::Restore { sections, notes } => {
            let restored: Vec<SectionId> = sections
                .iter()
                .filter_map(|removed| removed.entry.get(ID_KEY).and_then(Value::as_str))
                .filter_map(|id| SectionId::parse(id).ok())
                .collect();
            let tree = SectionTree::from_config(after);
            let top = restored.iter().find(|id| {
                tree.parent_of(id)
                    .is_none_or(|parent| !restored.contains(parent))
            })?;
            let move_to = notes
                .first()
                .and_then(|note| note.from.clone())
                .or_else(|| tree.parent_of(top).cloned());
            Some(SectionChange::Remove {
                section: top.clone(),
                recursive: true,
                move_to,
            })
        }
        SectionChange::SetRole { role, .. } => Some(SectionChange::SetRole {
            role: *role,
            section: Change {
                base: Some(role_of(after, *role)),
                to: role_of(before, *role),
            },
        }),
        SectionChange::Set { section, .. } => {
            let (then, now) = (entry_of(before, section)?, entry_of(after, section)?);
            Some(SectionChange::Set {
                section: section.clone(),
                settings: SectionSettings {
                    layout: back(layout_of(now).cloned(), layout_of(then).cloned())
                        .map(|layout| LayoutChange::Set { layout }),
                    next: back(next_of(now), next_of(then)),
                },
            })
        }
    }
}

fn back<T: PartialEq>(now: T, then: T) -> Option<Change<T>> {
    (now != then).then_some(Change {
        base: Some(now),
        to: then,
    })
}
