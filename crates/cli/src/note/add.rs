use serde::Serialize;
use std::process::{Command, Stdio};

use wb_model::{
    BoardConfig, DraftSection, Error, Invalid, NoteDraft, Op, Outcome, SectionRef, Tag, text,
};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result, fail};
use crate::links::check_links;
use crate::notes::{known_tags, malformed_tag, refuse_look_alikes, section_of, tag_names};
use crate::section;

const NO_SECTION: &str = "none";
const HEADING: &str = "# ";
const BRANCH_AUTO_TAG: &str = "branch";

pub struct NewNote {
    pub title: Option<String>,
    pub section: Option<String>,
    pub create: bool,
    pub new_tag: bool,
    pub stack: Option<String>,
    pub order: Option<f64>,
    pub tags: Vec<String>,
    pub source: String,
    pub body: Option<String>,
    pub allow_broken_links: bool,
}

#[derive(Debug, Serialize)]
pub struct Added {
    pub id: String,
    pub path: String,
    pub board: String,
    pub section: Option<String>,
    pub stack: Option<String>,
    pub order: Option<f64>,
    pub tags: Vec<String>,
}

fn title_from_body(body: &str) -> Option<(String, String)> {
    let body = body.trim_start_matches(['\n', '\r']);
    let (first, rest) = body.split_once('\n').unwrap_or((body, ""));
    let title = first.strip_prefix(HEADING)?.trim();
    (!title.is_empty()).then(|| (title.to_owned(), rest.to_owned()))
}

fn draft_section(board: &BoardRef, named: Option<&str>, create: bool) -> Result<DraftSection> {
    match named.map(str::trim) {
        None => Ok(DraftSection::Default),
        Some(text) if text.eq_ignore_ascii_case(NO_SECTION) => Ok(DraftSection::NoSection),
        Some(text) => Ok(DraftSection::Named {
            section: SectionRef::Id {
                id: section::existing_or_made(board, text, create)?,
            },
        }),
    }
}

pub(super) fn stack_name(name: Option<&str>) -> Result<Option<String>> {
    let Some(name) = name else { return Ok(None) };
    let name = text::single_spaced(name);
    if name.is_empty() {
        fail!("a stack needs a name")
    }
    Ok(Some(name))
}

fn current_branch() -> Option<String> {
    let output = Command::new("git")
        .args(["symbolic-ref", "--quiet", "--short", "HEAD"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    let branch = String::from_utf8(output.stdout).ok()?;
    let branch = text::trim(&branch);
    (output.status.success() && !branch.is_empty()).then(|| branch.to_owned())
}

fn auto_tags(config: &BoardConfig) -> Vec<Tag> {
    config
        .auto_tags
        .iter()
        .flatten()
        .filter_map(|auto| match Tag::new(auto) {
            Some(tag) if tag.as_str() == BRANCH_AUTO_TAG => {
                current_branch().and_then(|branch| Tag::of_branch(&branch))
            }
            tag => tag,
        })
        .collect()
}

pub fn add(cx: &Context, request: NewNote) -> Result<Added> {
    let board = cx.board()?;
    let mut body = request.body.unwrap_or_default();
    let title = match request.title {
        Some(title) => title,
        None => match title_from_body(&body) {
            Some((title, rest)) => {
                body = rest;
                title
            }
            None => String::new(),
        },
    };
    let mut tags = request.tags;
    let typed = Tag::list(&tags);
    if let Some(tag) = typed.iter().find(|tag| !tag.is_well_formed()) {
        return Err(malformed_tag(&tags, tag.as_str()));
    }
    refuse_look_alikes(&typed, &known_tags(&board)?, request.new_tag)?;
    for auto in auto_tags(&board.board.config()?) {
        if !Tag::list(&tags).contains(&auto) {
            tags.push(auto.to_string());
        }
    }
    check_links(cx, &board, &body, None, request.allow_broken_links)?;
    let section = draft_section(&board, request.section.as_deref(), request.create)?;
    let stack = stack_name(request.stack.as_deref())?;
    let draft = NoteDraft {
        title,
        body,
        section,
        tags: tags.clone(),
        source: request.source,
        stack: stack.clone(),
        order: request.order,
    };
    let Outcome::Applied { note } =
        board
            .board
            .apply(Op::AddNote { draft })
            .map_err(|error| match error {
                Error::Invalid {
                    problem: Invalid::MalformedTag { tag },
                } => malformed_tag(&tags, &tag),
                other => Failure::from(other),
            })?
    else {
        fail!("the note was written but cannot be read back")
    };
    let file = board.board.note_file(&note.id)?;
    Ok(Added {
        id: file.note.id.to_string(),
        path: file.path.display().to_string(),
        board: board.id.to_string(),
        section: section_of(&file.note),
        stack: file.note.placement.stack.clone(),
        order: file.note.placement.order,
        tags: tag_names(&file.note),
    })
}

pub fn render(added: &Added) -> String {
    format!("{}\n{}", added.id, added.path)
}
