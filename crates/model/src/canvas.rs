use alloc::borrow::ToOwned;
use alloc::string::String;
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};

use crate::board_file::BoardFile;
use crate::edit::{Refused, StaleBase};
use crate::error::Invalid;
use crate::id::{NoteId, SectionId};

const CARDS_KEY: &str = "cards";
const SECTIONS_KEY: &str = "sections";
const VIEW_KEY: &str = "view";
const DELETED_KEY: &str = "deleted";
const X_KEY: &str = "x";
const Y_KEY: &str = "y";
const WIDTH_KEY: &str = "w";
const HEIGHT_KEY: &str = "h";
const ZOOM_KEY: &str = "zoom";
pub const SAME_POSITION_WITHIN: f64 = 1e-6;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

impl Point {
    #[must_use]
    pub fn is_finite(&self) -> bool {
        self.x.is_finite() && self.y.is_finite()
    }

    #[must_use]
    pub fn same_as(&self, other: &Point) -> bool {
        within(self.x, other.x) && within(self.y, other.y)
    }
}

fn within(a: f64, b: f64) -> bool {
    a - b <= SAME_POSITION_WITHIN && b - a <= SAME_POSITION_WITHIN
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct CardPosition {
    pub note: NoteId,
    pub from: Option<Point>,
    pub to: Option<Point>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct SavedView {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

impl SavedView {
    #[must_use]
    pub fn is_usable(&self) -> bool {
        self.x.is_finite() && self.y.is_finite() && self.zoom.is_finite() && self.zoom > 0.0
    }
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Canvas {
    pub cards: Vec<StoredCard>,
    pub sections: Vec<StoredFrame>,
    pub view: Option<SavedView>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct StoredCard {
    pub note: NoteId,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct StoredFrame {
    pub section: SectionId,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

fn number(entry: &Map<String, Value>, key: &str) -> Option<f64> {
    entry
        .get(key)
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite())
}

fn position_in(entry: &Map<String, Value>) -> Option<Point> {
    Some(Point {
        x: number(entry, X_KEY)?,
        y: number(entry, Y_KEY)?,
    })
}

fn written(value: f64) -> Value {
    Number::from_f64(value).map_or(Value::Null, Value::Number)
}

fn entries<'file>(
    file: &'file BoardFile,
    key: &str,
) -> impl Iterator<Item = (&'file String, &'file Map<String, Value>)> {
    file.extra
        .get(key)
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter_map(|(id, entry)| Some((id, entry.as_object()?)))
}

impl BoardFile {
    #[must_use]
    pub fn canvas(&self) -> Canvas {
        let cards = entries(self, CARDS_KEY)
            .filter(|(_, entry)| !entry.contains_key(DELETED_KEY))
            .filter_map(|(id, entry)| {
                let at = position_in(entry)?;
                Some(StoredCard {
                    note: NoteId::parse(id).ok()?,
                    x: at.x,
                    y: at.y,
                })
            })
            .collect();
        let sections = entries(self, SECTIONS_KEY)
            .filter_map(|(id, entry)| {
                Some(StoredFrame {
                    section: SectionId::parse(id).ok()?,
                    x: number(entry, X_KEY)?,
                    y: number(entry, Y_KEY)?,
                    w: number(entry, WIDTH_KEY)?,
                    h: number(entry, HEIGHT_KEY)?,
                })
            })
            .collect();
        let view = self
            .extra
            .get(VIEW_KEY)
            .and_then(Value::as_object)
            .and_then(|entry| {
                Some(SavedView {
                    x: number(entry, X_KEY).unwrap_or(0.0),
                    y: number(entry, Y_KEY).unwrap_or(0.0),
                    zoom: number(entry, ZOOM_KEY)?,
                })
            })
            .filter(SavedView::is_usable);
        Canvas {
            cards,
            sections,
            view,
        }
    }

    #[must_use]
    pub fn stored_position(&self, note: &NoteId) -> Option<Point> {
        self.extra
            .get(CARDS_KEY)?
            .get(note.as_str())?
            .as_object()
            .and_then(position_in)
    }

    pub fn place_cards(&mut self, cards: &[CardPosition]) -> Result<(), Refused> {
        for (index, card) in cards.iter().enumerate() {
            if card.to.is_some_and(|to| !to.is_finite()) {
                return Err(Refused::Invalid(Invalid::Position {
                    note: card.note.clone(),
                }));
            }
            if cards[..index].iter().any(|before| before.note == card.note) {
                return Err(Refused::Invalid(Invalid::RepeatedCard {
                    note: card.note.clone(),
                }));
            }
        }
        for card in cards {
            let stored = self.stored_position(&card.note);
            let same = match (stored, card.from) {
                (None, None) => true,
                (Some(stored), Some(from)) => stored.same_as(&from),
                _ => false,
            };
            if !same {
                return Err(Refused::Stale(StaleBase::Position));
            }
        }
        let all = self.object_at(CARDS_KEY)?;
        for card in cards {
            write_position(all, card);
        }
        Ok(())
    }

    pub fn save_view(&mut self, view: &SavedView) -> Result<(), Refused> {
        if !view.is_usable() {
            return Err(Refused::Invalid(Invalid::View));
        }
        let entry = self.object_at(VIEW_KEY)?;
        entry.insert(X_KEY.to_owned(), written(view.x));
        entry.insert(Y_KEY.to_owned(), written(view.y));
        entry.insert(ZOOM_KEY.to_owned(), written(view.zoom));
        Ok(())
    }

    fn object_at(&mut self, key: &str) -> Result<&mut Map<String, Value>, Refused> {
        let value = self
            .extra
            .entry(key.to_owned())
            .or_insert_with(|| Value::Object(Map::new()));
        if value.is_null() {
            *value = Value::Object(Map::new());
        }
        value.as_object_mut().ok_or_else(|| {
            Refused::Invalid(Invalid::CanvasNotWritable {
                key: key.to_owned(),
            })
        })
    }
}

fn write_position(all: &mut Map<String, Value>, card: &CardPosition) {
    let id = card.note.as_str();
    let Some(to) = card.to else {
        let emptied = all
            .get_mut(id)
            .and_then(Value::as_object_mut)
            .is_some_and(|entry| {
                entry.shift_remove(X_KEY);
                entry.shift_remove(Y_KEY);
                entry.is_empty()
            });
        if emptied {
            all.shift_remove(id);
        }
        return;
    };
    let entry = all
        .entry(id.to_owned())
        .or_insert_with(|| Value::Object(Map::new()));
    if !entry.is_object() {
        *entry = Value::Object(Map::new());
    }
    if let Some(entry) = entry.as_object_mut() {
        entry.insert(X_KEY.to_owned(), written(to.x));
        entry.insert(Y_KEY.to_owned(), written(to.y));
    }
}
