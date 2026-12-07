use clap::Args;
use serde::Serialize;
use wb_core::NoteFile;
use wb_model::{NoteId, Place, SectionPath, SectionRef, order_at, same_section_name};

use crate::context::{BoardRef, Context};
use crate::error::{Result, fail};
use crate::output::count;

use super::add::stack_name;
use super::list::{NoteSummary, sort_top_first};
use super::mv::{apply_move, target};
use super::{live, note_ref};

const NO_SECTION: &str = "no section";

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum StackPlace {
    AsOrdered,
    Top,
    Bottom,
    Order(f64),
}

#[derive(Args)]
pub struct StackArgs {
    #[arg(required = true, help = "The notes: `id`, or `board#id`")]
    ids: Vec<String>,
    #[arg(
        long,
        value_name = "NAME",
        help = "The stack's name [default: the stack a single note lies in]"
    )]
    name: Option<String>,
    #[arg(
        long,
        value_name = "SECTION|none",
        help = "Move the notes to this section first (a path, an id, or `none`)"
    )]
    section: Option<String>,
    #[arg(
        long,
        requires = "section",
        help = "With --section: add the section when the config lacks it"
    )]
    create: bool,
    #[arg(
        long,
        conflicts_with_all = ["bottom", "order"],
        help = "Put the notes on top of the stack"
    )]
    top: bool,
    #[arg(
        long,
        conflicts_with = "order",
        help = "Put the notes at the bottom of the stack"
    )]
    bottom: bool,
    #[arg(
        long,
        value_name = "N",
        help = "The note's place in the stack, a number; lower is nearer the top"
    )]
    order: Option<f64>,
}

impl StackArgs {
    pub fn into_request(self) -> StackRequest {
        let place = match (self.top, self.bottom, self.order) {
            (true, _, _) => StackPlace::Top,
            (_, true, _) => StackPlace::Bottom,
            (_, _, Some(order)) => StackPlace::Order(order),
            _ => StackPlace::AsOrdered,
        };
        StackRequest {
            ids: self.ids,
            name: self.name,
            section: self.section,
            create: self.create,
            place,
        }
    }
}

pub struct StackRequest {
    pub ids: Vec<String>,
    pub name: Option<String>,
    pub section: Option<String>,
    pub create: bool,
    pub place: StackPlace,
}

#[derive(Debug, Serialize)]
pub struct Stacked {
    pub board: String,
    pub stack: String,
    pub section: Option<String>,
    pub notes: Vec<NoteSummary>,
}

fn holds(file: &NoteFile, section: Option<&SectionPath>, name: &str) -> bool {
    file.note
        .placement
        .stack
        .as_deref()
        .is_some_and(|stack| same_section_name(stack, name))
        && same_section(file.note.placement.section.as_ref(), section)
}

fn members(board: &BoardRef, section: Option<&SectionPath>, name: &str) -> Result<Vec<NoteFile>> {
    let mut stack: Vec<NoteFile> = board
        .board
        .notes()?
        .into_iter()
        .filter(|file| holds(file, section, name))
        .collect();
    sort_top_first(board, &mut stack)?;
    Ok(stack)
}

fn picked(cx: &Context, ids: &[String]) -> Result<(BoardRef, Vec<NoteFile>)> {
    let mut board: Option<BoardRef> = None;
    let mut found = Vec::new();
    for text in ids {
        let (on, id) = note_ref(cx, text)?;
        if let Some(first) = &board
            && first.id != on.id
        {
            fail!(
                "the notes of a stack are on one board; {text} is on board {}",
                on.id
            )
        }
        found.push(live(&on, &id)?);
        board = Some(on);
    }
    let Some(board) = board else {
        fail!("name the notes to stack")
    };
    Ok((board, found))
}

fn shared_section(
    board: &BoardRef,
    request: &StackRequest,
    found: &[NoteFile],
) -> Result<Option<SectionPath>> {
    if let Some(named) = &request.section {
        let id = target(board, named, request.create)?;
        return Ok(id.and_then(|id| board.sections().ok()?.path_of(&id)));
    }
    let first = &found[0].note;
    if let Some(other) = found.iter().find(|file| {
        !same_section(
            file.note.placement.section.as_ref(),
            first.placement.section.as_ref(),
        )
    }) {
        fail!(
            "{} and {} are in different sections, and a stack lies in one; pass --section to move them there first",
            first.id,
            other.note.id
        )
    }
    Ok(first.placement.section.clone())
}

pub fn stack(cx: &Context, request: &StackRequest) -> Result<Stacked> {
    let (board, found) = picked(cx, &request.ids)?;
    let section = shared_section(&board, request, &found)?;
    let name = match stack_name(request.name.as_deref())? {
        Some(name) => name,
        None => match found.as_slice() {
            [single] if single.note.placement.stack.is_some() => {
                single.note.placement.stack.clone().unwrap_or_default()
            }
            _ => fail!("name the stack with --name"),
        },
    };
    if matches!(request.place, StackPlace::Order(_)) && found.len() > 1 {
        fail!("--order places one note; give --top or --bottom for several")
    }
    let section_ref = section.clone().map(|path| SectionRef::Path { path });
    for file in &found {
        let order = match request.place {
            StackPlace::Order(order) => Some(order),
            _ if holds(file, section.as_ref(), &name) => file.note.placement.order,
            _ => None,
        };
        let place = Place {
            section: section_ref.clone(),
            stack: Some(name.clone()),
            order,
        };
        apply_move(&board, file.note.id.as_str(), &file.note.id, place)?;
    }
    let ids: Vec<&NoteId> = found.iter().map(|file| &file.note.id).collect();
    let placed: Vec<&NoteId> = match request.place {
        StackPlace::Top => ids.into_iter().rev().collect(),
        StackPlace::Bottom => ids,
        StackPlace::AsOrdered | StackPlace::Order(_) => Vec::new(),
    };
    for id in placed {
        let stack = members(&board, section.as_ref(), &name)?;
        let others: Vec<(&NoteId, Option<f64>)> = stack
            .iter()
            .filter(|file| file.note.id != *id)
            .map(|file| (&file.note.id, file.note.placement.order))
            .collect();
        let index = if request.place == StackPlace::Top {
            0
        } else {
            others.len()
        };
        for (note, order) in order_at(id, &others, index) {
            let Some(file) = stack.iter().find(|file| file.note.id == note) else {
                continue;
            };
            let place = Place {
                order: Some(order),
                ..Place::of(&file.note.placement)
            };
            apply_move(&board, note.as_str(), &note, place)?;
        }
    }
    let stack = members(&board, section.as_ref(), &name)?;
    Ok(Stacked {
        board: board.id.to_string(),
        stack: name,
        section: section.map(|path| path.to_string()),
        notes: stack.iter().map(NoteSummary::of).collect(),
    })
}

pub fn render_stacked(stacked: &Stacked) -> String {
    let mut lines = vec![format!(
        "Stack \"{}\" in {}, top first:",
        stacked.stack,
        stacked.section.as_deref().unwrap_or(NO_SECTION)
    )];
    lines.extend(
        stacked
            .notes
            .iter()
            .map(|note| format!("  {}  {}", note.id, note.title)),
    );
    lines.join("\n")
}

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
