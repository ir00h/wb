use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use wb_model::{
    BoardId, BoardInfo, DraftSection, Error, Invalid, NoteId, Op, Outcome, SectionRef, SectionTree,
    WorkspaceOp, WorkspaceOutcome, board_name,
};

use crate::failure::io_failure;
use crate::folder::TRASH_FOLDER;
use crate::replace::{Renamed, move_without_replacing};
use crate::workspace::Workspace;

const TRASHED_SEPARATOR: &str = "--";

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn parent_of(id: &BoardId) -> Option<BoardId> {
    id.as_str()
        .rsplit_once('/')
        .and_then(|(parent, _)| BoardId::parse(parent).ok())
}

fn folder_name(id: &BoardId) -> &str {
    id.as_str().rsplit('/').next().unwrap_or(id.as_str())
}

impl Workspace {
    pub fn apply(&self, op: WorkspaceOp) -> Result<WorkspaceOutcome, Error> {
        match op {
            WorkspaceOp::AddBoard {
                name,
                parent,
                card_section,
            } => self.add_board_with_card(&name, parent.as_ref(), card_section.as_ref()),
            WorkspaceOp::CopyBoard { board } => self
                .copy_board(&board)
                .map(|board| WorkspaceOutcome::BoardCopied { board }),
            WorkspaceOp::RemoveBoard { board, card } => self.remove_board(&board, card.as_ref()),
            WorkspaceOp::RestoreBoard {
                board,
                trashed,
                card,
            } => self.restore_board(&board, &trashed, card.as_ref()),
            WorkspaceOp::MoveNote {
                note,
                from,
                to,
                place,
            } => self.move_note_between(&note, &from, &to, &place),
            WorkspaceOp::CopyNote {
                note,
                from,
                to,
                place,
            } => self.copy_note_to(&note, &from, &to, &place),
        }
    }

    fn add_board_with_card(
        &self,
        name: &str,
        parent: Option<&BoardId>,
        card_section: Option<&SectionRef>,
    ) -> Result<WorkspaceOutcome, Error> {
        let Some(parent) = parent else {
            return Ok(WorkspaceOutcome::BoardAdded {
                board: self.add_board(name, None)?,
                card: None,
            });
        };
        if board_name(name).is_empty() {
            return Err(Error::Invalid {
                problem: Invalid::EmptyBoardName,
            });
        }
        let holder = self.board(parent)?;
        let section = match card_section {
            Some(reference) => DraftSection::Named {
                section: SectionRef::Id {
                    id: SectionTree::from_config(&holder.config()?)
                        .current_ref(reference)
                        .cloned()
                        .ok_or_else(|| Error::SectionNotFound {
                            section: reference.clone(),
                        })?,
                },
            },
            None => DraftSection::Default,
        };
        let board = self.add_board(name, Some(parent))?;
        let card = match holder.add_card(&board.name, folder_name(&board.id), section)? {
            Outcome::Applied { note } => Some(note),
            _ => None,
        };
        Ok(WorkspaceOutcome::BoardAdded { board, card })
    }

    fn remove_board(&self, id: &BoardId, card: Option<&NoteId>) -> Result<WorkspaceOutcome, Error> {
        let board = self.board(id)?;
        self.finish_moves_touching(id)?.leaves_none()?;
        let trash = self.root().join(TRASH_FOLDER);
        fs::create_dir_all(&trash).map_err(io_failure(&trash))?;
        let held = self.structure().exclusive()?;
        let base = id.as_str().replace('/', TRASHED_SEPARATOR);
        let mut at = now_ms();
        let trashed = loop {
            let name = format!("{base}-{at}");
            match move_without_replacing(board.folder(), &trash.join(&name))
                .map_err(io_failure(board.folder()))?
            {
                Renamed::Done => break name,
                Renamed::Taken => at += 1,
                Renamed::Gone => return Err(Error::BoardNotFound { board: id.clone() }),
            }
        };
        drop(held);
        if let (Some(card), Some(parent)) = (card, parent_of(id)) {
            match self
                .board(&parent)?
                .apply(Op::RemoveNote { note: card.clone() })
            {
                Ok(_) | Err(Error::NoteNotFound { .. }) => {}
                Err(error) => return Err(error),
            }
        }
        Ok(WorkspaceOutcome::BoardRemoved {
            board: id.clone(),
            trashed,
        })
    }

    fn restore_board(
        &self,
        id: &BoardId,
        trashed: &str,
        card: Option<&NoteId>,
    ) -> Result<WorkspaceOutcome, Error> {
        let from = self.root().join(TRASH_FOLDER).join(trashed);
        let to = self.folder_of(id);
        let held = self.structure().exclusive()?;
        match move_without_replacing(&from, &to).map_err(io_failure(&from))? {
            Renamed::Done => {}
            Renamed::Taken => {
                return Err(Error::FileExists {
                    path: to.display().to_string(),
                });
            }
            Renamed::Gone => {
                return Err(Error::Io {
                    path: from.display().to_string(),
                    message: "the removed board is not in the workspace's trash".to_owned(),
                });
            }
        }
        drop(held);
        if let (Some(card), Some(parent)) = (card, parent_of(id)) {
            match self
                .board(&parent)?
                .apply(Op::RestoreNote { note: card.clone() })
            {
                Ok(_) | Err(Error::NotInTrash { .. }) => {}
                Err(error) => return Err(error),
            }
        }
        let board = self.board(id)?;
        Ok(WorkspaceOutcome::BoardRestored {
            board: BoardInfo {
                id: id.clone(),
                name: board.info()?.name,
            },
        })
    }
}
