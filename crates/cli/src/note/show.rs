use std::collections::BTreeMap;

use serde::Serialize;
use wb_core::LinksFrom;
use wb_model::NoteKind;

use crate::context::Context;
use crate::error::Result;
use crate::links::{BacklinkInfo, LinkInfo, MISSING, backlinks_of, link_infos};
use crate::notes::{section_of, tag_names};
use crate::output::{list_or_dash, or_dash};

use super::history::no_version;
use super::{live, note_ref};

const FIELD_WIDTH: usize = 9;

#[derive(Debug, Serialize)]
pub struct Shown {
    pub version: Option<String>,
    pub head: Option<String>,
    pub created: Option<f64>,
    pub stack: Option<String>,
    pub order: Option<f64>,
    pub id: String,
    pub board: String,
    pub path: String,
    pub title: String,
    pub body: String,
    pub section: Option<String>,
    pub tags: Vec<String>,
    pub source: String,
    pub kind: Option<&'static str>,
    pub opens: Option<String>,
    pub extra: BTreeMap<String, String>,
    pub links: Vec<LinkInfo>,
    pub backlinks: Vec<BacklinkInfo>,
    pub attachments: Vec<Attachment>,
}

#[derive(Debug, Serialize)]
pub struct Attachment {
    pub name: String,
    pub link: String,
    pub path: String,
    pub folder: bool,
}

fn kind_name(kind: &NoteKind) -> Option<&'static str> {
    match kind {
        NoteKind::Board => Some("board"),
        NoteKind::Image => Some("image"),
        NoteKind::Rules => Some("rules"),
        NoteKind::Plain | NoteKind::Other(_) => None,
    }
}

pub fn show(cx: &Context, text: &str, version: Option<&str>) -> Result<Shown> {
    let (board, id) = note_ref(cx, text)?;
    let file = live(&board, &id)?;
    let history = board.board.history(&file.note.id)?;
    let (note, version) = match version {
        Some(key) => {
            let Some(found) = history.find(key) else {
                return Err(no_version(&id, key));
            };
            (
                board.board.version_of(&file, found)?,
                Some(history.label(&found.id)),
            )
        }
        None => (file.note.clone(), history.head_label()),
    };
    let links = link_infos(cx, &board.id, &note.body)?;
    let backlinks = backlinks_of(cx, &board.id, &file.note.id, LinksFrom::SameBoard)?;
    Ok(Shown {
        version,
        head: history.head_label(),
        created: board.board.created(&file)?,
        stack: note.placement.stack.clone(),
        order: note.placement.order,
        id: note.id.to_string(),
        board: board.id.to_string(),
        path: file.path.display().to_string(),
        section: section_of(&note),
        tags: tag_names(&note),
        kind: kind_name(&note.kind),
        title: note.title,
        body: note.body,
        source: note.source,
        opens: note.board,
        extra: note.extra.into_iter().collect(),
        links,
        backlinks,
        attachments: board
            .board
            .attachments(&file.note.id)
            .into_iter()
            .map(|attachment| Attachment {
                name: attachment.name,
                link: attachment.link,
                path: attachment.path.display().to_string(),
                folder: attachment.folder,
            })
            .collect(),
    })
}

pub fn render(note: &Shown) -> String {
    let title = if note.title.is_empty() {
        "(no title)"
    } else {
        &note.title
    };
    let mut out = vec![format!("{}  {title}", note.id)];
    let mut field = |key: &str, value: &str| out.push(format!("{key:<FIELD_WIDTH$} {value}"));
    field("board:", &note.board);
    field("file:", &note.path);
    field("section:", &or_dash(note.section.as_deref()));
    if let Some(stack) = &note.stack {
        field("stack:", stack);
    }
    if let Some(version) = note
        .version
        .as_ref()
        .filter(|version| note.head.as_ref() != Some(*version))
    {
        field(
            "version:",
            &format!(
                "{version}, not the head ({})",
                or_dash(note.head.as_deref())
            ),
        );
    }
    field("tags:", &list_or_dash(&note.tags));
    if !note.source.is_empty() {
        field("source:", &note.source);
    }
    if let Some(kind) = note.kind {
        field("kind:", kind);
    }
    if let Some(opens) = &note.opens {
        field("opens:", opens);
    }
    for (key, value) in &note.extra {
        out.push(format!("{key}: {value}"));
    }
    if !note.body.is_empty() {
        out.push(String::new());
        out.push(note.body.clone());
    }
    if !note.links.is_empty() {
        out.push(String::new());
        out.push("Links:".to_owned());
        out.extend(note.links.iter().map(|link| {
            format!(
                "  {}  {}",
                link.target,
                link.title.as_deref().unwrap_or(MISSING)
            )
        }));
    }
    if !note.attachments.is_empty() {
        out.push(String::new());
        out.push("Attachments:".to_owned());
        out.extend(note.attachments.iter().map(|attachment| {
            let mark = if attachment.folder { "/" } else { "" };
            format!("  {}{mark}  {}", attachment.name, attachment.path)
        }));
    }
    out.push(String::new());
    if note.backlinks.is_empty() {
        out.push("Backlinks: none".to_owned());
    } else {
        out.push("Backlinks:".to_owned());
        out.extend(
            note.backlinks
                .iter()
                .map(|backlink| format!("  {}  {}", backlink.id, backlink.title)),
        );
    }
    out.join("\n")
}
