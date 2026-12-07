use wb_model::{Backlink, BoardId, BoardInfo, Error, NoteId, Query, WorkspaceHit, backlink_from};

use crate::board::NoteFile;
use crate::workspace::Workspace;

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
        let mut found = Vec::new();
        for (other, notes) in self.notes_of_boards_but(Some(board))? {
            found.extend(notes.iter().filter_map(|file| {
                backlink_from(&file.note, other.id.as_str(), board.as_str(), id.as_str())
            }));
        }
        Ok(found)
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
