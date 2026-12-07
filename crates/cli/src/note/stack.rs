use serde::Serialize;
use wb_core::NoteFile;
use wb_model::{Place, SectionPath, same_section_name};

use crate::context::{BoardRef, Context};
use crate::error::{Result, fail};
use crate::output::count;

use super::mv::{apply_move, target};
use super::{live, note_ref};

const NO_SECTION: &str = "no section";

#[derive(Debug, Serialize)]
pub struct Unstacked {
    pub board: String,
    pub notes: Vec<String>,
}

fn same_section(one: Option<&SectionPath>, other: Option<&SectionPath>) -> bool {
    let (one, other) = (
        one.map(SectionPath::names).unwrap_or_default(),
        other.map(SectionPath::names).unwrap_or_default(),
    );
    one.len() == other.len()
        && one
            .iter()
            .zip(other)
            .all(|(one, other)| same_section_name(one, other))
}

fn stack_named(board: &BoardRef, name: &str, section: Option<&str>) -> Result<Vec<NoteFile>> {
    let wanted = match section {
        Some(named) => {
            Some(target(board, named, false)?.and_then(|id| board.sections().ok()?.path_of(&id)))
        }
        None => None,
    };
    let members: Vec<NoteFile> = board
        .board
        .notes()?
        .into_iter()
        .filter(|file| {
            file.note
                .placement
                .stack
                .as_deref()
                .is_some_and(|stack| same_section_name(stack, name))
        })
        .filter(|file| {
            wanted.as_ref().is_none_or(|path| {
                same_section(file.note.placement.section.as_ref(), path.as_ref())
            })
        })
        .collect();
    if members.is_empty() {
        fail!("no note lies in a stack called \"{name}\"")
    }
    let mut sections: Vec<String> = members
        .iter()
        .map(|file| {
            file.note
                .placement
                .section
                .as_ref()
                .map_or_else(|| NO_SECTION.to_owned(), ToString::to_string)
        })
        .collect();
    sections.sort();
    sections.dedup();
    if sections.len() > 1 {
        fail!(
            "there are stacks called \"{name}\" in {}; pass --section to say which",
            sections.join(", ")
        )
    }
    Ok(members)
}

pub fn unstack(
    cx: &Context,
    ids: &[String],
    name: Option<&str>,
    section: Option<&str>,
) -> Result<Unstacked> {
    let mut boards: Vec<BoardRef> = Vec::new();
    let mut picked: Vec<(usize, NoteFile)> = Vec::new();
    for text in ids {
        let (board, id) = note_ref(cx, text)?;
        let file = live(&board, &id)?;
        if file.note.placement.stack.is_none() {
            fail!("{id} lies in no stack")
        }
        boards.push(board);
        picked.push((boards.len() - 1, file));
    }
    if let Some(name) = name {
        let board = cx.board()?;
        let members = stack_named(&board, name, section)?;
        boards.push(board);
        picked.extend(members.into_iter().map(|file| (boards.len() - 1, file)));
    }
    let Some((first, _)) = picked.first() else {
        fail!("name the notes to take out, or the stack with --name")
    };
    let mut taken = Unstacked {
        board: boards[*first].id.to_string(),
        notes: Vec::new(),
    };
    for (board, file) in &picked {
        let place = Place {
            stack: None,
            order: None,
            ..Place::of(&file.note.placement)
        };
        let id = file.note.id.to_string();
        apply_move(&boards[*board], &id, &file.note.id, place)?;
        if !taken.notes.contains(&id) {
            taken.notes.push(id);
        }
    }
    Ok(taken)
}

pub fn render_unstacked(taken: &Unstacked) -> String {
    format!(
        "Took {} out of their stack: {}",
        count(taken.notes.len(), "note", "notes"),
        taken.notes.join(", ")
    )
}
