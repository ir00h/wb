use serde::Serialize;
use std::path::PathBuf;
use wb_core::{ATTACHMENTS_FOLDER, TRASH_FOLDER};

use wb_model::{Change, Error, NoteId, Op, Outcome, Place};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result, fail};
use crate::notes::is_rules;

use super::{live, not_found, note_ref};

#[derive(Debug, Serialize)]
pub struct Removed {
    pub id: String,
    pub board: String,
    pub trashed: String,
    pub attachments: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Restored {
    pub id: String,
    pub board: String,
    pub path: String,
    pub section: Option<String>,
    pub attachments: bool,
}

fn attachments_of(board: &BoardRef, id: &NoteId) -> PathBuf {
    board
        .board
        .folder()
        .join(ATTACHMENTS_FOLDER)
        .join(id.as_str())
}

fn trashed_attachments_of(board: &BoardRef, id: &NoteId) -> PathBuf {
    board
        .board
        .folder()
        .join(TRASH_FOLDER)
        .join(ATTACHMENTS_FOLDER)
        .join(id.as_str())
}

pub fn remove(cx: &Context, text: &str, force: bool) -> Result<Removed> {
    let (board, id) = note_ref(cx, text)?;
    let file = live(&board, &id)?;
    if is_rules(&file) && !force {
        fail!(
            "the note {id} holds the rules of board {}, which agents read before they work on it; pass --force to delete them anyway",
            board.id
        )
    }
    let had_attachments = attachments_of(&board, &file.note.id).is_dir();
    match board.board.apply(Op::RemoveNote {
        note: file.note.id.clone(),
    }) {
        Ok(_) => {}
        Err(Error::NoteNotFound { .. }) => return Err(not_found(&board, &id)),
        Err(other) => return Err(Failure::from(other)),
    }
    Ok(Removed {
        trashed: board
            .board
            .folder()
            .join(TRASH_FOLDER)
            .join(&file.name)
            .display()
            .to_string(),
        attachments: had_attachments.then(|| {
            trashed_attachments_of(&board, &file.note.id)
                .display()
                .to_string()
        }),
        board: board.id.to_string(),
        id,
    })
}

pub fn render_removed(removed: &Removed) -> String {
    match &removed.attachments {
        Some(files) => format!(
            "Moved {} to the trash: {}\nand its attachments: {files}",
            removed.id, removed.trashed
        ),
        None => format!("Moved {} to the trash: {}", removed.id, removed.trashed),
    }
}

pub fn restore(cx: &Context, text: &str) -> Result<Restored> {
    let (board, id) = note_ref(cx, text)?;
    let missing = || {
        Failure(format!(
            "there is no note {id} in the trash of board {}; `wb note list --deleted` lists what is there",
            board.id
        ))
    };
    let Ok(note) = NoteId::parse(&id) else {
        return Err(missing());
    };
    let files_waiting =
        trashed_attachments_of(&board, &note).is_dir() && !attachments_of(&board, &note).exists();
    match board.board.apply(Op::RestoreNote { note: note.clone() }) {
        Ok(_) => {}
        Err(Error::NoteOnBoard { .. }) => {
            fail!("{id} is on board {} already, not in its trash", board.id)
        }
        Err(Error::NotInTrash { .. }) => return Err(missing()),
        Err(Error::FileExists { path }) => fail!("{path} already exists"),
        Err(other) => return Err(Failure::from(other)),
    }
    let attachments = files_waiting && attachments_of(&board, &note).is_dir();
    let mut file = live(&board, &id)?;
    if let Some(path) = file.note.placement.section.clone()
        && board.sections()?.of_note_line(&path).is_none()
    {
        let op = Op::MoveNote {
            note: note.clone(),
            place: Change {
                base: None,
                to: Place {
                    section: None,
                    ..Place::of(&file.note.placement)
                },
            },
        };
        if let Ok(Outcome::Applied { .. }) = board.board.apply(op) {
            file = live(&board, &id)?;
        }
        eprintln!(
            "Note: {id} named the section \"{path}\", which the board no longer has; its card goes back where it was. Move it with `wb note mv`."
        );
    }
    Ok(Restored {
        path: file.path.display().to_string(),
        board: board.id.to_string(),
        section: file
            .note
            .placement
            .section
            .as_ref()
            .map(ToString::to_string),
        attachments,
        id,
    })
}

pub fn render_restored(restored: &Restored) -> String {
    format!("Restored {}: {}", restored.id, restored.path)
}
