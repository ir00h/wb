use alloc::borrow::ToOwned;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};

use crate::error::Invalid;

pub const MAX_COLUMNS: u8 = 8;
pub const MAX_SIZE: f64 = 100_000.0;
const NONE: &str = "none";
const AUTO: &str = "auto";
const SIZE: &str = "size";
const MIN: &str = "min";
const MAX: &str = "max";
const NO_LAYOUT: &str = "-";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum LayoutKey {
    Arrange,
    Columns,
    Order,
    Align,
    View,
    CardColumns,
    CardOrder,
    Width,
    MinWidth,
    MaxWidth,
    Height,
    MinHeight,
    MaxHeight,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct LayoutSetting {
    pub key: LayoutKey,
    pub value: Option<String>,
}

#[derive(Clone, Copy)]
enum Kind {
    Word(&'static [&'static str]),
    Columns,
    Size(Axis, Part),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Axis {
    Width,
    Height,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Part {
    Basis,
    Min,
    Max,
}

const ARRANGE: &[&str] = &["free", "row", "column", "grid"];
const ORDER: &[&str] = &["manual", "name", "listed"];
const ALIGN: &[&str] = &["stretch", "start"];
const VIEW: &[&str] = &["cards", "compact", "list"];
const CARD_ORDER: &[&str] = &["manual", "title", "title-desc", "tag", "date", "date-desc"];

const KEYS: [(&str, Kind); 9] = [
    ("arrange", Kind::Word(ARRANGE)),
    ("columns", Kind::Columns),
    ("order", Kind::Word(ORDER)),
    ("align", Kind::Word(ALIGN)),
    ("width", Kind::Size(Axis::Width, Part::Basis)),
    ("height", Kind::Size(Axis::Height, Part::Basis)),
    ("view", Kind::Word(VIEW)),
    ("cardColumns", Kind::Columns),
    ("cardOrder", Kind::Word(CARD_ORDER)),
];

impl Axis {
    fn key(self) -> &'static str {
        match self {
            Axis::Width => "width",
            Axis::Height => "height",
        }
    }
}

impl LayoutKey {
    fn kind(self) -> (&'static str, Kind) {
        let size = |axis: Axis, part| (axis.key(), Kind::Size(axis, part));
        match self {
            LayoutKey::Arrange => KEYS[0],
            LayoutKey::Columns => KEYS[1],
            LayoutKey::Order => KEYS[2],
            LayoutKey::Align => KEYS[3],
            LayoutKey::View => KEYS[6],
            LayoutKey::CardColumns => KEYS[7],
            LayoutKey::CardOrder => KEYS[8],
            LayoutKey::Width => size(Axis::Width, Part::Basis),
            LayoutKey::MinWidth => size(Axis::Width, Part::Min),
            LayoutKey::MaxWidth => size(Axis::Width, Part::Max),
            LayoutKey::Height => size(Axis::Height, Part::Basis),
            LayoutKey::MinHeight => size(Axis::Height, Part::Min),
            LayoutKey::MaxHeight => size(Axis::Height, Part::Max),
        }
    }
}

fn is_length(number: f64) -> bool {
    number.is_finite() && number > 0.0 && number <= MAX_SIZE
}

fn whole_or_not(number: f64) -> Value {
    serde_json::from_str::<Number>(&number.to_string()).map_or(Value::Null, Value::Number)
}

fn written(kind: Kind, text: &str) -> Result<Value, String> {
    let trimmed = crate::text::trim(text);
    match kind {
        Kind::Word(words) => {
            let word = trimmed.to_lowercase();
            if words.contains(&word.as_str()) {
                Ok(Value::String(word))
            } else {
                Err(format!("\"{word}\" is not one of the values listed"))
            }
        }
        Kind::Columns => match trimmed.to_lowercase().parse::<u8>() {
            Ok(columns) if (1..=MAX_COLUMNS).contains(&columns) => Ok(Value::from(columns)),
            _ => Err(format!(
                "columns are a whole number from 1 to {MAX_COLUMNS}, or none, not \"{}\"",
                trimmed.to_lowercase()
            )),
        },
        Kind::Size(_, Part::Basis) => match trimmed.to_lowercase().as_str() {
            word @ ("fit" | "fill") => Ok(Value::String(word.to_owned())),
            number => number
                .parse::<f64>()
                .ok()
                .filter(|number| is_length(*number))
                .map(whole_or_not)
                .ok_or_else(|| {
                    format!("a size is fit, fill or a number above 0, or none, not \"{trimmed}\"")
                }),
        },
        Kind::Size(_, Part::Min | Part::Max) => trimmed
            .to_lowercase()
            .parse::<f64>()
            .ok()
            .filter(|number| is_length(*number))
            .map(whole_or_not)
            .ok_or_else(|| format!("a bound is a number above 0, or none, not \"{trimmed}\"")),
    }
}

pub fn layout_setting(key: LayoutKey, text: &str) -> Result<LayoutSetting, String> {
    let word = crate::text::trim(text).to_lowercase();
    let (_, kind) = key.kind();
    let clears = word == NONE || (matches!(kind, Kind::Columns) && word == AUTO);
    let value = if clears {
        None
    } else {
        written(kind, text)?;
        Some(text.to_owned())
    };
    Ok(LayoutSetting { key, value })
}

fn understood(kind: Kind, value: &Value) -> Option<Value> {
    match kind {
        Kind::Word(words) => value
            .as_str()
            .filter(|word| words.contains(word))
            .map(|_| value.clone()),
        Kind::Columns => value
            .as_f64()
            .filter(|columns| columns.is_finite() && *columns >= 1.0)
            .map(|columns| whole_or_not(columns.round().min(f64::from(MAX_COLUMNS)))),
        Kind::Size(..) => size_of(value).map(Value::Object),
    }
}

fn size_of(value: &Value) -> Option<Map<String, Value>> {
    let parts = value.as_object()?;
    if parts
        .keys()
        .any(|key| ![SIZE, MIN, MAX].contains(&key.as_str()))
    {
        return None;
    }
    let mut size = Map::new();
    if let Some(basis) = parts.get(SIZE) {
        let basis = match basis {
            Value::String(word) if word == "fit" || word == "fill" => basis.clone(),
            Value::Number(number) => whole_or_not(number.as_f64().filter(|n| is_length(*n))?),
            _ => return None,
        };
        size.insert(SIZE.to_owned(), basis);
    }
    let bound = |key: &str| -> Option<Option<f64>> {
        match parts.get(key) {
            None => Some(None),
            Some(value) => value.as_f64().filter(|n| is_length(*n)).map(Some),
        }
    };
    let (min, max) = (bound(MIN)?, bound(MAX)?);
    if let (Some(min), Some(max)) = (min, max)
        && min > max
    {
        return None;
    }
    for (key, bound) in [(MIN, min), (MAX, max)] {
        if let Some(bound) = bound {
            size.insert(key.to_owned(), whole_or_not(bound));
        }
    }
    (!size.is_empty()).then_some(size)
}

#[must_use]
pub fn unreadable(layout: &Value) -> Vec<&'static str> {
    let Value::Object(map) = layout else {
        return Vec::new();
    };
    let mut keys: Vec<&'static str> = KEYS
        .into_iter()
        .filter(|(key, kind)| {
            map.get(*key)
                .is_some_and(|value| understood(*kind, value).is_none())
        })
        .map(|(key, _)| key)
        .collect();
    keys.sort_unstable();
    keys
}

#[must_use]
pub fn tidied(layout: &Value) -> Option<Value> {
    let Value::Object(map) = layout else {
        return None;
    };
    let mut kept = Map::new();
    for (key, kind) in KEYS {
        if let Some(value) = map.get(key).and_then(|value| understood(kind, value)) {
            kept.insert(key.to_owned(), value);
        }
    }
    let mut rest: Vec<(&String, &Value)> = map
        .iter()
        .filter(|(key, _)| !kept.contains_key(*key))
        .collect();
    rest.sort_by_key(|(key, _)| *key);
    kept.extend(
        rest.into_iter()
            .map(|(key, value)| (key.clone(), value.clone())),
    );
    (!kept.is_empty()).then_some(Value::Object(kept))
}

pub fn adjusted(
    layout: Option<&Value>,
    settings: &[LayoutSetting],
) -> Result<Option<Value>, Invalid> {
    let mut map = layout
        .and_then(tidied)
        .and_then(|layout| layout.as_object().cloned())
        .unwrap_or_default();
    for axis in [Axis::Width, Axis::Height] {
        let parts: Vec<&LayoutSetting> = settings
            .iter()
            .filter(|setting| matches!(setting.key.kind().1, Kind::Size(of, _) if of == axis))
            .collect();
        if parts.is_empty() {
            continue;
        }
        let mut size = map.get(axis.key()).and_then(size_of).unwrap_or_default();
        for setting in parts {
            let (_, kind) = setting.key.kind();
            let Kind::Size(_, part) = kind else { continue };
            let key = match part {
                Part::Basis => SIZE,
                Part::Min => MIN,
                Part::Max => MAX,
            };
            match &setting.value {
                Some(text) => {
                    let value =
                        written(kind, text).map_err(|message| Invalid::LayoutValue { message })?;
                    size.insert(key.to_owned(), value);
                }
                None => {
                    size.remove(key);
                }
            }
        }
        let bound = |key: &str| size.get(key).and_then(Value::as_f64);
        if let (Some(min), Some(max)) = (bound(MIN), bound(MAX))
            && min > max
        {
            return Err(Invalid::SizeBounds {
                axis: axis.key().to_owned(),
                min: plain(&whole_or_not(min)),
                max: plain(&whole_or_not(max)),
            });
        }
        let mut ordered = Map::new();
        for key in [SIZE, MIN, MAX] {
            if let Some(value) = size.remove(key) {
                ordered.insert(key.to_owned(), value);
            }
        }
        if ordered.is_empty() {
            map.remove(axis.key());
        } else {
            map.insert(axis.key().to_owned(), Value::Object(ordered));
        }
    }
    for setting in settings {
        let (key, kind) = setting.key.kind();
        if matches!(kind, Kind::Size(..)) {
            continue;
        }
        match &setting.value {
            Some(text) => {
                let value =
                    written(kind, text).map_err(|message| Invalid::LayoutValue { message })?;
                map.insert(key.to_owned(), value);
            }
            None => {
                map.remove(key);
            }
        }
    }
    Ok(tidied(&Value::Object(map)))
}

fn plain(value: &Value) -> String {
    value
        .as_str()
        .map_or_else(|| value.to_string(), ToOwned::to_owned)
}

fn kebab(key: &str) -> String {
    let mut out = String::new();
    for letter in key.chars() {
        if letter.is_ascii_uppercase() {
            out.push('-');
            out.push(letter.to_ascii_lowercase());
        } else {
            out.push(letter);
        }
    }
    out
}

#[must_use]
pub fn describe(layout: Option<&Value>) -> String {
    let Some(Value::Object(map)) = layout.and_then(tidied) else {
        return NO_LAYOUT.to_owned();
    };
    let mut keys: Vec<&String> = map.keys().collect();
    keys.sort();
    let parts: Vec<String> = keys
        .into_iter()
        .map(|key| {
            let value = &map[key];
            let text = match value {
                Value::Object(parts) => {
                    let mut out: Vec<String> = parts.get(SIZE).map(plain).into_iter().collect();
                    for bound in [MIN, MAX] {
                        if let Some(value) = parts.get(bound) {
                            out.push(format!("{bound} {}", plain(value)));
                        }
                    }
                    out.join(" ")
                }
                other => plain(other),
            };
            format!("{} {text}", kebab(key))
        })
        .collect();
    parts.join(", ")
}
