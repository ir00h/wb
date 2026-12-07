use std::collections::BTreeSet;

use wb_core::NoteFile;
use wb_model::{Note, Tag, first_look_alike, text};

use crate::context::BoardRef;
use crate::error::{Failure, Result};

const LABEL_LENGTH: usize = 60;
const BRANCH_NAMESPACE: &str = "branch";

pub fn is_rules(file: &NoteFile) -> bool {
    file.note.is_rules()
}

pub fn label(note: &Note) -> String {
    if !note.title.is_empty() {
        return note.title.clone();
    }
    let first = text::trim(
        note.body
            .lines()
            .find(|line| !text::trim(line).is_empty())
            .unwrap_or_default(),
    );
    if first.chars().count() <= LABEL_LENGTH {
        return first.to_owned();
    }
    let cut: String = first.chars().take(LABEL_LENGTH - 1).collect();
    format!("{}…", cut.trim_end())
}

pub fn branch_tag(branch: &str) -> Option<String> {
    Tag::new(branch).map(|tag| format!("{BRANCH_NAMESPACE}/{tag}"))
}

pub fn branch_of(tag: &str) -> Option<&str> {
    tag.strip_prefix(BRANCH_NAMESPACE)?
        .strip_prefix('/')
        .filter(|branch| !branch.is_empty())
}

pub fn tag_names(note: &Note) -> Vec<String> {
    note.shown_tags().iter().map(ToString::to_string).collect()
}

pub fn section_of(note: &Note) -> Option<String> {
    note.placement.section.as_ref().map(ToString::to_string)
}

pub fn malformed_tag(given: &[String], tag: &str) -> Failure {
    let written = given
        .iter()
        .find(|text| Tag::new(text).is_some_and(|normal| normal.as_str() == tag))
        .map_or(tag, String::as_str);
    Failure(format!(
        "\"{written}\" is not a well-formed tag: use lowercase words joined by -, with / for a namespace, like plan or ticket/abc-12"
    ))
}

pub fn known_tags(board: &BoardRef) -> Result<Vec<Tag>> {
    let carried: BTreeSet<Tag> = board
        .board
        .notes()?
        .into_iter()
        .flat_map(|file| file.note.shown_tags())
        .collect();
    let mut known: Vec<Tag> = carried.into_iter().collect();
    for colour in board.board.config()?.tag_colours() {
        if let Some(tag) = Tag::new(&colour.name)
            && !known.contains(&tag)
        {
            known.push(tag);
        }
    }
    Ok(known)
}

pub fn refuse_look_alikes(tags: &[Tag], known: &[Tag], allowed: bool) -> Result<()> {
    if allowed {
        return Ok(());
    }
    match first_look_alike(tags, known) {
        Some(close) => Err(Failure(format!(
            "the tag \"{}\" is close to the existing tag \"{}\"; use \"{}\", or pass --new-tag if \"{}\" is meant to be a different tag",
            close.tag, close.known, close.known, close.tag
        ))),
        None => Ok(()),
    }
}
