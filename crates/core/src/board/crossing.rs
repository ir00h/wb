use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};

use wb_model::{
    BoardId, Change, Error, HISTORY_FOLDER, MoveRecord, NoteCard, NoteId, NoteKind, Op, Outcome,
    Place, Placement, Spot, WorkspaceOutcome, attachments_retargeted, copy_as, file_name, render,
    render_content,
};

use super::Board;
use crate::attachments::{self, ATTACHMENTS_FOLDER};
use crate::failure::{io_failure, kept_changing, lock_failure, not_recorded};
use crate::history::NoteHistory;
use crate::lock::{Held, LOCKS_FOLDER, LockError, LockKey};
use crate::replace::{
    Created, Flush, Renamed, Replaced, Target, create_new, cross_note, move_without_replacing,
    sync_folder,
};
use crate::workspace::Workspace;
use crate::{config, ids};

const MOVES_FOLDER: &str = "moves";
const RECORD_EXTENSION: &str = "json";
const TEMPORARY_EXTENSION: &str = "tmp";
const ASSETS_FOLDER: &str = "assets";
const ASSET_NAME_MARKS: &str = "._-";
const STAGING_EXTENSION: &str = "copying";

struct Records {
    folder: PathBuf,
}

impl Records {
    fn of(root: &Path) -> Records {
        Records {
            folder: root.join(LOCKS_FOLDER).join(MOVES_FOLDER),
        }
    }

    fn path(&self, record: &MoveRecord) -> PathBuf {
        self.folder
            .join(format!("{}.{RECORD_EXTENSION}", record.key()))
    }

    fn touching(&self, board: &BoardId) -> Vec<MoveRecord> {
        let Ok(entries) = fs::read_dir(&self.folder) else {
            return Vec::new();
        };
        let mut records: Vec<MoveRecord> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| {
                path.extension()
                    .is_some_and(|extension| extension == RECORD_EXTENSION)
            })
            .filter_map(|path| fs::read_to_string(path).ok())
            .filter_map(|text| MoveRecord::parse(&text))
            .filter(|record| record.touches(board))
            .collect();
        records.sort_by_key(MoveRecord::key);
        records
    }

    fn is_there(&self, record: &MoveRecord) -> bool {
        self.path(record).is_file()
    }

    fn write(&self, record: &MoveRecord) -> Result<(), Error> {
        fs::create_dir_all(&self.folder).map_err(io_failure(&self.folder))?;
        let path = self.path(record);
        let temporary = path.with_extension(TEMPORARY_EXTENSION);
        let written = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&temporary)
            .and_then(|mut file| {
                file.write_all(record.render().as_bytes())?;
                file.sync_all()
            })
            .and_then(|()| fs::rename(&temporary, &path));
        written.map_err(io_failure(&path))?;
        sync_folder(&self.folder);
        Ok(())
    }

    fn remove(&self, record: &MoveRecord) -> Result<(), Error> {
        let path = self.path(record);
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(io_failure(&path)(error)),
        }
        sync_folder(&self.folder);
        Ok(())
    }
}

struct Ends {
    from: Held,
    to: Held,
}

#[derive(Default)]
pub(crate) struct Unfinished(Vec<(NoteId, Error)>);

impl Unfinished {
    pub(crate) fn leaves(self, note: &NoteId) -> Result<(), Error> {
        match self.0.into_iter().find(|(named, _)| named == note) {
            Some((_, why)) => Err(why),
            None => Ok(()),
        }
    }

    pub(crate) fn leaves_none(self) -> Result<(), Error> {
        match self.0.into_iter().next() {
            Some((_, why)) => Err(why),
            None => Ok(()),
        }
    }
}

fn hold_both(from: &Board, to: &Board, note: &NoteId) -> Result<Ends, LockError> {
    let take_from = || {
        from.locks.acquire(
            std::slice::from_ref(&LockKey::Note(note.clone())),
            from.lock_deadline,
        )
    };
    let take_to = || {
        to.locks
            .acquire_with_the_config_shared(std::slice::from_ref(note), to.lock_deadline)
    };
    if from.id < to.id {
        let from = take_from()?;
        Ok(Ends {
            from,
            to: take_to()?,
        })
    } else {
        let to = take_to()?;
        Ok(Ends {
            from: take_from()?,
            to,
        })
    }
}

fn history_of(board: &Path, note: &NoteId) -> PathBuf {
    board.join(HISTORY_FOLDER).join(note.as_str())
}

fn pictures_shown(body: &str) -> Vec<String> {
    let prefix = format!("{ASSETS_FOLDER}/");
    let mut names = Vec::new();
    let mut rest = body;
    while let Some(at) = rest.find(&prefix) {
        let after = &rest[at + prefix.len()..];
        let name: String = after
            .chars()
            .take_while(|letter| {
                letter.is_ascii_alphanumeric() || ASSET_NAME_MARKS.contains(*letter)
            })
            .collect();
        rest = &after[name.len()..];
        if !name.is_empty() && !name.starts_with('.') && !names.contains(&name) {
            names.push(name);
        }
    }
    names
}

pub(super) fn copy_pictures(from: &Path, to: &Path, body: &str) -> Result<(), Error> {
    for name in pictures_shown(body) {
        let source = from.join(ASSETS_FOLDER).join(&name);
        let target = to.join(ASSETS_FOLDER).join(&name);
        if !source.is_file() || target.exists() {
            continue;
        }
        let folder = to.join(ASSETS_FOLDER);
        let temporary = folder.join(format!(".{name}.{TEMPORARY_EXTENSION}"));
        let copied = fs::create_dir_all(&folder)
            .and_then(|()| fs::copy(&source, &temporary))
            .and_then(|_| fs::rename(&temporary, &target));
        copied.map_err(io_failure(&source))?;
    }
    Ok(())
}

fn move_along(from: &Path, to: &Path) -> Result<(), Error> {
    if !from.is_dir() || to.exists() {
        return Ok(());
    }
    if let Some(folder) = to.parent() {
        fs::create_dir_all(folder).map_err(io_failure(folder))?;
    }
    move_without_replacing(from, to).map_err(io_failure(from))?;
    Ok(())
}

impl Workspace {
    pub(crate) fn move_note_between(
        &self,
        note: &NoteId,
        from: &BoardId,
        to: &BoardId,
        place: &Change<Place>,
    ) -> Result<WorkspaceOutcome, Error> {
        if from == to {
            let board = self.board(from)?;
            let op = Op::MoveNote {
                note: note.clone(),
                place: place.clone(),
            };
            return Ok(match board.apply(op)? {
                Outcome::Conflict { current } => WorkspaceOutcome::Conflict { current },
                Outcome::Applied { note } => WorkspaceOutcome::NoteMoved {
                    note,
                    board: from.clone(),
                    attachments: false,
                },
                _ => return Err(kept_changing(board.folder())),
            });
        }
        let (source, target) = (self.board(from)?, self.board(to)?);
        self.finish_moves_touching(from)?.leaves(note)?;
        self.finish_moves_touching(to)?.leaves(note)?;
        let _structure = self.structure().exclusive()?;
        let ends = hold_both(&source, &target, note)
            .map_err(lock_failure(source.folder(), &format!("the note `{note}`")))?;
        let found = source.find(note)?;
        if found.note.kind == NoteKind::Board {
            return Err(Error::BoardCardStays {
                note: note.clone(),
                board: from.clone(),
            });
        }
        if place
            .base
            .as_ref()
            .is_some_and(|base| *base != Place::of(&found.note.placement))
        {
            return Ok(WorkspaceOutcome::Conflict {
                current: NoteCard::of(&found.note, &source.sections()?),
            });
        }
        let has_attachments = room_on(&source, &target, note)?;
        let sections = target.sections()?;
        let section = match &place.to.section {
            Some(reference) => Some(
                sections
                    .current_ref(reference)
                    .and_then(|id| sections.path_of(id))
                    .ok_or_else(|| Error::SectionNotFound {
                        section: reference.clone(),
                    })?,
            ),
            None => None,
        };
        let record = MoveRecord {
            note: note.clone(),
            from: from.clone(),
            to: to.clone(),
            name: found.name.clone(),
            left: Spot::of(&found.note.placement),
            placed: Spot {
                section: section.map(|path| path.to_string()),
                stack: place.to.stack.clone(),
                order: place.to.order,
            },
        };
        let records = Records::of(self.root());
        records.write(&record)?;
        let crossed = cross_note(&ends.from, &ends.to, note, &found.name)
            .map_err(io_failure(&source.folder().join(&found.name)));
        match crossed {
            Ok(Renamed::Done) => {}
            Ok(Renamed::Taken) => {
                records.remove(&record)?;
                return Err(Error::FileExists {
                    path: target.folder().join(&found.name).display().to_string(),
                });
            }
            Ok(Renamed::Gone) => {
                records.remove(&record)?;
                return Err(Error::NoteNotFound { note: note.clone() });
            }
            Err(error) => {
                records.remove(&record)?;
                return Err(error);
            }
        }
        #[cfg(test)]
        crate::replace::hook::run(
            crate::replace::hook::Moment::AfterTheCrossing,
            &target.folder().join(&found.name),
        );
        follow(&source, &target, &ends, &record, &records)?;
        let moved = target.find(note)?;
        Ok(WorkspaceOutcome::NoteMoved {
            note: NoteCard::of(&moved.note, &sections),
            board: to.clone(),
            attachments: has_attachments,
        })
    }

    pub(crate) fn finish_moves_touching(&self, board: &BoardId) -> Result<Unfinished, Error> {
        let records = Records::of(self.root());
        let touching = records.touching(board);
        if touching.is_empty() {
            return Ok(Unfinished::default());
        }
        let _structure = match self.structure().exclusive() {
            Ok(held) => held,
            Err(busy @ Error::Busy { .. }) => {
                return Ok(Unfinished(
                    touching
                        .into_iter()
                        .map(|record| (record.note, busy.clone()))
                        .collect(),
                ));
            }
            Err(error) => return Err(error),
        };
        let mut unfinished = Vec::new();
        for record in records.touching(board) {
            let (Ok(source), Ok(target)) = (self.board(&record.from), self.board(&record.to))
            else {
                records.remove(&record)?;
                continue;
            };
            let ends = match hold_both(&source, &target, &record.note) {
                Ok(ends) => ends,
                Err(busy @ LockError::Busy { .. }) => {
                    let what = format!("the note `{}`", record.note);
                    unfinished.push((
                        record.note.clone(),
                        lock_failure(source.folder(), &what)(busy),
                    ));
                    continue;
                }
                Err(error) => {
                    return Err(lock_failure(source.folder(), "a note being moved")(error));
                }
            };
            if !records.is_there(&record) {
                continue;
            }
            match source.find(&record.note) {
                Ok(_) => {
                    records.remove(&record)?;
                    continue;
                }
                Err(Error::NoteNotFound { .. }) => {}
                Err(error) => return Err(error),
            }
            match target.find(&record.note) {
                Ok(_) => match nothing_on_both(&source, &target, &record.note) {
                    Ok(_) => follow(&source, &target, &ends, &record, &records)?,
                    Err(taken) => unfinished.push((record.note.clone(), taken)),
                },
                Err(Error::NoteNotFound { .. }) => records.remove(&record)?,
                Err(error) => return Err(error),
            }
        }
        Ok(Unfinished(unfinished))
    }
}

fn room_on(source: &Board, target: &Board, note: &NoteId) -> Result<bool, Error> {
    if target.taken_note_ids()?.contains(note.as_str()) {
        return Err(Error::NoteIdTaken {
            board: target.id.clone(),
            note: note.clone(),
        });
    }
    nothing_on_both(source, target, note)
}

fn nothing_on_both(source: &Board, target: &Board, note: &NoteId) -> Result<bool, Error> {
    let has_attachments = attachments::on_the_board(source.folder(), note).is_dir();
    let their_attachments = attachments::on_the_board(target.folder(), note);
    if has_attachments && their_attachments.exists() {
        return Err(Error::FolderTaken {
            board: target.id.clone(),
            path: their_attachments.display().to_string(),
        });
    }
    let their_history = history_of(target.folder(), note);
    if history_of(source.folder(), note).exists() && their_history.exists() {
        return Err(Error::HistoryTaken {
            board: target.id.clone(),
            note: note.clone(),
            path: their_history.display().to_string(),
        });
    }
    Ok(has_attachments)
}

fn follow(
    source: &Board,
    target: &Board,
    ends: &Ends,
    record: &MoveRecord,
    records: &Records,
) -> Result<(), Error> {
    let note = &record.note;
    proof(&ends.from, note)?;
    proof(&ends.to, note)?;
    move_along(
        &history_of(source.folder(), note),
        &history_of(target.folder(), note),
    )?;
    #[cfg(test)]
    crate::replace::hook::run(
        crate::replace::hook::Moment::AfterTheHistoryMoved,
        target.folder(),
    );
    move_along(
        &attachments::on_the_board(source.folder(), note),
        &attachments::on_the_board(target.folder(), note),
    )?;
    #[cfg(test)]
    crate::replace::hook::run(
        crate::replace::hook::Moment::AfterTheAttachmentsMoved,
        target.folder(),
    );
    place(target, ends, record)?;
    #[cfg(test)]
    crate::replace::hook::run(
        crate::replace::hook::Moment::AfterThePlacement,
        target.folder(),
    );
    sync_folder(source.folder());
    sync_folder(target.folder());
    records.remove(record)
}

fn proof(held: &Held, note: &NoteId) -> Result<(), Error> {
    held.temporary_file(&LockKey::Note(note.clone()))
        .map(drop)
        .map_err(io_failure(held.board()))
}

fn place(target: &Board, ends: &Ends, record: &MoveRecord) -> Result<(), Error> {
    for _ in 0..config::ATTEMPTS {
        let found = target.find(&record.note)?;
        copy_pictures(
            &target.workspace.folder_of(&record.from),
            target.folder(),
            &found.note.body,
        )?;
        if Spot::of(&found.note.placement) != record.left || record.left == record.placed {
            return Ok(());
        }
        let mut placed = found.note.clone();
        placed.placement = record.placed.placement();
        let text = render(&placed);
        match target.rewrite(&ends.to, &found, &placed, &text, Flush::Now)? {
            Replaced::Done | Replaced::Gone => return Ok(()),
            Replaced::NotAPlainFile | Replaced::Changed { .. } => {}
        }
    }
    Err(kept_changing(target.folder()))
}

pub(super) fn hold_for_a_copy(
    source: &Board,
    target: &Board,
    note: &NoteId,
    copy: &NoteId,
) -> Result<(Held, Option<Held>), LockError> {
    if source.id == target.id {
        let both = source
            .locks
            .acquire_with_the_config_shared(&[note.clone(), copy.clone()], source.lock_deadline)?;
        return Ok((both, None));
    }
    let take_source = || {
        source.locks.acquire(
            std::slice::from_ref(&LockKey::Note(note.clone())),
            source.lock_deadline,
        )
    };
    let take_target = || {
        target
            .locks
            .acquire_with_the_config_shared(std::slice::from_ref(copy), target.lock_deadline)
    };
    if source.id < target.id {
        let first = take_source()?;
        Ok((first, Some(take_target()?)))
    } else {
        let first = take_target()?;
        Ok((take_source()?, Some(first)))
    }
}

pub(super) fn names_in(folder: &Path) -> Vec<String> {
    fs::read_dir(folder)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| entry.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn copy_attachments(from: &Path, to: &Path) -> Result<(), Error> {
    let staging = to.with_file_name(format!(
        ".{}.{STAGING_EXTENSION}",
        to.file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default()
    ));
    let _ = fs::remove_dir_all(&staging);
    copy_tree(from, &staging).map_err(io_failure(from))?;
    match move_without_replacing(&staging, to).map_err(io_failure(&staging))? {
        Renamed::Done => Ok(()),
        Renamed::Taken | Renamed::Gone => {
            let _ = fs::remove_dir_all(&staging);
            Err(Error::FileExists {
                path: to.display().to_string(),
            })
        }
    }
}

fn copy_tree(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

impl Workspace {
    pub(crate) fn copy_note_to(
        &self,
        note: &NoteId,
        from: &BoardId,
        to: &BoardId,
        place: &Place,
    ) -> Result<WorkspaceOutcome, Error> {
        let source = self.board(from)?;
        let target = if from == to {
            source.clone()
        } else {
            self.board(to)?
        };
        self.finish_moves_touching(from)?.leaves(note)?;
        self.finish_moves_touching(to)?.leaves(note)?;
        for _ in 0..config::ATTEMPTS {
            let mut taken = target.taken_note_ids()?;
            taken.extend(names_in(&target.folder().join(ATTACHMENTS_FOLDER)));
            taken.extend(names_in(&target.folder().join(HISTORY_FOLDER)));
            let copy_id = ids::new_note_id(|id| taken.contains(id.as_str()));
            let (held, other) = hold_for_a_copy(&source, &target, note, &copy_id)
                .map_err(lock_failure(source.folder(), &format!("the note `{note}`")))?;
            let held_target = other.as_ref().unwrap_or(&held);
            let found = source.find(note)?;
            let sections = target.sections()?;
            let section = match &place.section {
                Some(reference) => Some(
                    sections
                        .current_ref(reference)
                        .and_then(|id| sections.path_of(id))
                        .ok_or_else(|| Error::SectionNotFound {
                            section: reference.clone(),
                        })?,
                ),
                None => None,
            };
            let placement = Placement {
                section,
                stack: place.stack.clone(),
                order: place.order,
            };
            let mut copy = copy_as(&found.note, copy_id.clone(), placement);
            let attached = attachments::on_the_board(source.folder(), note);
            let has_attachments = attached.is_dir();
            if has_attachments {
                copy_attachments(
                    &attached,
                    &attachments::on_the_board(target.folder(), &copy_id),
                )?;
                copy.body = attachments_retargeted(&copy.body, note, &copy_id);
            }
            if from != to {
                copy_pictures(source.folder(), target.folder(), &copy.body)?;
            }
            let (name, text) = (file_name(&copy), render(&copy));
            let path = target.folder().join(&name);
            let created = create_new(
                held_target,
                Target::Note {
                    id: &copy_id,
                    name: &name,
                },
                text.as_bytes(),
            )
            .map_err(io_failure(&path))?;
            if created == Created::Exists {
                let _ = fs::remove_dir_all(attachments::on_the_board(target.folder(), &copy_id));
                continue;
            }
            let copied_from = source
                .history(note)?
                .head()
                .map(|head| format!("{from}#{note}@{}", head.id.as_str()));
            NoteHistory::of(target.folder(), &copy_id)
                .record_copy(
                    held_target,
                    &render_content(&copy),
                    &target.author,
                    copied_from,
                )
                .map_err(not_recorded(&copy_id))?;
            return Ok(WorkspaceOutcome::NoteCopied {
                note: NoteCard::of(&copy, &sections),
                of: note.clone(),
                board: to.clone(),
                attachments: has_attachments,
            });
        }
        Err(kept_changing(target.folder()))
    }
}
