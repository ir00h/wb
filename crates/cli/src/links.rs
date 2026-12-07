use serde::Serialize;
use wb_core::{LinkTarget, LinkingNote, LinksFrom};
use wb_model::{BoardId, NoteId, line_holding};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result, fail};
use crate::note::{FilterArgs, filtered, live, note_ref};
use crate::notes::{label, section_of, tag_names};
use crate::output::{list_or_dash, or_dash, shorten, table};

pub const MISSING: &str = "(missing)";
const TITLE_WIDTH: usize = 40;
const LINE_WIDTH: usize = 70;

#[derive(Debug, Serialize)]
pub struct LinkInfo {
    pub target: String,
    pub board: String,
    pub id: String,
    pub label: Option<String>,
    pub exists: bool,
    pub title: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct BacklinkInfo {
    pub board: String,
    pub id: String,
    pub title: String,
    pub section: Option<String>,
    pub path: String,
    pub label: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Hit {
    pub id: String,
    pub title: String,
    pub section: Option<String>,
    pub tags: Vec<String>,
    pub line: String,
    pub path: String,
}

pub fn link_infos(cx: &Context, board: &BoardId, body: &str) -> Result<Vec<LinkInfo>> {
    Ok(cx
        .workspace()?
        .link_targets(board, body)
        .into_iter()
        .map(|LinkTarget { link, board, title }| LinkInfo {
            target: link.target(),
            board,
            id: link.id,
            label: link.label,
            exists: title.is_some(),
            title,
        })
        .collect())
}

pub fn backlinks_of(
    cx: &Context,
    board: &BoardId,
    id: &NoteId,
    from: LinksFrom,
) -> Result<Vec<BacklinkInfo>> {
    Ok(cx
        .workspace()?
        .linking_notes(board, id, from)?
        .into_iter()
        .map(|LinkingNote { backlink, path }| BacklinkInfo {
            board: backlink.board,
            id: backlink.id,
            title: backlink.title,
            section: backlink.section,
            path: path.display().to_string(),
            label: backlink.label,
        })
        .collect())
}

pub fn check_links(
    cx: &Context,
    board: &BoardRef,
    body: &str,
    own_id: Option<&str>,
    allow: bool,
) -> Result<()> {
    if allow {
        return Ok(());
    }
    let broken: Vec<String> = cx
        .workspace()?
        .link_targets(&board.id, body)
        .into_iter()
        .filter(|found| found.title.is_none())
        .filter(|found| {
            let link = &found.link;
            !(link.is_well_formed()
                && Some(link.id.as_str()) == own_id
                && link.board_or(board.id.as_str()) == board.id.as_str())
        })
        .map(|found| found.link.written())
        .collect();
    if broken.is_empty() {
        return Ok(());
    }
    fail!(
        "{} no note: {}; link to an existing id, write [[board#id]] for a note on another board, or pass --allow-broken-links",
        if broken.len() == 1 {
            "this link reaches"
        } else {
            "these links reach"
        },
        broken.join(", ")
    )
}

pub fn links(cx: &Context, text: &str) -> Result<Vec<LinkInfo>> {
    let (board, id) = note_ref(cx, text)?;
    let file = live(&board, &id)?;
    link_infos(cx, &board.id, &file.note.body)
}

pub fn render_links(links: &[LinkInfo]) -> String {
    if links.is_empty() {
        return "No links.".to_owned();
    }
    let rows: Vec<Vec<String>> = links
        .iter()
        .map(|link| {
            vec![
                link.target.clone(),
                link.title.clone().unwrap_or_else(|| MISSING.to_owned()),
                link.label.clone().unwrap_or_default(),
            ]
        })
        .collect();
    table(&["TARGET", "TITLE", "LABEL"], &rows)
}

pub fn backlinks(cx: &Context, text: &str, all_boards: bool) -> Result<Vec<BacklinkInfo>> {
    let (board, id) = note_ref(cx, text)?;
    let file = live(&board, &id)?;
    let from = if all_boards {
        LinksFrom::AllBoards
    } else {
        LinksFrom::SameBoard
    };
    backlinks_of(cx, &board.id, &file.note.id, from)
}

pub fn render_backlinks(links: &[BacklinkInfo]) -> String {
    let Some(first) = links.first() else {
        return "No backlinks.".to_owned();
    };
    let several_boards = links.iter().any(|link| link.board != first.board);
    let rows: Vec<Vec<String>> = links
        .iter()
        .map(|link| {
            vec![
                if several_boards {
                    format!("{}#{}", link.board, link.id)
                } else {
                    link.id.clone()
                },
                link.title.clone(),
                or_dash(link.section.as_deref()),
            ]
        })
        .collect();
    table(&["ID", "TITLE", "SECTION"], &rows)
}

pub fn search(cx: &Context, text: &str, filter: &FilterArgs) -> Result<Vec<Hit>> {
    if text.trim().is_empty() {
        return Err(Failure(
            "search needs some text; `wb note list` lists every note".to_owned(),
        ));
    }
    Ok(filtered(cx, &cx.board()?, filter)?
        .into_iter()
        .filter_map(|file| {
            let line = line_holding(&file.note, text)?;
            Some(Hit {
                id: file.note.id.to_string(),
                title: label(&file.note),
                section: section_of(&file.note),
                tags: tag_names(&file.note),
                line,
                path: file.path.display().to_string(),
            })
        })
        .collect())
}

pub fn render_search(hits: &[Hit]) -> String {
    if hits.is_empty() {
        return "Nothing found.".to_owned();
    }
    let rows: Vec<Vec<String>> = hits
        .iter()
        .map(|hit| {
            vec![
                hit.id.clone(),
                shorten(&hit.title, TITLE_WIDTH),
                or_dash(hit.section.as_deref()),
                list_or_dash(&hit.tags),
                shorten(&hit.line, LINE_WIDTH),
            ]
        })
        .collect();
    table(&["ID", "TITLE", "SECTION", "TAGS", "MATCH"], &rows)
}
