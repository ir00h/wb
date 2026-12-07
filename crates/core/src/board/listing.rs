use std::collections::BTreeMap;
use std::path::PathBuf;

use wb_model::{Error, ListedBoard, NoteId, label};

use super::Board;
use crate::folder;
use crate::workspace::Workspace;

impl Workspace {
    pub fn listed_boards(&self) -> Result<Vec<ListedBoard>, Error> {
        self.boards()?
            .into_iter()
            .map(|info| {
                let board = self.board(&info.id)?;
                Ok(ListedBoard {
                    cards: board.note_count(),
                    hue: board.state().ok().and_then(|state| state.hue),
                    id: info.id,
                    name: info.name,
                })
            })
            .collect()
    }
}

impl Board {
    fn note_count(&self) -> u32 {
        folder::scan(&self.folder).map_or(0, |scan| {
            u32::try_from(scan.notes.len()).unwrap_or(u32::MAX)
        })
    }

    pub fn note_titles(&self) -> Result<BTreeMap<NoteId, String>, Error> {
        Ok(self
            .notes()?
            .into_iter()
            .map(|file| (file.note.id.clone(), label(&file.note)))
            .collect())
    }

    pub fn note_path(&self, id: &NoteId) -> Result<Option<PathBuf>, Error> {
        match self.note_file(id) {
            Ok(file) => Ok(Some(std::path::absolute(&file.path).unwrap_or(file.path))),
            Err(Error::NoteNotFound { .. }) => Ok(None),
            Err(error) => Err(error),
        }
    }
}
