use alloc::string::String;

use serde::{Deserialize, Serialize};

use crate::edit::NoteState;
use crate::id::{BoardId, NoteId};
use crate::sections::SectionRef;
use crate::wire::{BoardInfo, Change, NoteCard, Op, Place};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum WorkspaceOp {
    AddBoard {
        name: String,
        parent: Option<BoardId>,
        card_section: Option<SectionRef>,
    },
    CopyBoard {
        board: BoardId,
    },
    RemoveBoard {
        board: BoardId,
        card: Option<NoteId>,
    },
    RestoreBoard {
        board: BoardId,
        trashed: String,
        card: Option<NoteId>,
    },
    MoveNote {
        note: NoteId,
        from: BoardId,
        to: BoardId,
        place: Change<Place>,
    },
    CopyNote {
        note: NoteId,
        from: BoardId,
        to: BoardId,
        place: Place,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum WorkspaceOutcome {
    BoardAdded {
        board: BoardInfo,
        card: Option<NoteCard>,
    },
    BoardCopied {
        board: BoardInfo,
    },
    BoardRemoved {
        board: BoardId,
        trashed: String,
    },
    BoardRestored {
        board: BoardInfo,
    },
    NoteMoved {
        note: NoteCard,
        board: BoardId,
        attachments: bool,
    },
    NoteCopied {
        note: NoteCard,
        of: NoteId,
        board: BoardId,
        attachments: bool,
    },
    Conflict {
        current: NoteCard,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub enum Undo {
    Board { board: BoardId, op: Op },
    Workspace(WorkspaceOp),
}

#[must_use]
pub fn workspace_inverse(
    op: &WorkspaceOp,
    outcome: &WorkspaceOutcome,
    before: Option<&NoteState>,
    after: Option<&NoteState>,
) -> Option<Undo> {
    match (op, outcome) {
        (WorkspaceOp::AddBoard { .. }, WorkspaceOutcome::BoardAdded { board, card }) => {
            Some(Undo::Workspace(WorkspaceOp::RemoveBoard {
                board: board.id.clone(),
                card: card.as_ref().map(|card| card.id.clone()),
            }))
        }
        (WorkspaceOp::CopyBoard { .. }, WorkspaceOutcome::BoardCopied { board }) => {
            Some(Undo::Workspace(WorkspaceOp::RemoveBoard {
                board: board.id.clone(),
                card: None,
            }))
        }
        (
            WorkspaceOp::RemoveBoard { card, .. },
            WorkspaceOutcome::BoardRemoved { board, trashed },
        ) => Some(Undo::Workspace(WorkspaceOp::RestoreBoard {
            board: board.clone(),
            trashed: trashed.clone(),
            card: card.clone(),
        })),
        (WorkspaceOp::RestoreBoard { card, .. }, WorkspaceOutcome::BoardRestored { board }) => {
            Some(Undo::Workspace(WorkspaceOp::RemoveBoard {
                board: board.id.clone(),
                card: card.clone(),
            }))
        }
        (WorkspaceOp::MoveNote { note, from, to, .. }, WorkspaceOutcome::NoteMoved { .. }) => {
            Some(Undo::Workspace(WorkspaceOp::MoveNote {
                note: note.clone(),
                from: to.clone(),
                to: from.clone(),
                place: Change {
                    base: Some(Place::of(&after?.note.placement)),
                    to: Place::of(&before?.note.placement),
                },
            }))
        }
        (WorkspaceOp::CopyNote { .. }, WorkspaceOutcome::NoteCopied { note, board, .. }) => {
            Some(Undo::Board {
                board: board.clone(),
                op: Op::RemoveNote {
                    note: note.id.clone(),
                },
            })
        }
        _ => None,
    }
}
