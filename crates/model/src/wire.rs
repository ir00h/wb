use alloc::string::String;
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};

use crate::board_edit::{BoardSettings, BoardState};
use crate::canvas::{Canvas, CardPosition, SavedView, SectionPosition};
use crate::id::{BoardId, NoteId, SectionId};
use crate::note::{Note, Placement};
use crate::section_edit::{MovedNote, SectionChange};
use crate::sections::{SectionNode, SectionRef, SectionTree};
use crate::tag::Tag;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct BoardInfo {
    pub id: BoardId,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct BoardSnapshot {
    pub board: BoardInfo,
    pub sections: Vec<SectionNode>,
    pub tags: Vec<TagHue>,
    pub notes: Vec<NoteCard>,
    pub strays: Vec<String>,
    pub canvas: Canvas,
    pub view: Option<SavedView>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct TagHue {
    pub tag: Tag,
    pub hue: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct NoteCard {
    pub id: NoteId,
    pub title: String,
    pub body: String,
    pub tags: Vec<Tag>,
    pub section: Option<SectionId>,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional = nullable))]
    pub stack: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional = nullable))]
    pub order: Option<f64>,
}

impl NoteCard {
    #[must_use]
    pub fn of(note: &Note, sections: &SectionTree) -> NoteCard {
        NoteCard {
            id: note.id.clone(),
            title: note.title.clone(),
            body: note.body.clone(),
            tags: note.tags.clone(),
            section: note
                .placement
                .section
                .as_ref()
                .and_then(|path| sections.of_note_line(path))
                .cloned(),
            stack: note.placement.stack.clone(),
            order: note.placement.order,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct NoteDraft {
    pub title: String,
    pub body: String,
    pub section: DraftSection,
    pub tags: Vec<String>,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub stack: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub order: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum DraftSection {
    #[default]
    Default,
    NoSection,
    Named {
        section: SectionRef,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum Op {
    AddSection {
        name: String,
        parent: Option<SectionRef>,
        note: String,
        hue: Option<f64>,
    },
    AddNote {
        draft: NoteDraft,
    },
    EditNote {
        note: NoteId,
        edit: NoteEdit,
    },
    SetKeys {
        note: NoteId,
        keys: KeysEdit,
    },
    MoveNote {
        note: NoteId,
        place: Change<Place>,
    },
    RemoveNote {
        note: NoteId,
    },
    RestoreNote {
        note: NoteId,
    },
    SetHead {
        note: NoteId,
        head: Change<String>,
    },
    PlaceCards {
        cards: Vec<CardPosition>,
        sections: Vec<SectionPosition>,
    },
    SaveView {
        view: SavedView,
    },
    ChangeSection {
        change: SectionChange,
    },
    SetBoard {
        settings: BoardSettings,
    },
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Place {
    pub section: Option<SectionRef>,
    pub stack: Option<String>,
    pub order: Option<f64>,
}

impl Place {
    #[must_use]
    pub fn of(placement: &Placement) -> Place {
        Place {
            section: placement
                .section
                .clone()
                .map(|path| SectionRef::Path { path }),
            stack: placement.stack.clone(),
            order: placement.order,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct KeysEdit {
    pub tags: Option<TagsChange>,
    pub source: Option<Change<String>>,
    pub extra: Option<ExtraChange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum TagsChange {
    Set(Change<Vec<Tag>>),
    Adjust { add: Vec<Tag>, remove: Vec<Tag> },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum ExtraChange {
    Set(Change<Vec<ExtraKey>>),
    Put { keys: Vec<ExtraKey> },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ExtraKey {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct NoteEdit {
    pub title: Option<Change<String>>,
    pub body: Option<BodyChange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Change<T> {
    pub base: Option<T>,
    pub to: T,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum BodyChange {
    Set(Change<String>),
    Append { text: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum Outcome {
    Applied {
        note: NoteCard,
    },
    Conflict {
        current: NoteCard,
    },
    SectionAdded {
        section: SectionNode,
    },
    Placed {
        canvas: Canvas,
    },
    PlaceConflict {
        current: Canvas,
    },
    SectionsChanged {
        sections: Vec<SectionNode>,
        removed: Vec<SectionId>,
        moved: Vec<MovedNote>,
    },
    SectionConflict {
        sections: Vec<SectionNode>,
    },
    BoardChanged {
        state: BoardState,
    },
    BoardConflict {
        state: BoardState,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum BoardEvent {
    NoteChanged { note: NoteCard },
    NoteRemoved { note: NoteId },
    SectionsChanged { sections: Vec<SectionNode> },
    TagsChanged { tags: Vec<TagHue> },
    StraysChanged { strays: Vec<String> },
    CanvasChanged { canvas: Canvas },
}

#[must_use]
pub fn diff(before: &BoardSnapshot, after: &BoardSnapshot) -> Vec<BoardEvent> {
    let mut events = Vec::new();
    if before.sections != after.sections {
        events.push(BoardEvent::SectionsChanged {
            sections: after.sections.clone(),
        });
    }
    if before.tags != after.tags {
        events.push(BoardEvent::TagsChanged {
            tags: after.tags.clone(),
        });
    }
    if before.strays != after.strays {
        events.push(BoardEvent::StraysChanged {
            strays: after.strays.clone(),
        });
    }
    if before.canvas != after.canvas {
        events.push(BoardEvent::CanvasChanged {
            canvas: after.canvas.clone(),
        });
    }
    for note in &after.notes {
        if !before.notes.contains(note) {
            events.push(BoardEvent::NoteChanged { note: note.clone() });
        }
    }
    for note in &before.notes {
        if !after.notes.iter().any(|kept| kept.id == note.id) {
            events.push(BoardEvent::NoteRemoved {
                note: note.id.clone(),
            });
        }
    }
    events
}
