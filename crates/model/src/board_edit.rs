use alloc::string::String;

use serde::{Deserialize, Serialize};
use serde_json::{Number, Value};

use crate::board_file::BoardFile;
use crate::config::{BoardConfig, CONFIG_VERSION, written_hue};
use crate::edit::{Refused, StaleBase};
use crate::error::Invalid;
use crate::id::BoardId;
use crate::layout::adjusted;
use crate::section_edit::LayoutChange;
use crate::text;
use crate::wire::{BoardInfo, Change, Op};

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct BoardSettings {
    pub name: Option<Change<String>>,
    pub hue: Option<Change<Option<f64>>>,
    pub layout: Option<LayoutChange>,
}

impl BoardSettings {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.name.is_none() && self.hue.is_none() && self.layout.is_none()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct BoardState {
    pub board: BoardInfo,
    pub hue: Option<f64>,
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub layout: Option<Value>,
}

impl BoardState {
    #[must_use]
    pub fn of(id: &BoardId, file: &BoardFile, config: &BoardConfig) -> BoardState {
        BoardState {
            board: BoardInfo {
                id: id.clone(),
                name: file.name.clone(),
            },
            hue: hue_of(config),
            layout: layout_of(config).cloned(),
        }
    }
}

fn hue_of(config: &BoardConfig) -> Option<f64> {
    config.hue.as_ref().and_then(Number::as_f64)
}

fn layout_of(config: &BoardConfig) -> Option<&Value> {
    config.layout.as_ref().filter(|layout| !layout.is_null())
}

#[must_use]
pub fn board_name(name: &str) -> String {
    text::single_spaced(name)
}

pub fn set_board(
    file: &mut BoardFile,
    config: &mut BoardConfig,
    settings: &BoardSettings,
) -> Result<(), Refused> {
    let name = match &settings.name {
        Some(change) => {
            let to = board_name(&change.to);
            if to.is_empty() {
                return Err(Invalid::EmptyBoardName.into());
            }
            if change
                .base
                .as_ref()
                .is_some_and(|base| board_name(base) != file.name)
            {
                return Err(StaleBase::Board.into());
            }
            Some(to)
        }
        None => None,
    };
    let hue = match &settings.hue {
        Some(change) => {
            if change.base.is_some_and(|base| base != hue_of(config)) {
                return Err(StaleBase::Board.into());
            }
            Some(match change.to {
                Some(hue) => Some(written_hue(hue).ok_or(Invalid::HueOutOfRange)?),
                None => None,
            })
        }
        None => None,
    };
    let layout = match &settings.layout {
        None => None,
        Some(LayoutChange::Set { layout }) => {
            if layout
                .base
                .as_ref()
                .is_some_and(|base| base.as_ref() != layout_of(config))
            {
                return Err(StaleBase::Board.into());
            }
            Some(layout.to.clone())
        }
        Some(LayoutChange::Adjust { settings }) => Some(adjusted(layout_of(config), settings)?),
    };
    if let Some(name) = name {
        file.name = name;
    }
    let config_changes = hue.is_some() || layout.is_some();
    if let Some(hue) = hue {
        config.hue = hue;
    }
    if let Some(layout) = layout {
        config.layout = layout;
    }
    if config_changes {
        config.version = config.version.max(CONFIG_VERSION);
    }
    Ok(())
}

fn back<T: Clone + PartialEq>(now: &T, then: &T) -> Option<Change<T>> {
    (now != then).then(|| Change {
        base: Some(now.clone()),
        to: then.clone(),
    })
}

#[must_use]
pub fn board_inverse(before: &BoardState, after: &BoardState) -> Option<Op> {
    let settings = BoardSettings {
        name: back(&after.board.name, &before.board.name),
        hue: back(&after.hue, &before.hue),
        layout: back(&after.layout, &before.layout).map(|layout| LayoutChange::Set { layout }),
    };
    (!settings.is_empty()).then_some(Op::SetBoard { settings })
}
