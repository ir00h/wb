use std::collections::HashMap;
use std::path::PathBuf;

use wb_model::{
    Backlink, BoardId, BoardInfo, Error, Link, NoteId, Query, WorkspaceHit, backlink_from, label,
    links_in,
};

use crate::board::NoteFile;
use crate::workspace::Workspace;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinksFrom {
    SameBoard,
    AllBoards,
    OtherBoards,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LinkingNote {
    pub backlink: Backlink,
    pub path: PathBuf,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LinkTarget {
    pub link: Link,
    pub board: String,
    pub title: Option<String>,
}

impl Workspace {
    pub fn search_notes(
        &self,
        text: &str,
        except: Option<&BoardId>,
        limit: usize,
    ) -> Result<Vec<WorkspaceHit>, Error> {
        let query = Query::new(text);
        let mut hits = Vec::new();
        if query.is_empty() || limit == 0 {
            return Ok(hits);
        }
        for (board, notes) in self.notes_of_boards_but(except)? {
            for file in notes {
                hits.extend(query.hit(&file.note, board.id.as_str(), &board.name));
                if hits.len() >= limit {
                    return Ok(hits);
                }
            }
        }
        Ok(hits)
    }

    pub fn backlinks(&self, board: &BoardId, id: &NoteId) -> Result<Vec<Backlink>, Error> {
        Ok(self
            .linking_notes(board, id, LinksFrom::OtherBoards)?
            .into_iter()
            .map(|found| found.backlink)
            .collect())
    }

    pub fn linking_notes(
        &self,
        board: &BoardId,
        id: &NoteId,
        from: LinksFrom,
    ) -> Result<Vec<LinkingNote>, Error> {
        let boards: Vec<(BoardId, Vec<NoteFile>)> = match from {
            LinksFrom::SameBoard => vec![(board.clone(), self.board(board)?.notes()?)],
            LinksFrom::AllBoards => self
                .notes_of_boards_but(None)?
                .map(|(info, notes)| (info.id, notes))
                .collect(),
            LinksFrom::OtherBoards => self
                .notes_of_boards_but(Some(board))?
                .map(|(info, notes)| (info.id, notes))
                .collect(),
        };
        let mut found = Vec::new();
        for (other, notes) in boards {
            for file in notes {
                if &other == board && &file.note.id == id {
                    continue;
                }
                if let Some(backlink) =
                    backlink_from(&file.note, other.as_str(), board.as_str(), id.as_str())
                {
                    found.push(LinkingNote {
                        backlink,
                        path: file.path,
                    });
                }
            }
        }
        Ok(found)
    }

    #[must_use]
    pub fn link_targets(&self, written_on: &BoardId, body: &str) -> Vec<LinkTarget> {
        let mut boards: HashMap<String, Option<Vec<NoteFile>>> = HashMap::new();
        links_in(body)
            .into_iter()
            .map(|link| {
                let board = link.board_or(written_on.as_str()).to_owned();
                let title = if link.is_well_formed() {
                    boards
                        .entry(board.clone())
                        .or_insert_with(|| self.notes_of(&board))
                        .as_ref()
                        .and_then(|notes| {
                            notes.iter().find(|file| file.note.id.as_str() == link.id)
                        })
                        .map(|file| label(&file.note))
                } else {
                    None
                };
                LinkTarget { link, board, title }
            })
            .collect()
    }

    fn notes_of(&self, board: &str) -> Option<Vec<NoteFile>> {
        let id = BoardId::parse(board).ok()?;
        self.board(&id).and_then(|open| open.notes()).ok()
    }

    fn notes_of_boards_but(
        &self,
        except: Option<&BoardId>,
    ) -> Result<impl Iterator<Item = (BoardInfo, Vec<NoteFile>)>, Error> {
        Ok(self
            .boards()?
            .into_iter()
            .filter(move |board| Some(&board.id) != except)
            .filter_map(|board| {
                let notes = self.board(&board.id).and_then(|open| open.notes()).ok()?;
                Some((board, notes))
            }))
    }
}
