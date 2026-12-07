use alloc::borrow::ToOwned;
use alloc::string::{String, ToString};
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};

use crate::id::NoteId;
use crate::note::{Note, NoteKind, Placement, clean_body, clean_title};
use crate::section_path::SectionPath;
use crate::tag::Tag;
use crate::text;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum CardKind {
    Board,
    Image,
    Rules,
}

impl CardKind {
    fn of(kind: &NoteKind) -> Option<CardKind> {
        match kind {
            NoteKind::Board => Some(CardKind::Board),
            NoteKind::Image => Some(CardKind::Image),
            NoteKind::Rules => Some(CardKind::Rules),
            NoteKind::Plain | NoteKind::Other(_) => None,
        }
    }

    fn kind(self) -> NoteKind {
        match self {
            CardKind::Board => NoteKind::Board,
            CardKind::Image => NoteKind::Image,
            CardKind::Rules => NoteKind::Rules,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct NoteContent {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub kind: Option<CardKind>,
    pub tags: Vec<String>,
    pub title: String,
    pub body: String,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub extra: Option<Vec<(String, String)>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub board: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub stack: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub order: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub created: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub section: Option<String>,
}

impl NoteContent {
    #[must_use]
    pub fn of(note: &Note) -> NoteContent {
        NoteContent {
            kind: CardKind::of(&note.kind),
            tags: note
                .tags
                .iter()
                .map(|tag| tag.as_str().to_owned())
                .collect(),
            title: note.title.clone(),
            body: note.body.clone(),
            source: note.source.clone(),
            extra: (!note.extra.is_empty()).then(|| note.extra.clone()),
            board: note.board.clone(),
            stack: note.placement.stack.clone(),
            order: note.placement.order,
            created: None,
            section: note.placement.section.as_ref().map(ToString::to_string),
        }
    }

    #[must_use]
    pub fn as_note(&self, id: NoteId) -> Note {
        Note {
            kind: self.kind.map_or(NoteKind::Plain, CardKind::kind),
            placement: Placement {
                section: self.section.as_deref().and_then(SectionPath::parse),
                stack: self.stack.clone(),
                order: self.order,
            },
            tags: Tag::list(&self.tags),
            source: text::trim(&self.source).to_owned(),
            board: self.board.clone(),
            extra: self.extra.clone().unwrap_or_default(),
            title: clean_title(&self.title),
            body: clean_body(&self.body),
            ..Note::new(id)
        }
    }
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct NoteCopy {
    pub of: String,
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub note: Option<NoteContent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub section: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub stack: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub order: Option<f64>,
}

impl NoteCopy {
    #[must_use]
    pub fn placement(&self) -> Placement {
        Placement {
            section: self.section.as_deref().and_then(SectionPath::parse),
            stack: self
                .stack
                .as_deref()
                .map(text::single_spaced)
                .filter(|stack| !stack.is_empty()),
            order: self.order.filter(|order| order.is_finite()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct CopiedNote {
    pub of: String,
    pub id: String,
    #[serde(flatten)]
    pub note: NoteContent,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note() -> Note {
        Note {
            kind: NoteKind::Image,
            tags: Tag::list(&["plan", "garden"]),
            title: "Plant list".to_owned(),
            body: "Tomatoes".to_owned(),
            placement: Placement {
                section: SectionPath::parse("Beds/North"),
                stack: Some("spring".to_owned()),
                order: Some(2.0),
            },
            extra: alloc::vec![("colour".to_owned(), "green".to_owned())],
            ..Note::new(NoteId::parse("n1abc").expect("an id"))
        }
    }

    #[test]
    fn content_reads_as_the_window_names_it() {
        let written = serde_json::to_value(NoteContent::of(&note())).expect("json");
        assert_eq!(
            written,
            serde_json::json!({
                "kind": "image",
                "tags": ["plan", "garden"],
                "title": "Plant list",
                "body": "Tomatoes",
                "source": "",
                "extra": [["colour", "green"]],
                "stack": "spring",
                "order": 2.0,
                "section": "Beds/North"
            })
        );
    }

    #[test]
    fn content_turns_back_into_the_same_note() {
        let note = note();
        assert_eq!(NoteContent::of(&note).as_note(note.id.clone()), note);
    }

    #[test]
    fn a_copied_note_carries_its_content_beside_its_ids() {
        let copied = CopiedNote {
            of: "n1abc".to_owned(),
            id: "n2abc".to_owned(),
            note: NoteContent {
                title: "Plant list".to_owned(),
                ..NoteContent::default()
            },
        };
        let written = serde_json::to_value(&copied).expect("json");
        assert_eq!(
            written,
            serde_json::json!({
                "of": "n1abc", "id": "n2abc", "tags": [], "title": "Plant list", "body": "", "source": ""
            })
        );
    }

    #[test]
    fn a_copy_request_reads_with_only_its_ids() {
        let copy: NoteCopy = serde_json::from_str(
            r#"{"of":"n1abc","id":"n9abc","section":"Beds","stack":"  a  b "}"#,
        )
        .expect("a copy request");
        let placement = copy.placement();
        assert_eq!(placement.section, SectionPath::parse("Beds"));
        assert_eq!(placement.stack.as_deref(), Some("a b"));
        assert_eq!(copy.note, None);
    }
}
