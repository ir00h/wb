use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use wb_model::{
    Author, BOARD_FILE, BoardConfig, BoardFile, BoardId, BoardInfo, BoardSnapshot, CardPlace,
    CardPosition, Change, DraftSection, Error, History, Invalid, Note, NoteCard, NoteDraft, NoteId,
    NoteKind, Op, Outcome, Parsed, Placement, Refused, SectionId, SectionNode, SectionPath,
    SectionPosition, SectionRef, SectionTree, StoredIn, Tag, Version, clean_body, clean_title,
    edit_note, file_name, move_note, parse, render, render_content, set_keys, text, with_content,
};

use crate::attachments;
use crate::failure::{
    io_failure, kept_changing, lock_failure, malformed, not_a_plain_file, not_recorded,
};
use crate::folder::{self, Found, TRASH_FOLDER};
use crate::history::{Moment, NoteHistory};
use crate::lock::{BoardLocks, Held, LockError, LockKey};
use crate::replace::{
    Created, Flush, Renamed, Replaced, Target, create_new, rename_note, replace_if_unchanged,
    restore_note, trash_note,
};
use crate::workspace::Workspace;
use crate::{canvas, config, ids};

mod attach;
mod checkup;
mod config_file;
mod copies;
mod crossing;
mod listing;
mod sections;
mod settings;
mod tags;
mod template;
mod versions;
mod whole;

pub use checkup::{AttachmentFault, FileFaults};

pub(crate) fn read_board_file(folder: &Path) -> Result<BoardFile, Error> {
    let path = folder.join(BOARD_FILE);
    let text = fs::read_to_string(&path).map_err(io_failure(&path))?;
    BoardFile::parse(&text).map_err(malformed(&path))
}

#[derive(Debug, Clone, PartialEq)]
pub struct NoteFile {
    pub name: String,
    pub path: PathBuf,
    pub note: Note,
}

enum Placing<T = Outcome> {
    Done(T),
    HeldByAFormerList(SectionPath),
}

#[derive(Debug, Clone)]
pub struct Board {
    id: BoardId,
    folder: PathBuf,
    locks: BoardLocks,
    lock_deadline: Duration,
    author: Author,
    workspace: Workspace,
}

impl Board {
    pub(crate) fn at(
        id: BoardId,
        locks: BoardLocks,
        lock_deadline: Duration,
        author: Author,
        workspace: Workspace,
    ) -> Board {
        Board {
            id,
            folder: locks.board().to_path_buf(),
            locks,
            lock_deadline,
            author,
            workspace,
        }
    }

    #[must_use]
    pub fn id(&self) -> &BoardId {
        &self.id
    }

    pub fn info(&self) -> Result<BoardInfo, Error> {
        Ok(BoardInfo {
            id: self.id.clone(),
            name: read_board_file(&self.folder)?.name,
        })
    }

    pub fn config(&self) -> Result<BoardConfig, Error> {
        config::read(&self.folder)
    }

    pub fn snapshot(&self) -> Result<BoardSnapshot, Error> {
        let file = read_board_file(&self.folder)?;
        let board = BoardInfo {
            id: self.id.clone(),
            name: file.name.clone(),
        };
        let config = self.config()?;
        let sections = SectionTree::from_config(&config);
        let scan = folder::scan(&self.folder)?;
        Ok(BoardSnapshot {
            board,
            sections: sections.nodes(),
            tags: config.tag_hues(),
            notes: scan
                .notes
                .iter()
                .map(|file| {
                    let note = Note {
                        tags: config.retagged(&file.note.tags),
                        ..file.note.clone()
                    };
                    NoteCard::of(&note, &sections)
                })
                .collect(),
            strays: scan.strays,
            canvas: file.canvas(),
            view: file.view(),
        })
    }

    #[must_use]
    pub fn folder(&self) -> &Path {
        &self.folder
    }

    pub fn note(&self, id: &NoteId) -> Result<Note, Error> {
        Ok(self.note_file(id)?.note)
    }

    pub fn note_file(&self, id: &NoteId) -> Result<NoteFile, Error> {
        let found = self.find_for_a_reader(id)?;
        let config = self.config_for_a_reader();
        Ok(self.note_file_of(found, &SectionTree::from_config(&config), &config))
    }

    fn config_for_a_reader(&self) -> BoardConfig {
        self.config().unwrap_or_default()
    }

    fn find_for_a_reader(&self, id: &NoteId) -> Result<Found, Error> {
        let key = LockKey::Note(id.clone());
        match self.find(id) {
            Err(first_look) if self.locks.was_ever_taken(&key) => {
                match self.lock(&key, &format!("the note `{id}`")) {
                    Ok(_no_writer_renames_it_now) => self.find(id),
                    Err(busy @ Error::Busy { .. }) => Err(busy),
                    Err(_no_writer_can_take_it_either) => Err(first_look),
                }
            }
            found => found,
        }
    }

    pub fn history(&self, id: &NoteId) -> Result<History, Error> {
        NoteHistory::of(&self.folder, id).read()
    }

    pub fn version_of(&self, file: &NoteFile, version: &Version) -> Result<Note, Error> {
        let content = NoteHistory::of(&self.folder, &file.note.id).content(version)?;
        Ok(with_content(&file.note, &content))
    }

    pub fn created(&self, file: &NoteFile) -> Result<Option<f64>, Error> {
        Ok(self
            .history(&file.note.id)?
            .created()
            .or_else(|| Moment::birth_of(&file.path).map(Moment::at)))
    }

    pub fn trashed(&self) -> Result<Vec<NoteFile>, Error> {
        let trash = self.folder.join(TRASH_FOLDER);
        Ok(folder::trash(&self.folder)?
            .into_iter()
            .map(|found| NoteFile {
                path: trash.join(&found.name),
                name: found.name,
                note: found.note,
            })
            .collect())
    }

    pub fn notes(&self) -> Result<Vec<NoteFile>, Error> {
        let mut scan = folder::scan(&self.folder)?;
        let trashed = folder::ids_named_in_the_trash(&self.folder);
        let unseen: Vec<LockKey> = self
            .locks
            .notes_ever_locked()
            .map_err(io_failure(&self.folder))?
            .into_iter()
            .filter(|id| !scan.notes.iter().any(|file| &file.note.id == id))
            .filter(|id| !trashed.contains(id.as_str()))
            .map(LockKey::Note)
            .collect();
        if !unseen.is_empty() {
            match self.locks.acquire(&unseen, self.lock_deadline) {
                Ok(_no_writer_renames_them_now) => folder::look_again(&self.folder, &mut scan)?,
                Err(busy @ LockError::Busy { .. }) => {
                    return Err(lock_failure(&self.folder, "a note being renamed")(busy));
                }
                Err(_no_writer_can_take_them_either) => {}
            }
        }
        let config = self.config_for_a_reader();
        let sections = SectionTree::from_config(&config);
        Ok(scan
            .notes
            .into_iter()
            .map(|found| self.note_file_of(found, &sections, &config))
            .collect())
    }

    fn note_file_of(&self, found: Found, sections: &SectionTree, config: &BoardConfig) -> NoteFile {
        let mut note = found.note;
        note.placement.section = sections.seen(note.placement.section.as_ref());
        note.tags = config.retagged(&note.tags);
        NoteFile {
            path: self.folder.join(&found.name),
            name: found.name,
            note,
        }
    }

    pub fn apply(&self, op: Op) -> Result<Outcome, Error> {
        let unfinished = self.workspace.finish_moves_touching(&self.id)?;
        if let Some(note) = written_note(&op) {
            unfinished.leaves(note)?;
        }
        let swept = self.sweep(None);
        self.finish_retags_unless_busy()?;
        match op {
            Op::AddSection {
                name,
                parent,
                note,
                hue,
            } => self.once_no_former_list_holds_it(swept, || {
                self.add_section(&name, parent.as_ref(), &note, hue)
            }),
            Op::AddNote { draft } => self
                .add_note(&draft, &NoteKind::Plain, None)
                .map(|note| Outcome::Applied { note }),
            Op::EditNote { note, edit } => {
                self.change_note(&note, |found, _| edit_note(found, &edit))
            }
            Op::SetKeys { note, keys } => {
                self.change_note(&note, |found, _| set_keys(found, &keys))
            }
            Op::MoveNote { note, place } => {
                self.change_note(&note, |found, sections| move_note(found, &place, sections))
            }
            Op::RemoveNote { note } => self.remove_note(&note),
            Op::RestoreNote { note } => self.restore_note(&note),
            Op::SetHead { note, head } => self.set_head(&note, &head),
            Op::PlaceCards { cards, sections } => self.place(&cards, &sections),
            Op::SaveView { view } => self.change_canvas(|file| file.save_view(&view)),
            Op::ChangeSection { change } => {
                self.once_no_former_list_holds_it(swept, || self.change_sections(&change))
            }
            Op::SetBoard { settings } => self.set_settings(&settings),
        }
    }

    fn place(
        &self,
        cards: &[CardPosition],
        sections: &[SectionPosition],
    ) -> Result<Outcome, Error> {
        for card in cards.iter().filter(|card| card.to.is_some()) {
            self.find(&card.note)?;
        }
        let tree = self.sections()?;
        let named = cards.iter().filter_map(|card| match &card.to {
            Some(CardPlace {
                section: StoredIn::Section { id },
                ..
            }) => Some(id),
            _ => None,
        });
        if let Some(unknown) = sections
            .iter()
            .map(|section| &section.section)
            .chain(named)
            .find(|section| !tree.contains(section))
        {
            return Err(Error::SectionNotFound {
                section: SectionRef::Id {
                    id: unknown.clone(),
                },
            });
        }
        self.change_canvas(|file| file.place(cards, sections, &tree))
    }

    fn change_canvas(
        &self,
        mut edit: impl FnMut(&mut BoardFile) -> Result<(), Refused>,
    ) -> Result<Outcome, Error> {
        let held = self.lock(&LockKey::Config, "the board's canvas")?;
        canvas::change(&held, |file| match edit(file) {
            Ok(()) => Ok(Outcome::Placed {
                canvas: file.canvas(),
            }),
            Err(Refused::Stale(_)) => Ok(Outcome::PlaceConflict {
                current: file.canvas(),
            }),
            Err(Refused::Invalid(problem)) => Err(Error::Invalid { problem }),
            Err(Refused::NoSection(section)) => Err(Error::SectionNotFound { section }),
        })
    }

    pub fn finish_unfinished_changes(&self) -> Result<(), Error> {
        self.sweep(None)?;
        self.finish_retags()
    }

    fn once_no_former_list_holds_it<T>(
        &self,
        swept: Result<(), Error>,
        change: impl Fn() -> Result<Placing<T>, Error>,
    ) -> Result<T, Error> {
        let mut swept = swept;
        for _ in 0..config::ATTEMPTS {
            let held = match change()? {
                Placing::Done(outcome) => return Ok(outcome),
                Placing::HeldByAFormerList(path) => path,
            };
            if let Err(Error::Busy { waited_ms, .. }) = swept {
                return Err(Error::Busy {
                    what: format!(
                        "the section path \"{held}\", which a change not finished yet still names,"
                    ),
                    waited_ms,
                });
            }
            swept = self.sweep(None);
        }
        Err(kept_changing(&self.folder))
    }

    pub(crate) fn sections(&self) -> Result<SectionTree, Error> {
        Ok(SectionTree::from_config(&self.config()?))
    }

    pub(crate) fn find(&self, id: &NoteId) -> Result<Found, Error> {
        folder::find(&self.folder, id)?.ok_or_else(|| Error::NoteNotFound { note: id.clone() })
    }

    fn lock_reading_sections(&self, id: &NoteId, what: &str) -> Result<Held, Error> {
        self.locks
            .acquire_with_the_config_shared(std::slice::from_ref(id), self.lock_deadline)
            .map_err(lock_failure(&self.folder, what))
    }

    fn lock(&self, key: &LockKey, what: &str) -> Result<Held, Error> {
        self.locks
            .acquire(std::slice::from_ref(key), self.lock_deadline)
            .map_err(lock_failure(&self.folder, what))
    }

    fn add_section(
        &self,
        name: &str,
        parent: Option<&SectionRef>,
        note: &str,
        hue: Option<f64>,
    ) -> Result<Placing, Error> {
        let held = self.lock(&LockKey::Config, "the board's sections")?;
        let listed_in_the_board_file: BTreeSet<String> = read_board_file(&self.folder)
            .map(|file| file.section_ids().map(str::to_owned).collect())
            .unwrap_or_default();
        config::change(&held, |config| {
            let parent = match parent {
                Some(reference) => {
                    Some(section_named(&SectionTree::from_config(config), reference)?)
                }
                None => None,
            };
            let id = ids::new_section_id(|id| {
                listed_in_the_board_file.contains(id.as_str())
                    || config
                        .section_entries()
                        .iter()
                        .any(|entry| entry.id == id.as_str())
            });
            let mut added = config.clone();
            added
                .add_section(&id, name, parent.as_ref(), note, hue)
                .map_err(|problem| Error::Invalid { problem })?;
            if let Some(path) = SectionTree::from_config(config)
                .path_a_former_list_holds(&SectionTree::from_config(&added))
            {
                return Ok(Placing::HeldByAFormerList(path));
            }
            *config = added;
            let (name, note) = config
                .section_entries()
                .last()
                .map(|entry| (entry.name.clone(), entry.note.clone()))
                .unwrap_or_default();
            Ok(Placing::Done(Outcome::SectionAdded {
                section: SectionNode {
                    id,
                    name,
                    note,
                    hue,
                    children: Vec::new(),
                },
            }))
        })
    }

    pub(crate) fn add_card(
        &self,
        name: &str,
        folder: &str,
        section: DraftSection,
    ) -> Result<Outcome, Error> {
        let draft = NoteDraft {
            title: name.to_owned(),
            section,
            ..NoteDraft::default()
        };
        self.add_note(&draft, &NoteKind::Board, Some(folder))
            .map(|note| Outcome::Applied { note })
    }

    fn add_note(
        &self,
        draft: &NoteDraft,
        kind: &NoteKind,
        opens: Option<&str>,
    ) -> Result<NoteCard, Error> {
        let tags = Tag::list(&draft.tags);
        if let Some(tag) = tags.iter().find(|tag| !tag.is_well_formed()) {
            return Err(Error::Invalid {
                problem: Invalid::MalformedTag {
                    tag: tag.to_string(),
                },
            });
        }
        let taken = self.taken_note_ids()?;
        loop {
            let id = ids::new_note_id(|id| taken.contains(id.as_str()));
            let held = self.lock_reading_sections(&id, "the new note")?;
            let config = config::read(&self.folder)?;
            let sections = SectionTree::from_config(&config);
            let section = match &draft.section {
                DraftSection::Named { section } => Some(section_named(&sections, section)?),
                DraftSection::NoSection => None,
                DraftSection::Default => config
                    .default_section
                    .as_deref()
                    .and_then(|id| SectionId::parse(id).ok())
                    .filter(|id| sections.contains(id)),
            };
            match folder::find(&self.folder, &id) {
                Ok(None) => {}
                Ok(Some(_)) | Err(Error::DuplicateNote { .. }) => continue,
                Err(error) => return Err(error),
            }
            let note = Note {
                placement: Placement {
                    section: section.as_ref().and_then(|id| sections.path_of(id)),
                    stack: draft
                        .stack
                        .as_deref()
                        .map(text::single_spaced)
                        .filter(|stack| !stack.is_empty()),
                    order: draft.order.filter(|order| order.is_finite()),
                },
                tags: tags.clone(),
                source: text::trim(&draft.source).to_owned(),
                title: clean_title(&draft.title),
                body: clean_body(&draft.body),
                kind: kind.clone(),
                board: opens.map(str::to_owned),
                ..Note::new(id)
            };
            if let Some(written) = self.write_new(&held, &note)? {
                return Ok(NoteCard::of(&written, &sections));
            }
        }
    }

    pub(crate) fn add_note_as(&self, note: &Note) -> Result<Note, Error> {
        let id = &note.id;
        let taken = || Error::NoteIdTaken {
            board: self.id.clone(),
            note: id.clone(),
        };
        let held = self.lock_reading_sections(id, "the new note")?;
        match folder::find(&self.folder, id) {
            Ok(None) => {}
            Ok(Some(_)) | Err(Error::DuplicateNote { .. }) => return Err(taken()),
            Err(error) => return Err(error),
        }
        if folder::trashed(&self.folder, id)?.is_some() {
            return Err(taken());
        }
        self.write_new(&held, note)?.ok_or_else(taken)
    }

    fn write_new(&self, held: &Held, note: &Note) -> Result<Option<Note>, Error> {
        let (name, text) = (file_name(note), render(note));
        let target = Target::Note {
            id: &note.id,
            name: &name,
        };
        let path = self.folder.join(&name);
        match create_new(held, target, text.as_bytes()).map_err(io_failure(&path))? {
            Created::Done => {
                NoteHistory::of(&self.folder, &note.id)
                    .record(held, &render_content(note), &self.author)
                    .map_err(not_recorded(&note.id))?;
                Ok(Some(as_written(&text, note.clone())))
            }
            Created::Exists => Ok(None),
        }
    }

    fn change_note(
        &self,
        id: &NoteId,
        change: impl Fn(&Note, &SectionTree) -> Result<Note, Refused>,
    ) -> Result<Outcome, Error> {
        let key = LockKey::Note(id.clone());
        if let Err(refusal) = self.find(id)
            && !self.locks.was_ever_taken(&key)
        {
            return Err(refusal);
        }
        let held = self.lock_reading_sections(id, &format!("the note `{id}`"))?;
        let config = self.config()?;
        let sections = SectionTree::from_config(&config);
        let history = NoteHistory::of(&self.folder, id);
        for _ in 0..config::ATTEMPTS {
            let found = self.find(id)?;
            let seen = Note {
                tags: config.retagged(&found.note.tags),
                ..found.note.clone()
            };
            let edited = match change(&seen, &sections) {
                Ok(mut edited) => {
                    edited.placement.section = sections.seen(edited.placement.section.as_ref());
                    edited
                }
                Err(Refused::Stale(_)) => {
                    return Ok(Outcome::Conflict {
                        current: NoteCard::of(&seen, &sections),
                    });
                }
                Err(Refused::Invalid(problem)) => return Err(Error::Invalid { problem }),
                Err(Refused::NoSection(section)) => return Err(Error::SectionNotFound { section }),
            };
            if edited == found.note {
                return Ok(Outcome::Applied {
                    note: NoteCard::of(&found.note, &sections),
                });
            }
            if let Some(written) = self.write_recorded(&held, &history, &found, edited)? {
                return Ok(Outcome::Applied {
                    note: NoteCard::of(&written, &sections),
                });
            }
        }
        Err(kept_changing(&self.folder))
    }

    fn remove_note(&self, id: &NoteId) -> Result<Outcome, Error> {
        let key = LockKey::Note(id.clone());
        if let Err(refusal) = self.find(id)
            && !self.locks.was_ever_taken(&key)
        {
            return Err(refusal);
        }
        let held = self.lock(&key, &format!("the note `{id}`"))?;
        let sections = self.sections()?;
        let trash = self.folder.join(TRASH_FOLDER);
        fs::create_dir_all(&trash).map_err(io_failure(&trash))?;
        for _ in 0..config::ATTEMPTS {
            let found = self.find(id)?;
            let path = self.folder.join(&found.name);
            match trash_note(&held, id, &found.name).map_err(io_failure(&path))? {
                Renamed::Done => {
                    attachments::trash(&held, id)
                        .map_err(io_failure(&attachments::on_the_board(&self.folder, id)))?;
                    return Ok(Outcome::Applied {
                        note: NoteCard::of(&found.note, &sections),
                    });
                }
                Renamed::Gone | Renamed::Taken => {}
            }
        }
        Err(kept_changing(&self.folder))
    }

    fn not_on_the_board(&self, id: &NoteId) -> Result<(), Error> {
        match self.find(id) {
            Ok(_) | Err(Error::DuplicateNote { .. }) => {
                Err(Error::NoteOnBoard { note: id.clone() })
            }
            Err(Error::NoteNotFound { .. }) => Ok(()),
            Err(error) => Err(error),
        }
    }

    fn restore_note(&self, id: &NoteId) -> Result<Outcome, Error> {
        let key = LockKey::Note(id.clone());
        if !self.locks.was_ever_taken(&key) {
            self.not_on_the_board(id)?;
            if folder::trashed(&self.folder, id)?.is_none() {
                return Err(Error::NotInTrash { note: id.clone() });
            }
        }
        let held = self.lock_reading_sections(id, &format!("the note `{id}`"))?;
        self.not_on_the_board(id)?;
        let sections = self.sections()?;
        for _ in 0..config::ATTEMPTS {
            let Some(trashed) = folder::trashed(&self.folder, id)? else {
                return Err(Error::NotInTrash { note: id.clone() });
            };
            let path = self.folder.join(&trashed.name);
            let in_the_trash = self.folder.join(TRASH_FOLDER).join(&trashed.name);
            match restore_note(&held, id, &trashed.name).map_err(io_failure(&in_the_trash))? {
                Renamed::Done => {
                    attachments::restore(&held, id)
                        .map_err(io_failure(&attachments::in_the_trash(&self.folder, id)))?;
                    return Ok(Outcome::Applied {
                        note: NoteCard::of(&trashed.note, &sections),
                    });
                }
                Renamed::Taken => {
                    return Err(Error::FileExists {
                        path: path.display().to_string(),
                    });
                }
                Renamed::Gone => {}
            }
        }
        Err(kept_changing(&self.folder))
    }

    fn set_head(&self, id: &NoteId, wanted: &Change<String>) -> Result<Outcome, Error> {
        let held = self.lock(&LockKey::Note(id.clone()), &format!("the note `{id}`"))?;
        let sections = self.sections()?;
        let history = NoteHistory::of(&self.folder, id);
        for _ in 0..config::ATTEMPTS {
            let found = self.find(id)?;
            let versions = self.capture(&held, &history, &found)?;
            if let Some(base) = &wanted.base
                && versions.find(base).map(|version| &version.id)
                    != versions.head().map(|version| &version.id)
            {
                return Ok(Outcome::Conflict {
                    current: NoteCard::of(&found.note, &sections),
                });
            }
            let key = wanted.to.as_str();
            let version = versions
                .find(key)
                .ok_or_else(|| Error::VersionNotFound {
                    note: id.clone(),
                    version: key.to_owned(),
                })?
                .clone();
            if versions.head().is_some_and(|head| head.id == version.id) {
                history.move_head(&held, &version, &self.author)?;
                return Ok(Outcome::Applied {
                    note: NoteCard::of(&found.note, &sections),
                });
            }
            let moved = with_content(&found.note, &history.content(&version)?);
            let text = render(&moved);
            if self.replace_note(&held, &found, &moved, &text, Flush::Now)? {
                history
                    .move_head(&held, &version, &self.author)
                    .map_err(not_recorded(id))?;
                return Ok(Outcome::Applied {
                    note: NoteCard::of(&as_written(&text, moved), &sections),
                });
            }
        }
        Err(kept_changing(&self.folder))
    }

    fn capture(&self, held: &Held, history: &NoteHistory, found: &Found) -> Result<History, Error> {
        history.capture(
            held,
            &render_content(&found.note),
            Moment::birth_of(&self.folder.join(&found.name)),
        )
    }

    fn write_recorded(
        &self,
        held: &Held,
        history: &NoteHistory,
        found: &Found,
        edited: Note,
    ) -> Result<Option<Note>, Error> {
        let versions = self.capture(held, history, found)?;
        let text = render(&edited);
        if !self.replace_note(held, found, &edited, &text, Flush::Now)? {
            return Ok(None);
        }
        #[cfg(test)]
        crate::replace::hook::run(
            crate::replace::hook::Moment::BeforeTheRecord,
            &self.folder.join(&found.name),
        );
        history
            .record_after(held, versions, &render_content(&edited), &self.author)
            .map_err(not_recorded(&edited.id))?;
        Ok(Some(as_written(&text, edited)))
    }

    fn replace_note(
        &self,
        held: &Held,
        found: &Found,
        note: &Note,
        text: &str,
        flush: Flush,
    ) -> Result<bool, Error> {
        match self.rewrite(held, found, note, text, flush)? {
            Replaced::Done => Ok(true),
            Replaced::Changed { .. } => Ok(false),
            Replaced::Gone => Err(Error::NoteNotFound {
                note: note.id.clone(),
            }),
            Replaced::NotAPlainFile => Err(not_a_plain_file(&self.folder.join(&found.name))),
        }
    }

    pub(crate) fn rewrite(
        &self,
        held: &Held,
        found: &Found,
        note: &Note,
        text: &str,
        flush: Flush,
    ) -> Result<Replaced, Error> {
        let path = self.folder.join(&found.name);
        if found.text != text {
            let target = Target::Note {
                id: &note.id,
                name: &found.name,
            };
            let replaced =
                replace_if_unchanged(held, target, found.text.as_bytes(), text.as_bytes(), flush)
                    .map_err(io_failure(&path))?;
            if replaced != Replaced::Done {
                return Ok(replaced);
            }
        }
        let name = file_name(note);
        if name == found.name {
            return Ok(Replaced::Done);
        }
        match rename_note(held, &note.id, &found.name, &name).map_err(io_failure(&path))? {
            Renamed::Done | Renamed::Taken => Ok(Replaced::Done),
            Renamed::Gone => Ok(Replaced::Gone),
        }
    }

    pub(crate) fn taken_note_ids(&self) -> Result<BTreeSet<String>, Error> {
        let mut taken: BTreeSet<String> = folder::scan(&self.folder)?
            .notes
            .into_iter()
            .map(|file| file.note.id.into())
            .collect();
        taken.extend(
            folder::trash(&self.folder)?
                .into_iter()
                .map(|file| file.note.id.into()),
        );
        if let Ok(file) = read_board_file(&self.folder) {
            taken.extend(file.card_ids().map(str::to_owned));
        }
        Ok(taken)
    }
}

fn as_written(text: &str, note: Note) -> Note {
    match parse(text) {
        Parsed::Note(written) => *written,
        Parsed::Stray { .. } => note,
    }
}

fn section_named(sections: &SectionTree, reference: &SectionRef) -> Result<SectionId, Error> {
    sections
        .current_ref(reference)
        .cloned()
        .ok_or_else(|| Error::SectionNotFound {
            section: reference.clone(),
        })
}

fn written_note(op: &Op) -> Option<&NoteId> {
    match op {
        Op::EditNote { note, .. }
        | Op::SetKeys { note, .. }
        | Op::MoveNote { note, .. }
        | Op::RemoveNote { note }
        | Op::RestoreNote { note }
        | Op::SetHead { note, .. } => Some(note),
        Op::AddSection { .. }
        | Op::AddNote { .. }
        | Op::PlaceCards { .. }
        | Op::SaveView { .. }
        | Op::ChangeSection { .. }
        | Op::SetBoard { .. } => None,
    }
}
