use alloc::format;
use alloc::string::String;

use serde::{Deserialize, Serialize};

use crate::id::{BoardId, NoteId};
use crate::note::Placement;
use crate::section_path::SectionPath;

const BOARD_SEPARATOR: char = '/';
const KEY_SEPARATOR: char = '.';

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Spot {
    pub section: Option<String>,
    pub stack: Option<String>,
    pub order: Option<f64>,
}

impl Spot {
    #[must_use]
    pub fn of(placement: &Placement) -> Spot {
        Spot {
            section: placement.section.as_ref().map(|path| format!("{path}")),
            stack: placement.stack.clone(),
            order: placement.order,
        }
    }

    #[must_use]
    pub fn placement(&self) -> Placement {
        Placement {
            section: self.section.as_deref().and_then(SectionPath::parse),
            stack: self.stack.clone(),
            order: self.order,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveRecord {
    pub note: NoteId,
    pub from: BoardId,
    pub to: BoardId,
    pub name: String,
    pub left: Spot,
    pub placed: Spot,
}

impl MoveRecord {
    #[must_use]
    pub fn key(&self) -> String {
        let from: String = self
            .from
            .as_str()
            .chars()
            .map(|part| {
                if part == BOARD_SEPARATOR {
                    KEY_SEPARATOR
                } else {
                    part
                }
            })
            .collect();
        format!("{from}{KEY_SEPARATOR}{}", self.note)
    }

    #[must_use]
    pub fn touches(&self, board: &BoardId) -> bool {
        [&self.from, &self.to].into_iter().any(|end| {
            end == board
                || end
                    .as_str()
                    .strip_prefix(board.as_str())
                    .is_some_and(|rest| rest.starts_with(BOARD_SEPARATOR))
        })
    }

    #[must_use]
    pub fn parse(text: &str) -> Option<MoveRecord> {
        serde_json::from_str(text).ok()
    }

    #[must_use]
    pub fn render(&self) -> String {
        let mut text = serde_json::to_string_pretty(self).unwrap_or_default();
        text.push('\n');
        text
    }
}
