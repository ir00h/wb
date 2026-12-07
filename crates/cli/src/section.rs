use std::collections::HashMap;

use clap::Subcommand;
use serde::Serialize;
use serde_json::Value;
use wb_core::NoteFile;
use wb_model::{
    BoardConfig, Change, Error, HUE_MAX, HUE_MIN, Invalid, LayoutChange, MovedNote, Op, Outcome,
    Role, SectionChange, SectionId, SectionNode, SectionPath, SectionRef, SectionSettings,
    SectionTree, adjusted, describe, layout_of, same_section_name, tidied,
};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result, fail};
use crate::layout::LayoutArgs;
use crate::notes;
use crate::output::{count, emit, or_dash, table};

const CREATE_HINT: &str = " (pass --create to add it)";
const NO_SECTION: &str = "none";

#[derive(Subcommand)]
pub enum SectionCommand {
    #[command(
        about = "List the sections of the board as a tree, with their notes counted",
        long_about = "List the sections of the board as a tree, with the number of notes in each (not counting sections inside it), and which is the default and which the archive section.\n\nJSON: [{id, name, path, parent, depth, note, hue, notes, listed, default, archive, layout, next}]; `listed` is false for a section drawn in the app that board.config.json does not list yet; `layout` is the section's layout or null; `next` the id of the section its notes move on to, or null."
    )]
    List,
    #[command(
        about = "Add a section. The app draws its box",
        long_about = "Add a section to the board's config. The app draws its box, inside its parent's. Sibling sections may not share a name.\n\nJSON: {id, name, path, parent}",
        after_long_help = "Examples:\n  wb --workspace boards --board garden section add Beds --hue 120\n  wb --workspace boards --board garden section add Spring --parent Beds --note \"Started indoors\""
    )]
    Add {
        #[arg(help = "The section's name")]
        name: String,
        #[arg(
            long,
            value_name = "SECTION",
            help = "The section to put it in: a path like `Beds / Spring`, or an id"
        )]
        parent: Option<String>,
        #[arg(long, help = "A line shown under the section's name")]
        note: Option<String>,
        #[arg(
            long,
            help = "Its colour, as a hue from 0 to 360 [default: the app picks one]"
        )]
        hue: Option<f64>,
    },
    #[command(
        about = "Rename a section, and rewrite the notes in it so they follow",
        long_about = "Rename a section. The config changes first, then every note in the section or a section inside it gets the new path in its `section:` line.\n\nJSON: {id, from, to, notes: [id]}"
    )]
    Rename {
        #[arg(help = "The section: a path like `Beds / Spring`, or an id")]
        section: String,
        #[arg(help = "The new name")]
        name: String,
    },
    #[command(
        about = "Move a section into another one, or to the top level",
        long_about = "Move a section, with what it holds, into another section or to the top level (`--parent none`). The notes in it get their new paths.\n\nJSON: {id, from, to, notes: [id]}"
    )]
    Move {
        #[arg(help = "The section: a path or an id")]
        section: String,
        #[arg(
            long,
            required = true,
            value_name = "SECTION|none",
            help = "Where to: a section's path or id, or `none` for the top level"
        )]
        parent: Option<String>,
    },
    #[command(
        about = "Remove a section. Its notes stay, in its parent or in --move-to",
        long_about = "Remove a section from the config; the app removes its box and leaves the cards where they are. Its notes now name the section it sat in (or none at the top level), or --move-to. A section with sections inside it is refused unless --recursive, which removes them all and treats their notes the same way. A default or archive section that is removed is cleared.\n\nJSON: {removed: [id], notes: [id], to}"
    )]
    Rm {
        #[arg(help = "The section: a path or an id")]
        section: String,
        #[arg(
            long,
            value_name = "SECTION",
            help = "Put its notes into this section instead (a path or an id)"
        )]
        move_to: Option<String>,
        #[arg(long, help = "Also remove the sections inside it")]
        recursive: bool,
    },
    #[command(
        about = "Set how a section lays out what it holds, and the section its notes move on to",
        long_about = "Set how a section lays out what it holds, `layout` in its entry of board.config.json, and the section its notes move on to (`next`). Missing keys follow what is around it (see below).\n\nA layout says how a container lays out what it holds; every option sets one key, and `none` takes the key away so it follows what is around it again (the notes options the section around it, then the board; the others the defaults):\n- the sections inside: --arrange free|row|column|grid, --columns N (per row of a grid), --order manual|name|listed, --align stretch|start;\n- the notes: --view cards|compact|list, --card-columns N|auto, --card-order manual|title|title-desc|tag|date|date-desc (manual: the notes' own order, as placed while they have none; date: when each was made);\n- its size on each axis: --width/--height fit|fill|N with --min-/--max-width/height N: fit closes up around the content, fill takes the room an arranged parent gives, a max height wraps the notes into more columns.\nwb writes no position: the app carries the layout out when it has the board open, or when it opens it.\n\nJSON: one section as `wb section list` gives it: {id, name, path, parent, depth, note, hue, notes, listed, default, archive, layout, next}.",
        after_long_help = "Examples:\n  wb --workspace boards --board garden section set Beds --arrange grid --columns 3 --order name\n  wb --workspace boards --board garden section set Shed --card-columns 2 --card-order title\n  wb --workspace boards --board garden section set Beds --view compact --width fit --max-height 1200\n  wb --workspace boards --board garden section set Beds --next Shed\n  wb --workspace boards --board garden section set Beds --arrange none --no-next"
    )]
    Set {
        #[arg(help = "The section: a path like `Beds / Spring`, or an id")]
        section: String,
        #[arg(
            long,
            value_name = "SECTION",
            conflicts_with = "no_next",
            help = "The section its notes move on to: a path or an id"
        )]
        next: Option<String>,
        #[arg(long, help = "Take the next section away")]
        no_next: bool,
        #[command(flatten)]
        layout: Box<LayoutArgs>,
    },
    #[command(
        about = "Ask the app to tidy a section once, with its layout or with the one given",
        long_about = "Ask the app to tidy a section once: its notes into columns in their order, and the sections inside it as arranged. The layout options apply to this tidy only and are not stored; without them the section's own layout is used. The request waits in board.config.json until the app has the board open, which carries it out and removes it; one the app has not carried out within a day is dropped.\n\nJSON: {id, kind, target, path, layout}",
        after_long_help = "Examples:\n  wb --workspace boards --board garden section tidy Beds\n  wb --workspace boards --board garden section tidy Beds --arrange grid --card-order title"
    )]
    Tidy {
        #[arg(help = "The section: a path or an id")]
        section: String,
        #[command(flatten)]
        layout: Box<LayoutArgs>,
    },
    #[command(
        about = "Name the section a note goes to when it names none, or `none`",
        long_about = "Name the board's default section: where `wb note add` puts a note without --section, and where the app puts a note file that names no section. `none` clears it. `wb section list` marks it.\n\nJSON: {key, id, path}; id and path are null when cleared."
    )]
    SetDefault {
        #[arg(help = "The section: a path or an id, or `none`")]
        section: String,
    },
    #[command(
        about = "Name the section notes are archived to, or `none`",
        long_about = "Name the board's archive section: where notes that are done go. `none` clears it. `wb section list` marks it.\n\nJSON: {key, id, path}; id and path are null when cleared."
    )]
    SetArchive {
        #[arg(help = "The section: a path or an id, or `none`")]
        section: String,
    },
}

pub fn run(cx: &Context, command: SectionCommand) -> Result<()> {
    match command {
        SectionCommand::List => emit(cx.json, &list(cx)?[..], render_list),
        SectionCommand::Add {
            name,
            parent,
            note,
            hue,
        } => {
            let request = NewSection {
                name,
                parent,
                note: note.unwrap_or_default(),
                hue,
            };
            emit(cx.json, &add(cx, request)?, render_added)
        }
        SectionCommand::Rename { section, name } => {
            emit(cx.json, &rename(cx, &section, &name)?, render_changed)
        }
        SectionCommand::Move { section, parent } => emit(
            cx.json,
            &move_into(cx, &section, parent.as_deref().unwrap_or_default())?,
            render_changed,
        ),
        SectionCommand::Rm {
            section,
            move_to,
            recursive,
        } => emit(
            cx.json,
            &remove(cx, &section, move_to.as_deref(), recursive)?,
            render_removed,
        ),
        SectionCommand::Set {
            section,
            next,
            no_next,
            layout,
        } => emit(
            cx.json,
            &set(cx, &section, next.as_deref(), no_next, *layout)?,
            render_set,
        ),
        SectionCommand::Tidy { section, layout } => {
            emit(cx.json, &tidy(cx, Some(&section), *layout)?, render_tidy)
        }
        SectionCommand::SetDefault { section } => emit(
            cx.json,
            &set_role(cx, Role::Default, &section)?,
            render_role,
        ),
        SectionCommand::SetArchive { section } => emit(
            cx.json,
            &set_role(cx, Role::Archive, &section)?,
            render_role,
        ),
    }
}

#[derive(Debug, Serialize)]
pub struct SectionRow {
    pub id: String,
    pub name: String,
    pub path: String,
    pub parent: Option<String>,
    pub depth: usize,
    pub note: String,
    pub hue: Option<f64>,
    pub notes: usize,
    pub listed: bool,
    pub default: bool,
    pub archive: bool,
    pub layout: Option<Value>,
    pub next: Option<String>,
}

pub fn path_text(sections: &SectionTree, id: &SectionId) -> String {
    sections
        .path_of(id)
        .map(|path| path.to_string())
        .unwrap_or_default()
}

pub fn counts(sections: &SectionTree, notes: &[NoteFile]) -> (HashMap<SectionId, usize>, usize) {
    let (mut counts, mut unsectioned) = (HashMap::new(), 0);
    for file in notes.iter().filter(|file| !notes::is_rules(file)) {
        match &file.note.placement.section {
            None => unsectioned += 1,
            Some(path) => {
                if let Some(id) = sections.of_note_line(path) {
                    *counts.entry(id.clone()).or_insert(0) += 1;
                }
            }
        }
    }
    (counts, unsectioned)
}

pub fn rows(config: &BoardConfig, notes: &[NoteFile]) -> Vec<SectionRow> {
    let sections = SectionTree::from_config(config);
    let (counts, _) = counts(&sections, notes);
    let mut rows = Vec::new();
    let mut add = |node: &SectionNode, parent: Option<&SectionId>, depth: usize| {
        let entry = config
            .section_entries()
            .iter()
            .find(|entry| entry.id == node.id.as_str());
        let next = entry.and_then(|entry| entry.next.as_ref());
        rows.push(SectionRow {
            id: node.id.to_string(),
            name: node.name.clone(),
            path: path_text(&sections, &node.id),
            parent: parent.map(ToString::to_string),
            depth,
            note: entry.map(|entry| entry.note.clone()).unwrap_or_default(),
            hue: node.hue,
            notes: counts.get(&node.id).copied().unwrap_or(0),
            listed: true,
            default: config.default_section.as_deref() == Some(node.id.as_str()),
            archive: config.archive_section.as_deref() == Some(node.id.as_str()),
            layout: entry.and_then(layout_of).and_then(tidied),
            next: next.and_then(Value::as_str).map(str::to_owned),
        });
    };
    let mut stack: Vec<(&SectionNode, Option<&SectionId>, usize)> = Vec::new();
    let top = sections.nodes();
    stack.extend(top.iter().rev().map(|node| (node, None, 0)));
    while let Some((node, parent, depth)) = stack.pop() {
        add(node, parent, depth);
        stack.extend(
            node.children
                .iter()
                .rev()
                .map(|child| (child, Some(&node.id), depth + 1)),
        );
    }
    rows
}

fn changing(cx: &Context) -> Result<BoardRef> {
    let board = cx.board()?;
    let _a_change_another_program_still_holds_is_left_to_it =
        board.board.finish_unfinished_changes();
    Ok(board)
}

pub fn missing(id: &str) -> String {
    format!("{id} (missing)")
}

fn list(cx: &Context) -> Result<Vec<SectionRow>> {
    let board = cx.board()?;
    let notes = board.board.notes()?;
    Ok(rows(&board.board.config()?, &notes))
}

pub fn render_tree(rows: &[SectionRow]) -> String {
    let role = |row: &SectionRow| match (row.default, row.archive) {
        (true, true) => "default, archive",
        (true, false) => "default",
        (false, true) => "archive",
        (false, false) => "",
    };
    let path = |id: &str| {
        rows.iter()
            .find(|row| row.id == id)
            .map_or_else(|| missing(id), |row| row.path.clone())
    };
    let lines: Vec<Vec<String>> = rows
        .iter()
        .map(|row| {
            vec![
                format!("{}{}", "  ".repeat(row.depth), row.name),
                row.notes.to_string(),
                row.id.clone(),
                role(row).to_owned(),
                describe(row.layout.as_ref()),
                row.next.as_deref().map_or_else(|| or_dash(None), path),
            ]
        })
        .collect();
    table(
        &["SECTION", "NOTES", "ID", "ROLE", "LAYOUT", "NEXT"],
        &lines,
    )
}

fn render_list(rows: &[SectionRow]) -> String {
    if rows.is_empty() {
        "No sections.".to_owned()
    } else {
        render_tree(rows)
    }
}

pub fn missing_section(text: &str, sections: &SectionTree) -> Failure {
    no_such_section(text, sections, "")
}

fn no_such_section(text: &str, sections: &SectionTree, hint: &str) -> Failure {
    let paths: Vec<String> = rows_in_order(sections);
    let known = if paths.is_empty() {
        "the board has no sections yet".to_owned()
    } else {
        format!("sections: {}", paths.join("; "))
    };
    Failure(format!(
        "there is no section \"{}\" on this board{hint}; {known}",
        text.trim()
    ))
}

fn rows_in_order(sections: &SectionTree) -> Vec<String> {
    let mut paths = Vec::new();
    let mut stack: Vec<SectionNode> = sections.nodes().into_iter().rev().collect();
    while let Some(node) = stack.pop() {
        paths.push(path_text(sections, &node.id));
        stack.extend(node.children.into_iter().rev());
    }
    paths
}

pub fn named(sections: &SectionTree, text: &str) -> Result<SectionRef> {
    match sections.current(text) {
        Some(id) => Ok(SectionRef::Id { id: id.clone() }),
        None => Err(missing_section(text, sections)),
    }
}

pub fn existing_or_made(board: &BoardRef, text: &str, create: bool) -> Result<SectionId> {
    let sections = board.sections()?;
    if let Some(id) = sections.current(text) {
        return Ok(id.clone());
    }
    let Some(wanted) = SectionPath::parse(text).filter(|_| create) else {
        return Err(no_such_section(
            text,
            &sections,
            if create { "" } else { CREATE_HINT },
        ));
    };
    let mut parent: Option<SectionId> = None;
    for depth in 1..=wanted.names().len() {
        let path = SectionPath::from_names(&wanted.names()[..depth]);
        let existing = path.and_then(|path| {
            board
                .sections()
                .ok()?
                .current_ref(&SectionRef::Path { path })
                .cloned()
        });
        let id = match existing {
            Some(id) => id,
            None => made(board, &wanted.names()[depth - 1], parent.as_ref())?,
        };
        parent = Some(id);
    }
    parent.ok_or_else(|| no_such_section(text, &sections, ""))
}

fn made(board: &BoardRef, name: &str, parent: Option<&SectionId>) -> Result<SectionId> {
    let op = Op::AddSection {
        name: name.to_owned(),
        parent: parent.map(|id| SectionRef::Id { id: id.clone() }),
        note: String::new(),
        hue: None,
    };
    match board.board.apply(op)? {
        Outcome::SectionAdded { section } => Ok(section.id),
        _ => fail!("the section {name} was written but cannot be read back"),
    }
}

#[derive(Debug, Serialize)]
pub struct AddedSection {
    pub id: String,
    pub name: String,
    pub path: String,
    pub parent: Option<String>,
}

pub struct NewSection {
    pub name: String,
    pub parent: Option<String>,
    pub note: String,
    pub hue: Option<f64>,
}

fn add(cx: &Context, request: NewSection) -> Result<AddedSection> {
    let board = changing(cx)?;
    let parent = match request.parent.as_deref() {
        Some(text) => Some(named(&board.sections()?, text)?),
        None => None,
    };
    let parent_id = match &parent {
        Some(SectionRef::Id { id }) => Some(id.clone()),
        _ => None,
    };
    let op = Op::AddSection {
        name: request.name,
        parent,
        note: request.note,
        hue: request.hue,
    };
    let outcome = board.board.apply(op).map_err(|error| match error {
        Error::Invalid {
            problem: Invalid::SectionNameTaken { name },
        } => name_taken(&board, &name, parent_id.as_ref()),
        Error::Invalid {
            problem: Invalid::HueOutOfRange,
        } => Failure(format!(
            "a hue is a number from {HUE_MIN} to {HUE_MAX}, not {}",
            request.hue.unwrap_or_default()
        )),
        other => Failure::from(other),
    })?;
    let Outcome::SectionAdded { section } = outcome else {
        fail!("the section was written but cannot be read back")
    };
    let sections = board.sections()?;
    Ok(AddedSection {
        path: path_text(&sections, &section.id),
        id: section.id.to_string(),
        name: section.name,
        parent: parent_id.map(|id| id.to_string()),
    })
}

fn name_taken(board: &BoardRef, name: &str, parent: Option<&SectionId>) -> Failure {
    let Ok(config) = board.board.config() else {
        return Failure(format!("there is already a section \"{name}\" there"));
    };
    let sections = SectionTree::from_config(&config);
    let sibling = config.section_entries().iter().find(|entry| {
        entry.parent.as_deref() == parent.map(SectionId::as_str)
            && same_section_name(&entry.name, name)
    });
    let place = match parent {
        Some(parent) => format!("in \"{}\"", path_text(&sections, parent)),
        None => "at the top level".to_owned(),
    };
    match sibling {
        Some(sibling) => Failure(format!(
            "there is already a section \"{}\" {place} ({}); sibling sections need different names",
            sibling.name, sibling.id
        )),
        None => Failure(format!(
            "there is already a section \"{name}\" {place}; sibling sections need different names"
        )),
    }
}

fn render_added(added: &AddedSection) -> String {
    format!("{}\n{}", added.id, added.path)
}

#[derive(Debug, Serialize)]
pub struct Changed {
    pub id: String,
    pub from: String,
    pub to: String,
    pub notes: Vec<String>,
}

fn found(sections: &SectionTree, text: &str) -> Result<SectionId> {
    sections
        .current(text)
        .cloned()
        .ok_or_else(|| missing_section(text, sections))
}

fn change_sections(
    board: &BoardRef,
    change: SectionChange,
    parent: Option<&SectionId>,
    typed: &[(&SectionId, &str)],
) -> Result<(Vec<SectionId>, Vec<MovedNote>)> {
    let outcome = board
        .board
        .apply(Op::ChangeSection { change })
        .map_err(|error| match error {
            Error::Invalid {
                problem: Invalid::SectionNameTaken { name },
            } => name_taken(board, &name, parent),
            Error::Invalid {
                problem: Invalid::HoldsSections { path, inner },
            } => {
                let inner: Vec<String> = inner.iter().map(|path| format!("\"{path}\"")).collect();
                Failure(format!(
                    "\"{path}\" holds other sections ({}); remove those first, or pass --recursive to remove them too",
                    inner.join(", ")
                ))
            }
            Error::Invalid {
                problem: Invalid::MoveToRemoved { path },
            } => Failure(format!("--move-to \"{path}\" is being removed itself")),
            Error::SectionNotFound {
                section: SectionRef::Id { id },
            } => gone(board, &id, typed),
            other => Failure::from(other),
        })?;
    match outcome {
        Outcome::SectionsChanged { removed, moved, .. } => Ok((removed, moved)),
        _ => fail!("the sections were written but cannot be read back"),
    }
}

fn gone(board: &BoardRef, id: &SectionId, typed: &[(&SectionId, &str)]) -> Failure {
    let text = typed.iter().find(|(named, _)| *named == id);
    match (text, board.sections()) {
        (Some((_, text)), Ok(sections)) => missing_section(text, &sections),
        _ => Failure::from(Error::SectionNotFound {
            section: SectionRef::Id { id: id.clone() },
        }),
    }
}

fn ids<T: ToString>(items: impl IntoIterator<Item = T>) -> Vec<String> {
    items.into_iter().map(|item| item.to_string()).collect()
}

#[derive(Debug, Serialize)]
pub struct SectionsRemoved {
    pub removed: Vec<String>,
    pub notes: Vec<String>,
    pub to: Option<String>,
}

fn remove(
    cx: &Context,
    text: &str,
    move_to: Option<&str>,
    recursive: bool,
) -> Result<SectionsRemoved> {
    let board = changing(cx)?;
    let sections = board.sections()?;
    let id = found(&sections, text)?;
    let named_move_to = move_to;
    let move_to = match move_to {
        Some(text) => Some(found(&sections, text)?),
        None => None,
    };
    let to = move_to
        .clone()
        .or_else(|| sections.parent_of(&id).cloned())
        .map(|to| path_text(&sections, &to));
    let mut typed = vec![(&id, text)];
    if let (Some(to), Some(named)) = (&move_to, named_move_to) {
        typed.push((to, named));
    }
    let change = SectionChange::Remove {
        section: id.clone(),
        recursive,
        move_to: move_to.clone(),
    };
    let (removed, moved) = change_sections(&board, change, None, &typed)?;
    Ok(SectionsRemoved {
        removed: ids(removed),
        notes: ids(moved.into_iter().map(|moved| moved.note)),
        to,
    })
}

fn render_removed(removed: &SectionsRemoved) -> String {
    format!(
        "Removed {}; {} now in {}",
        count(removed.removed.len(), "section", "sections"),
        count(removed.notes.len(), "note is", "notes are"),
        removed.to.as_deref().unwrap_or("no section")
    )
}

fn changed(
    board: &BoardRef,
    id: &SectionId,
    from: String,
    change: SectionChange,
    parent: Option<&SectionId>,
    typed: &[(&SectionId, &str)],
) -> Result<Changed> {
    let (_, moved) = change_sections(board, change, parent, typed)?;
    Ok(Changed {
        to: path_text(&board.sections()?, id),
        id: id.to_string(),
        from,
        notes: ids(moved.into_iter().map(|moved| moved.note)),
    })
}

fn rename(cx: &Context, text: &str, name: &str) -> Result<Changed> {
    let board = changing(cx)?;
    let sections = board.sections()?;
    let id = found(&sections, text)?;
    let from = path_text(&sections, &id);
    let change = SectionChange::Rename {
        section: id.clone(),
        name: Change {
            base: None,
            to: name.to_owned(),
        },
    };
    let parent = sections.parent_of(&id).cloned();
    changed(&board, &id, from, change, parent.as_ref(), &[(&id, text)])
}

fn move_into(cx: &Context, text: &str, parent: &str) -> Result<Changed> {
    let board = changing(cx)?;
    let sections = board.sections()?;
    let id = found(&sections, text)?;
    let named_parent = parent;
    let parent = if parent.trim().eq_ignore_ascii_case(NO_SECTION) {
        None
    } else {
        Some(found(&sections, parent)?)
    };
    let from = path_text(&sections, &id);
    let change = SectionChange::Move {
        section: id.clone(),
        parent: Change {
            base: None,
            to: parent.clone(),
        },
    };
    let mut typed = vec![(&id, text)];
    if let Some(parent) = &parent {
        typed.push((parent, named_parent));
    }
    changed(&board, &id, from, change, parent.as_ref(), &typed)
}

fn render_changed(changed: &Changed) -> String {
    format!(
        "{} is now {}; {} rewritten",
        changed.from,
        changed.to,
        count(changed.notes.len(), "note", "notes")
    )
}

fn set(
    cx: &Context,
    text: &str,
    next: Option<&str>,
    no_next: bool,
    layout: LayoutArgs,
) -> Result<SectionRow> {
    let board = changing(cx)?;
    let sections = board.sections()?;
    let id = found(&sections, text)?;
    let layout = layout.settings();
    if layout.is_empty() && next.is_none() && !no_next {
        fail!(
            "nothing to change: pass a layout option such as --arrange grid, or --next <section> or --no-next; see `wb section set --help`"
        )
    }
    let named_next = next;
    let next = match next {
        Some(text) => Some(Some(found(&sections, text)?)),
        None => no_next.then_some(None),
    };
    let mut typed = vec![(&id, text)];
    if let (Some(Some(next)), Some(named)) = (&next, named_next) {
        typed.push((next, named));
    }
    let settings = SectionSettings {
        layout: (!layout.is_empty()).then_some(LayoutChange::Adjust { settings: layout }),
        next: next.clone().map(|to| Change { base: None, to }),
    };
    change_sections(
        &board,
        SectionChange::Set {
            section: id.clone(),
            settings,
        },
        None,
        &typed,
    )?;
    let notes = board.board.notes()?;
    rows(&board.board.config()?, &notes)
        .into_iter()
        .find(|row| row.id == id.as_str())
        .ok_or_else(|| Failure("the section was written but cannot be read back".to_owned()))
}

fn render_set(row: &SectionRow) -> String {
    format!(
        "{}: layout {}; next section {}",
        row.path,
        describe(row.layout.as_ref()),
        row.next.as_deref().unwrap_or(NO_SECTION)
    )
}

#[derive(Debug, Serialize)]
pub struct Requested {
    pub id: String,
    pub kind: String,
    pub target: Option<SectionId>,
    pub path: Option<String>,
    pub layout: Option<Value>,
}

pub fn tidy(cx: &Context, text: Option<&str>, layout: LayoutArgs) -> Result<Requested> {
    let board = changing(cx)?;
    let sections = board.sections()?;
    let target = text.map(|text| found(&sections, text)).transpose()?;
    let layout =
        adjusted(None, &layout.settings()).map_err(|problem| Error::Invalid { problem })?;
    let request = board.board.ask_tidy(target.as_ref(), layout.as_ref())?;
    Ok(Requested {
        path: request.target.as_ref().map(|id| path_text(&sections, id)),
        id: request.id,
        kind: request.kind,
        target: request.target,
        layout: request.layout,
    })
}

pub fn render_tidy(requested: &Requested) -> String {
    let what = requested
        .path
        .as_ref()
        .map_or_else(|| "the board".to_owned(), |path| format!("\"{path}\""));
    format!(
        "Asked the app to tidy {what} once (request {}); it does so when it has the board open, within a day",
        requested.id
    )
}

#[derive(Debug, Serialize)]
pub struct RoleSet {
    pub key: &'static str,
    pub id: Option<String>,
    pub path: Option<String>,
}

fn set_role(cx: &Context, role: Role, text: &str) -> Result<RoleSet> {
    let board = changing(cx)?;
    let sections = board.sections()?;
    let id = if text.trim().eq_ignore_ascii_case(NO_SECTION) {
        None
    } else {
        Some(found(&sections, text)?)
    };
    let change = SectionChange::SetRole {
        role,
        section: Change {
            base: None,
            to: id.clone(),
        },
    };
    let typed: Vec<(&SectionId, &str)> = id.iter().map(|id| (id, text)).collect();
    change_sections(&board, change, None, &typed)?;
    Ok(RoleSet {
        key: match role {
            Role::Default => "defaultSection",
            Role::Archive => "archiveSection",
        },
        path: id.as_ref().map(|id| path_text(&sections, id)),
        id: id.map(|id| id.to_string()),
    })
}

fn render_role(set: &RoleSet) -> String {
    let what = if set.key == "defaultSection" {
        "default"
    } else {
        "archive"
    };
    match &set.path {
        Some(path) => format!("The {what} section is {path}"),
        None => format!("The board has no {what} section now"),
    }
}
