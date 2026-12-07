use std::collections::BTreeMap;

use clap::Subcommand;
use serde::Serialize;
use serde_json::Number;
use wb_core::NoteFile;
use wb_model::{HUE_MAX, HUE_MIN, Tag, TagLook};

use crate::context::Context;
use crate::error::{Result, fail};
use crate::notes::{self, known_tags, refuse_look_alikes};
use crate::output::{count, emit, table};

#[derive(Subcommand)]
pub enum TagCommand {
    #[command(
        about = "List the tags in use, with how many notes carry each, and the tags the board colours",
        long_about = "List the tags in use with how many notes carry each, and the tags the board's config colours (a board whose config lists no tags colours the default ones).\n\nJSON: [{name, notes, coloured, hue}]"
    )]
    List,
    #[command(
        about = "Declare a tag in the board's config, with a colour or the plain look",
        long_about = "Declare a tag in the board's config: cards carrying it take its colour, or the plain look without --hue. A tag close to an existing one is refused unless --new-tag.\n\nJSON: {name, hue}"
    )]
    Add {
        #[arg(help = "The tag, like `plan` or `ticket/abc-12`")]
        name: String,
        #[arg(long, help = "Its colour, as a hue from 0 to 360")]
        hue: Option<f64>,
        #[arg(long, help = "Accept a tag that is close to an existing one")]
        new_tag: bool,
    },
    #[command(
        about = "Remove a tag from the config, and with --from-notes from every note",
        long_about = "Remove a tag from the board's config, so it colours nothing, and with --from-notes take it off every note.\n\nJSON: {name, config, notes: [id]}"
    )]
    Rm {
        #[arg(help = "The tag")]
        name: String,
        #[arg(long, help = "Also take it off every note that carries it")]
        from_notes: bool,
    },
    #[command(
        about = "Rename a tag in the config and on every note",
        long_about = "Rename a tag in the board's config, keeping its colour, and on every note that carries it. Renaming to a tag that exists merges the two.\n\nJSON: {from, to, notes: [id]}"
    )]
    Rename {
        #[arg(help = "The tag as it is now")]
        old: String,
        #[arg(help = "Its new name")]
        new: String,
        #[arg(long, help = "Accept a new name that is close to an existing tag")]
        new_tag: bool,
    },
}

#[derive(Debug, Serialize)]
pub struct TagRow {
    pub name: String,
    pub notes: usize,
    pub coloured: bool,
    pub hue: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct AddedTag {
    pub name: String,
    pub hue: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct RemovedTag {
    pub name: String,
    pub config: bool,
    pub notes: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct RenamedTag {
    pub from: String,
    pub to: String,
    pub notes: Vec<String>,
}

pub fn run(cx: &Context, command: TagCommand) -> Result<()> {
    match command {
        TagCommand::List => emit(cx.json, &list(cx)?[..], render_list),
        TagCommand::Add { name, hue, new_tag } => {
            emit(cx.json, &add(cx, &name, hue, new_tag)?, render_added)
        }
        TagCommand::Rm { name, from_notes } => {
            emit(cx.json, &remove(cx, &name, from_notes)?, render_removed)
        }
        TagCommand::Rename { old, new, new_tag } => {
            emit(cx.json, &rename(cx, &old, &new, new_tag)?, render_renamed)
        }
    }
}

fn carried(files: &[NoteFile]) -> BTreeMap<String, usize> {
    let mut counts = BTreeMap::new();
    for tag in files.iter().flat_map(|file| file.note.shown_tags()) {
        *counts.entry(tag.to_string()).or_insert(0) += 1;
    }
    counts
}

fn list(cx: &Context) -> Result<Vec<TagRow>> {
    let board = cx.board()?;
    let config = board.board.config()?;
    let mut rows: Vec<TagRow> = carried(&board.board.notes()?)
        .into_iter()
        .map(|(name, notes)| TagRow {
            name,
            notes,
            coloured: false,
            hue: None,
        })
        .collect();
    for colour in config.tag_colours() {
        let hue = colour.hue.as_ref().and_then(Number::as_f64);
        match rows.iter_mut().find(|row| row.name == colour.name) {
            Some(row) => (row.coloured, row.hue) = (true, hue),
            None => rows.push(TagRow {
                name: colour.name,
                notes: 0,
                coloured: true,
                hue,
            }),
        }
    }
    rows.sort_by(|one, other| {
        other
            .notes
            .cmp(&one.notes)
            .then_with(|| one.name.cmp(&other.name))
    });
    Ok(rows)
}

fn render_list(rows: &[TagRow]) -> String {
    if rows.is_empty() {
        return "No tags.".to_owned();
    }
    let lines: Vec<Vec<String>> = rows
        .iter()
        .map(|row| {
            let colour = match (row.coloured, row.hue) {
                (true, Some(hue)) => format!("hue {hue}"),
                (true, None) => "plain".to_owned(),
                (false, _) => "-".to_owned(),
            };
            vec![row.name.clone(), row.notes.to_string(), colour]
        })
        .collect();
    table(&["TAG", "NOTES", "COLOUR"], &lines)
}

fn typed_tag(text: &str) -> Result<Tag> {
    let Some(tag) = Tag::new(text) else {
        fail!("a tag needs a name")
    };
    if !tag.is_well_formed() {
        return Err(notes::malformed_tag(&[text.to_owned()], tag.as_str()));
    }
    Ok(tag)
}

fn named_tag(text: &str) -> String {
    Tag::new(text).map(String::from).unwrap_or_default()
}

fn add(cx: &Context, name: &str, hue: Option<f64>, new_tag: bool) -> Result<AddedTag> {
    let board = cx.board()?;
    let tag = typed_tag(name)?;
    if let Some(hue) = hue
        && !(HUE_MIN..=HUE_MAX).contains(&hue)
    {
        fail!("a hue is a number from {HUE_MIN} to {HUE_MAX}, not {hue}")
    }
    refuse_look_alikes(std::slice::from_ref(&tag), &known_tags(&board)?, new_tag)?;
    let look = TagLook {
        name: tag.clone(),
        hue,
    };
    board.board.colour_tags(&[look], &[])?;
    Ok(AddedTag {
        name: tag.to_string(),
        hue,
    })
}

fn render_added(added: &AddedTag) -> String {
    match added.hue {
        Some(hue) => format!("{} colours its cards with hue {hue}", added.name),
        None => format!("{} gives its cards the plain look", added.name),
    }
}

fn remove(cx: &Context, name: &str, from_notes: bool) -> Result<RemovedTag> {
    let board = cx.board()?;
    let name = named_tag(name);
    let coloured = board
        .board
        .config()?
        .tag_colours()
        .iter()
        .any(|colour| colour.name == name);
    let carrying = carried(&board.board.notes()?)
        .get(&name)
        .copied()
        .unwrap_or_default();
    if !coloured && !from_notes {
        if carrying == 0 {
            fail!("the board has no tag \"{name}\"")
        }
        fail!(
            "\"{name}\" is not in the board's config; pass --from-notes to take it off the {} carrying it",
            count(carrying, "note", "notes")
        )
    }
    let tag = Tag::new(&name);
    let notes = match &tag {
        Some(tag) if from_notes && carrying > 0 => board.board.retag(tag, None)?,
        Some(tag) if coloured => {
            board.board.colour_tags(&[], std::slice::from_ref(tag))?;
            Vec::new()
        }
        _ => Vec::new(),
    };
    Ok(RemovedTag {
        name,
        config: coloured,
        notes: notes.iter().map(ToString::to_string).collect(),
    })
}

fn render_removed(removed: &RemovedTag) -> String {
    let mut parts = Vec::new();
    if removed.config {
        parts.push("removed from the config".to_owned());
    }
    if !removed.notes.is_empty() || !removed.config {
        parts.push(format!(
            "taken off {}",
            count(removed.notes.len(), "note", "notes")
        ));
    }
    format!("{}: {}", removed.name, parts.join(", "))
}

fn rename(cx: &Context, old: &str, new: &str, new_tag: bool) -> Result<RenamedTag> {
    let board = cx.board()?;
    let new = typed_tag(new)?;
    let old_name = named_tag(old);
    if old_name == new.as_str() {
        fail!("the old and the new name are the same")
    }
    let known = known_tags(&board)?;
    let Some(old) = known.iter().find(|tag| tag.as_str() == old_name).cloned() else {
        fail!("the board has no tag \"{old_name}\"")
    };
    let others: Vec<Tag> = known.into_iter().filter(|tag| *tag != old).collect();
    refuse_look_alikes(std::slice::from_ref(&new), &others, new_tag)?;
    let notes = board.board.retag(&old, Some(&new))?;
    Ok(RenamedTag {
        from: old.to_string(),
        to: new.to_string(),
        notes: notes.iter().map(ToString::to_string).collect(),
    })
}

fn render_renamed(renamed: &RenamedTag) -> String {
    format!(
        "{} is now {}; {} rewritten",
        renamed.from,
        renamed.to,
        count(renamed.notes.len(), "note", "notes")
    )
}
