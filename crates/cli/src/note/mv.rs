use std::fmt::Write;

use serde::Serialize;
use wb_model::{
    Change, Error, NoteId, Op, Outcome, Place, SectionId, SectionPath, SectionRef, SectionTree,
};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result, fail};
use crate::section::{self, NEXT_KEY};

use super::{live, not_found, note_ref};

const NO_SECTION: &str = "none";

#[derive(Debug, Serialize)]
pub struct Moved {
    pub id: String,
    pub board: String,
    pub path: String,
    pub section: Option<String>,
    pub rewritten: Vec<String>,
    pub attachments: bool,
    pub left_stack: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct MovedOn {
    pub id: String,
    pub board: String,
    pub path: String,
    pub from: String,
    pub section: String,
    pub next: String,
}

pub fn target(board: &BoardRef, named: &str, create: bool) -> Result<Option<SectionId>> {
    if named.trim().eq_ignore_ascii_case(NO_SECTION) {
        return Ok(None);
    }
    section::existing_or_made(board, named, create).map(Some)
}

fn apply_move(board: &BoardRef, id: &str, note: &NoteId, to: Place) -> Result<()> {
    let op = Op::MoveNote {
        note: note.clone(),
        place: Change { base: None, to },
    };
    match board.board.apply(op) {
        Ok(Outcome::Applied { .. }) => Ok(()),
        Ok(_) => fail!("the note {id} changed while it was being moved; nothing was written"),
        Err(Error::NoteNotFound { .. }) => Err(not_found(board, id)),
        Err(other) => Err(Failure::from(other)),
    }
}

pub fn move_note(cx: &Context, text: &str, section: Option<&str>, create: bool) -> Result<Moved> {
    let (board, id) = note_ref(cx, text)?;
    let Some(section) = section else {
        fail!("say where to: --section <path>, --section none, or --to-board <board>")
    };
    let found = live(&board, &id)?;
    let target = target(&board, section, create)?;
    let sections = board.sections()?;
    let path: Option<SectionPath> = target.as_ref().and_then(|id| sections.path_of(id));
    let placement = &found.note.placement;
    let place = if placement.section == path {
        Place::of(placement)
    } else {
        Place {
            section: target.map(|id| SectionRef::Id { id }),
            stack: None,
            order: None,
        }
    };
    let left_stack = placement.stack.clone().filter(|_| place.stack.is_none());
    apply_move(&board, &id, &found.note.id, place)?;
    let file = live(&board, &id)?;
    Ok(Moved {
        path: file.path.display().to_string(),
        section: path.map(|path| path.to_string()),
        board: board.id.to_string(),
        rewritten: Vec::new(),
        attachments: false,
        left_stack,
        id,
    })
}

pub fn render_moved(moved: &Moved) -> String {
    let mut out = format!(
        "Moved {} to {} in {}",
        moved.id,
        moved.section.as_deref().unwrap_or("no section"),
        moved.board
    );
    if let Some(stack) = &moved.left_stack {
        let _ = write!(out, "\nIt left the stack \"{stack}\"");
    }
    out
}

pub fn move_next(cx: &Context, text: &str) -> Result<MovedOn> {
    let (board, id) = note_ref(cx, text)?;
    let found = live(&board, &id)?;
    let config = board.board.config()?;
    let sections = SectionTree::from_config(&config);
    let Some(from) = found.note.placement.section.clone() else {
        fail!("the note {id} is in no section, so it has no next section")
    };
    let Some(section) = sections.resolve(&from).cloned() else {
        fail!("the note {id} names the section \"{from}\", which the board does not have")
    };
    let next = config
        .section_entries()
        .iter()
        .find(|entry| entry.id == section.as_str())
        .and_then(|entry| entry.extra.get(NEXT_KEY))
        .and_then(serde_json::Value::as_str)
        .and_then(|next| SectionId::parse(next).ok())
        .filter(|next| *next != section && sections.contains(next));
    let Some(next) = next else {
        fail!(
            "\"{from}\" has no next section; give it one with `wb section set \"{from}\" --next <section>`"
        )
    };
    let to = sections
        .path_of(&next)
        .map(|path| path.to_string())
        .unwrap_or_default();
    let place = Place {
        section: Some(SectionRef::Id { id: next.clone() }),
        stack: None,
        order: None,
    };
    apply_move(&board, &id, &found.note.id, place)?;
    let file = live(&board, &id)?;
    Ok(MovedOn {
        path: file.path.display().to_string(),
        board: board.id.to_string(),
        from: from.to_string(),
        section: to,
        next: next.to_string(),
        id,
    })
}

pub fn render_moved_on(moved: &MovedOn) -> String {
    format!(
        "Moved {} from {} to {}",
        moved.id, moved.from, moved.section
    )
}
