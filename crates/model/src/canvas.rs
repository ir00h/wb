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
pub struct Frame {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Frame {
    #[must_use]
    pub fn is_usable(&self) -> bool {
        self.x.is_finite()
            && self.y.is_finite()
            && self.w.is_finite()
            && self.h.is_finite()
            && self.w >= 0.0
            && self.h >= 0.0
    }

    #[must_use]
    pub fn same_as(&self, other: &Frame) -> bool {
        within(self.x, other.x)
            && within(self.y, other.y)
            && within(self.w, other.w)
            && within(self.h, other.h)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct SectionPosition {
    pub section: SectionId,
    pub from: Option<Frame>,
    pub to: Option<Frame>,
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

fn frame_in(entry: &Map<String, Value>) -> Option<Frame> {
    Some(Frame {
        x: number(entry, X_KEY)?,
        y: number(entry, Y_KEY)?,
        w: number(entry, WIDTH_KEY)?,
        h: number(entry, HEIGHT_KEY)?,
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
                let frame = frame_in(entry)?;
                Some(StoredFrame {
                    section: SectionId::parse(id).ok()?,
                    x: frame.x,
                    y: frame.y,
                    w: frame.w,
                    h: frame.h,
                })
            })
            .collect();
        Canvas { cards, sections }
    }

    #[must_use]
    pub fn view(&self) -> Option<SavedView> {
        self.extra
            .get(VIEW_KEY)
            .and_then(Value::as_object)
            .and_then(|entry| {
                Some(SavedView {
                    x: number(entry, X_KEY).unwrap_or(0.0),
                    y: number(entry, Y_KEY).unwrap_or(0.0),
                    zoom: number(entry, ZOOM_KEY)?,
                })
            })
            .filter(SavedView::is_usable)
    }

    #[must_use]
    pub fn stored_position(&self, note: &NoteId) -> Option<Point> {
        self.extra
            .get(CARDS_KEY)?
            .get(note.as_str())?
            .as_object()
            .and_then(position_in)
    }

    #[must_use]
    pub fn stored_frame(&self, section: &SectionId) -> Option<Frame> {
        self.extra
            .get(SECTIONS_KEY)?
            .get(section.as_str())?
            .as_object()
            .and_then(frame_in)
    }

    pub fn place(
        &mut self,
        cards: &[CardPosition],
        sections: &[SectionPosition],
    ) -> Result<(), Refused> {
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
        for (index, section) in sections.iter().enumerate() {
            if section.to.is_some_and(|to| !to.is_usable()) {
                return Err(Refused::Invalid(Invalid::Frame {
                    section: section.section.clone(),
                }));
            }
            if sections[..index]
                .iter()
                .any(|before| before.section == section.section)
            {
                return Err(Refused::Invalid(Invalid::RepeatedSection {
                    section: section.section.clone(),
                }));
            }
        }
        let cards_stale = cards.iter().any(|card| {
            !same_base(self.stored_position(&card.note), card.from, |a, b| {
                a.same_as(b)
            })
        });
        let sections_stale = sections.iter().any(|section| {
            !same_base(self.stored_frame(&section.section), section.from, |a, b| {
                a.same_as(b)
            })
        });
        if cards_stale || sections_stale {
            return Err(Refused::Stale(StaleBase::Position));
        }
        if !cards.is_empty() {
            let all = self.object_at(CARDS_KEY)?;
            for card in cards {
                write_position(all, card);
            }
        }
        if !sections.is_empty() {
            let all = self.object_at(SECTIONS_KEY)?;
            for section in sections {
                write_frame(all, section);
            }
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

fn same_base<T>(stored: Option<T>, from: Option<T>, same: impl Fn(&T, &T) -> bool) -> bool {
    match (stored, from) {
        (None, None) => true,
        (Some(stored), Some(from)) => same(&stored, &from),
        _ => false,
    }
}

fn entry_at<'all>(
    all: &'all mut Map<String, Value>,
    id: &str,
) -> Option<&'all mut Map<String, Value>> {
    let entry = all
        .entry(id.to_owned())
        .or_insert_with(|| Value::Object(Map::new()));
    if !entry.is_object() {
        *entry = Value::Object(Map::new());
    }
    entry.as_object_mut()
}

fn remove_keys(all: &mut Map<String, Value>, id: &str, keys: &[&str]) {
    let emptied = all
        .get_mut(id)
        .and_then(Value::as_object_mut)
        .is_some_and(|entry| {
            for key in keys {
                entry.shift_remove(*key);
            }
            entry.is_empty()
        });
    if emptied {
        all.shift_remove(id);
    }
}

fn write_frame(all: &mut Map<String, Value>, section: &SectionPosition) {
    let id = section.section.as_str();
    let Some(to) = section.to else {
        remove_keys(all, id, &[X_KEY, Y_KEY, WIDTH_KEY, HEIGHT_KEY]);
        return;
    };
    if let Some(entry) = entry_at(all, id) {
        entry.insert(X_KEY.to_owned(), written(to.x));
        entry.insert(Y_KEY.to_owned(), written(to.y));
        entry.insert(WIDTH_KEY.to_owned(), written(to.w));
        entry.insert(HEIGHT_KEY.to_owned(), written(to.h));
    }
}

fn write_position(all: &mut Map<String, Value>, card: &CardPosition) {
    let id = card.note.as_str();
    let Some(to) = card.to else {
        remove_keys(all, id, &[X_KEY, Y_KEY]);
        return;
    };
    if let Some(entry) = entry_at(all, id) {
        entry.insert(X_KEY.to_owned(), written(to.x));
        entry.insert(Y_KEY.to_owned(), written(to.y));
    }
}
