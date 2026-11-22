use std::collections::BTreeMap;

use serde::Serialize;
use wb_model::{
    Change, Error, ExtraChange, ExtraKey, Invalid, KNOWN_KEYS, KeysEdit, Op, Outcome, Tag,
    TagsChange,
};

use crate::context::Context;
use crate::error::{Failure, Result, fail};
use crate::notes::{malformed_tag, tag_names};
use crate::output::list_or_dash;

use super::{live, not_found, note_ref};

const PLACEMENT_KEYS: [&str; 3] = ["section", "stack", "order"];
const KEY_PUNCTUATION: &str = "_-.";

pub struct NoteChange {
    pub add_tags: Vec<String>,
    pub rm_tags: Vec<String>,
    pub source: Option<String>,
    pub keys: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct SetResult {
    pub id: String,
    pub path: String,
    pub tags: Vec<String>,
    pub source: String,
    pub extra: BTreeMap<String, String>,
}

fn parse_key(text: &str) -> Result<ExtraKey> {
    let Some((key, value)) = text.split_once('=') else {
        fail!("--key takes name=value, like supersedes=n1, not \"{text}\"")
    };
    let key = key.trim();
    let plain = key
        .chars()
        .next()
        .is_some_and(|first| first.is_ascii_alphanumeric() || first == '_')
        && key.chars().all(|character| {
            character.is_ascii_alphanumeric() || KEY_PUNCTUATION.contains(character)
        });
    if !plain {
        fail!("\"{key}\" is not a usable front matter key: use letters, digits, -, _ and .")
    }
    let lower = key.to_ascii_lowercase();
    if PLACEMENT_KEYS.contains(&lower.as_str()) {
        fail!(
            "\"{key}\" says where the note sits and is changed only by moving it: use `wb note mv` instead of --key"
        )
    }
    if KNOWN_KEYS.contains(&lower.as_str()) {
        fail!(
            "\"{key}\" belongs to the app and cannot be set with --key; use --add-tag, --rm-tag or --source instead"
        )
    }
    if value.contains('\n') {
        fail!("a --key value has to fit on one line")
    }
    Ok(ExtraKey {
        key: key.to_owned(),
        value: value.trim().to_owned(),
    })
}

pub fn set(cx: &Context, text: &str, change: NoteChange) -> Result<SetResult> {
    let (board, id) = note_ref(cx, text)?;
    if change.add_tags.is_empty()
        && change.rm_tags.is_empty()
        && change.source.is_none()
        && change.keys.is_empty()
    {
        fail!("nothing to change: pass --add-tag, --rm-tag, --source or --key")
    }
    let keys = change
        .keys
        .iter()
        .map(|key| parse_key(key))
        .collect::<Result<Vec<_>>>()?;
    let add = Tag::list(&change.add_tags);
    if let Some(tag) = add.iter().find(|tag| !tag.is_well_formed()) {
        return Err(malformed_tag(&change.add_tags, tag.as_str()));
    }
    let file = live(&board, &id)?;
    let edit = KeysEdit {
        tags: (!add.is_empty() || !change.rm_tags.is_empty()).then(|| TagsChange::Adjust {
            add,
            remove: Tag::list(&change.rm_tags),
        }),
        source: change.source.map(|to| Change { base: None, to }),
        extra: (!keys.is_empty()).then_some(ExtraChange::Put { keys }),
    };
    let outcome = board
        .board
        .apply(Op::SetKeys {
            note: file.note.id.clone(),
            keys: edit,
        })
        .map_err(|error| match error {
            Error::NoteNotFound { .. } => not_found(&board, &id),
            Error::Invalid {
                problem: Invalid::NoSuchTag { tag, tags },
            } => {
                let tags: Vec<String> = tags.iter().map(ToString::to_string).collect();
                Failure(format!(
                    "{id} has no tag \"{tag}\"; its tags are: {}",
                    list_or_dash(&tags)
                ))
            }
            other => Failure::from(other),
        })?;
    let Outcome::Applied { .. } = outcome else {
        fail!("the note {id} changed while it was being changed; nothing was written")
    };
    let file = live(&board, &id)?;
    Ok(SetResult {
        path: file.path.display().to_string(),
        tags: tag_names(&file.note),
        source: file.note.source.clone(),
        extra: file.note.extra.iter().cloned().collect(),
        id,
    })
}

pub fn render(set: &SetResult) -> String {
    let mut out = vec![format!(
        "Changed {}: tags {}",
        set.id,
        list_or_dash(&set.tags)
    )];
    if !set.source.is_empty() {
        out.push(format!("source: {}", set.source));
    }
    out.extend(
        set.extra
            .iter()
            .map(|(key, value)| format!("{key}: {value}")),
    );
    out.join("\n")
}
