use std::fmt::Write;

use serde::Serialize;
use wb_model::{
    Change, Error, NoteId, NoteKind, Op, Place, SectionId, SectionPath, SectionRef, SectionTree,
    WorkspaceOp, WorkspaceOutcome, next_of,
};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result, fail};
use crate::notes::is_rules;
use crate::section;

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

pub(super) fn apply_move(board: &BoardRef, id: &str, note: &NoteId, to: Place) -> Result<()> {
    let op = Op::MoveNote {
        note: note.clone(),
        place: Change { base: None, to },
    };
    match board.board.apply(op) {
        Ok(_) => Ok(()),
        Err(Error::NoteNotFound { .. }) => Err(not_found(board, id)),
        Err(other) => Err(Failure::from(other)),
    }
}

pub struct Destination<'a> {
    pub section: Option<&'a str>,
    pub board: Option<&'a str>,
    pub create: bool,
}

pub fn move_note(cx: &Context, text: &str, to: &Destination) -> Result<Moved> {
    let (board, id) = note_ref(cx, text)?;
    if let Some(named) = to.board {
        let other = cx.board_named(named)?;
        if other.id != board.id {
            return move_to_board(cx, &board, &id, &other, to);
        }
    }
    let (section, create) = (to.section, to.create);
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

pub fn default_target(board: &BoardRef) -> Result<Option<SectionId>> {
    let config = board.board.config()?;
    let sections = SectionTree::from_config(&config);
    Ok(config
        .default_section
        .as_deref()
        .and_then(|id| SectionId::parse(id).ok())
        .filter(|id| sections.contains(id)))
}

fn move_to_board(
    cx: &Context,
    from: &BoardRef,
    id: &str,
    to: &BoardRef,
    destination: &Destination,
) -> Result<Moved> {
    let found = live(from, id)?;
    if found.note.kind == NoteKind::Board {
        fail!(
            "{id} is the card of a board inside {}, which cannot move to another board",
            from.id
        )
    }
    if is_rules(&found)
        && let Some(theirs) = to.board.notes()?.into_iter().find(is_rules)
    {
        fail!(
            "the note {id} holds the rules of board {}, and board {} has rules already ({}); a board has one",
            from.id,
            to.id,
            theirs.note.id
        )
    }
    let section = match destination.section {
        Some(named) => target(to, named, destination.create)?,
        None => default_target(to)?,
    };
    let path = section.as_ref().and_then(|section| {
        to.sections()
            .ok()
            .and_then(|sections| sections.path_of(section))
    });
    let op = WorkspaceOp::MoveNote {
        note: found.note.id.clone(),
        from: from.id.clone(),
        to: to.id.clone(),
        place: Change {
            base: None,
            to: Place {
                section: section.map(|id| SectionRef::Id { id }),
                stack: None,
                order: None,
            },
        },
    };
    let attachments = match cx.workspace()?.apply(op) {
        Ok(WorkspaceOutcome::NoteMoved { attachments, .. }) => attachments,
        Ok(_) => fail!("the note {id} changed while it was being moved; nothing was moved"),
        Err(Error::NoteNotFound { .. }) => return Err(not_found(from, id)),
        Err(other) => return Err(Failure::from(other)),
    };
    let file = live(to, id)?;
    Ok(Moved {
        path: file.path.display().to_string(),
        section: path.map(|path| path.to_string()),
        board: to.id.to_string(),
        rewritten: Vec::new(),
        attachments,
        left_stack: found.note.placement.stack,
        id: id.to_owned(),
    })
}

pub fn render_moved(moved: &Moved) -> String {
    let mut out = format!(
        "Moved {} to {} in {}",
        moved.id,
        moved.section.as_deref().unwrap_or("no section"),
        moved.board
    );
    if moved.attachments {
        out.push_str("\nIts attachments moved with it");
    }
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
    let Some(section) = sections.of_note_line(&from).cloned() else {
        fail!("the note {id} names the section \"{from}\", which the board does not have")
    };
    let next = config
        .section_entries()
        .iter()
        .find(|entry| entry.id == section.as_str())
        .and_then(next_of)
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

#[derive(Debug, Serialize)]
pub struct Copied {
    pub id: String,
    pub of: String,
    pub board: String,
    pub path: String,
    pub section: Option<String>,
    pub attachments: bool,
}

pub fn copy(cx: &Context, text: &str, to: &Destination) -> Result<Copied> {
    let (board, id) = note_ref(cx, text)?;
    let found = live(&board, &id)?;
    let target_board = match to.board {
        Some(named) => cx.board_named(named)?,
        None => cx.board_named(board.id.as_str())?,
    };
    let section = match to.section {
        None if target_board.id == board.id => found
            .note
            .placement
            .section
            .clone()
            .map(|path| SectionRef::Path { path }),
        Some(named) => target(&target_board, named, to.create)?.map(|id| SectionRef::Id { id }),
        None => default_target(&target_board)?.map(|id| SectionRef::Id { id }),
    };
    let op = WorkspaceOp::CopyNote {
        note: found.note.id.clone(),
        from: board.id.clone(),
        to: target_board.id.clone(),
        place: Place {
            section,
            stack: None,
            order: None,
        },
    };
    let (copy, attachments) = match cx.workspace()?.apply(op) {
        Ok(WorkspaceOutcome::NoteCopied {
            note, attachments, ..
        }) => (note, attachments),
        Ok(_) => fail!("the note {id} could not be copied; nothing was written"),
        Err(Error::NoteNotFound { .. }) => return Err(not_found(&board, &id)),
        Err(other) => return Err(Failure::from(other)),
    };
    let file = target_board.board.note_file(&copy.id)?;
    Ok(Copied {
        id: copy.id.to_string(),
        of: format!("{}#{id}", board.id),
        board: target_board.id.to_string(),
        path: file.path.display().to_string(),
        section: file.note.placement.section.map(|path| path.to_string()),
        attachments,
    })
}

pub fn render_copied(copied: &Copied) -> String {
    let mut out = format!("{}\n{}", copied.id, copied.path);
    if copied.attachments {
        out.push_str("\nIts attachments were copied with it");
    }
    out
}
