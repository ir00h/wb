use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;
use core::fmt;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::text;

const BRANCH_NAMESPACE: &str = "branch";
const PART_SEPARATOR: char = '/';
const PART_PUNCTUATION: &str = "-_.";

#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("a tag needs at least one character besides spaces and `#`")]
pub struct EmptyTag;

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
#[cfg_attr(
    feature = "ts",
    derive(ts_rs::TS),
    ts(type = "string & { readonly __brand: \"Tag\" }")
)]
pub struct Tag(String);

impl Tag {
    #[must_use]
    pub fn new(text: &str) -> Option<Tag> {
        let name = text::words(text::trim(text).trim_start_matches('#'))
            .collect::<Vec<_>>()
            .join("-")
            .to_lowercase();
        (!name.is_empty()).then_some(Tag(name))
    }

    #[must_use]
    pub fn list<S: AsRef<str>>(items: &[S]) -> Vec<Tag> {
        let mut tags = Vec::new();
        for tag in items.iter().filter_map(|item| Tag::new(item.as_ref())) {
            if !tags.contains(&tag) {
                tags.push(tag);
            }
        }
        tags
    }

    #[must_use]
    pub fn is_well_formed(&self) -> bool {
        self.0.split(PART_SEPARATOR).all(|part| {
            !part.is_empty()
                && part.chars().all(|character| {
                    (character.is_alphanumeric() && !character.is_uppercase())
                        || PART_PUNCTUATION.contains(character)
                })
        })
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    #[must_use]
    pub fn of_branch(branch: &str) -> Option<Tag> {
        let name = Tag::new(branch)?;
        Some(Tag(format!("{BRANCH_NAMESPACE}{PART_SEPARATOR}{name}")))
    }

    fn names_a_branch(&self) -> bool {
        self.0
            .strip_prefix(BRANCH_NAMESPACE)
            .is_some_and(|rest| rest.starts_with(PART_SEPARATOR))
    }

    fn namespace_and_name(&self) -> (Option<&str>, &str) {
        match self.0.rsplit_once(PART_SEPARATOR) {
            Some((namespace, name)) => (Some(namespace), name),
            None => (None, &self.0),
        }
    }

    #[must_use]
    pub fn resembles<'a>(&self, known: &'a [Tag]) -> Option<&'a Tag> {
        if known.contains(self) || self.names_a_branch() {
            return None;
        }
        let (namespace, name) = self.namespace_and_name();
        known.iter().find(|other| {
            let (other_namespace, other_name) = other.namespace_and_name();
            other_namespace == namespace && look_alike(name, other_name)
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LookAlike {
    pub tag: Tag,
    pub known: Tag,
}

#[must_use]
pub fn first_look_alike(tags: &[Tag], known: &[Tag]) -> Option<LookAlike> {
    let mut existing = known.to_vec();
    for tag in tags {
        if let Some(close) = tag.resembles(&existing) {
            return Some(LookAlike {
                tag: tag.clone(),
                known: close.clone(),
            });
        }
        existing.push(tag.clone());
    }
    None
}

const WORD_JOINERS: [char; 2] = ['-', '_'];
const SHORTEST_WORD_ONE_TYPO_AWAY: usize = 4;

fn look_alike(one: &str, other: &str) -> bool {
    let (one, other) = (squashed(one), squashed(other));
    if one == other || is_plural_of(&one, &other) || is_plural_of(&other, &one) {
        return true;
    }
    let plain_word = |word: &str| {
        word.chars().count() >= SHORTEST_WORD_ONE_TYPO_AWAY
            && !word.chars().any(|character| character.is_ascii_digit())
    };
    plain_word(&one) && plain_word(&other) && edit_distance(&one, &other) == 1
}

fn squashed(name: &str) -> String {
    name.chars()
        .filter(|character| !WORD_JOINERS.contains(character))
        .collect()
}

fn is_plural_of(plural: &str, single: &str) -> bool {
    !single.is_empty()
        && (plural == format!("{single}s")
            || plural == format!("{single}es")
            || single
                .strip_suffix('y')
                .is_some_and(|stem| plural == format!("{stem}ies")))
}

fn edit_distance(one: &str, other: &str) -> usize {
    let (one, other): (Vec<char>, Vec<char>) = (one.chars().collect(), other.chars().collect());
    let mut row: Vec<usize> = (0..=other.len()).collect();
    for (at, mine) in one.iter().enumerate() {
        let mut diagonal = row[0];
        row[0] = at + 1;
        for (column, theirs) in other.iter().enumerate() {
            let above = row[column + 1];
            row[column + 1] = (above + 1)
                .min(row[column] + 1)
                .min(diagonal + usize::from(mine != theirs));
            diagonal = above;
        }
    }
    row[other.len()]
}

impl TryFrom<String> for Tag {
    type Error = EmptyTag;

    fn try_from(text: String) -> Result<Tag, EmptyTag> {
        Tag::new(&text).ok_or(EmptyTag)
    }
}

impl From<Tag> for String {
    fn from(tag: Tag) -> String {
        tag.0
    }
}

impl AsRef<str> for Tag {
    fn as_ref(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for Tag {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}
