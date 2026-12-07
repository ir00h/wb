use alloc::borrow::ToOwned;
use alloc::string::String;
use alloc::vec::Vec;

use serde_json::{Map, Number, Value};

use crate::config::TagColour;

const SECTION_KEYS: [&str; 5] = ["id", "name", "parent", "note", "hue"];
const TAG_KEYS: [&str; 2] = ["name", "hue"];
const KEPT_SECTION_KEYS: [&str; 2] = ["layout", "next"];
const STARTING_TAG_COLOURS: [(&str, Option<u32>); 6] = [
    ("idea", None),
    ("feature", Some(201)),
    ("decision", Some(140)),
    ("question", Some(36)),
    ("lesson", Some(0)),
    ("session", None),
];

#[must_use]
pub fn apply_config_edit(config: &Value, edit: &Value) -> Value {
    let mut next = Map::new();
    next.insert("version".to_owned(), Value::from(1));
    if let Some(stored) = config.as_object() {
        for (key, value) in stored {
            next.insert(key.clone(), value.clone());
        }
    }
    let empty = Map::new();
    let edit = edit.as_object().unwrap_or(&empty);
    change_sections(&mut next, edit);
    change_tags(&mut next, edit);
    match edit.get("hue") {
        Some(Value::Null) => {
            next.shift_remove("hue");
        }
        Some(hue) => {
            next.insert("hue".to_owned(), hue.clone());
        }
        None => {}
    }
    for key in ["defaultSection", "archiveSection"] {
        if let Some(value) = edit.get(key) {
            next.insert(key.to_owned(), value.clone());
        }
    }
    for change in listed(edit, "layouts").iter().filter_map(Value::as_object) {
        change_layout(&mut next, change);
    }
    remove_requests(&mut next, &strings(edit, "removedRequests"));
    Value::Object(next)
}

fn listed<'edit>(edit: &'edit Map<String, Value>, key: &str) -> &'edit [Value] {
    edit.get(key)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn strings<'edit>(edit: &'edit Map<String, Value>, key: &str) -> Vec<&'edit str> {
    listed(edit, key).iter().filter_map(Value::as_str).collect()
}

fn is_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(number) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(text) => !text.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn names_one_of(value: Option<&Value>, ids: &[&str]) -> bool {
    value
        .and_then(Value::as_str)
        .is_some_and(|id| ids.contains(&id))
}

fn change_sections(next: &mut Map<String, Value>, edit: &Map<String, Value>) {
    let removed = strings(edit, "removedSections");
    let written: Vec<&Map<String, Value>> = listed(edit, "sections")
        .iter()
        .filter_map(Value::as_object)
        .collect();
    if written.is_empty() && removed.is_empty() {
        return;
    }
    let mut sections: Vec<Value> = next
        .get("sections")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|entry| !names_one_of(entry.get("id"), &removed))
        .cloned()
        .collect();
    for entry in sections.iter_mut().filter_map(Value::as_object_mut) {
        if names_one_of(entry.get("next"), &removed) {
            entry.shift_remove("next");
        }
    }
    for entry in written {
        let id = entry.get("id");
        upsert(
            &mut sections,
            without_empty(entry),
            |other| other.get("id") == id,
            &SECTION_KEYS,
        );
    }
    next.insert("sections".to_owned(), Value::Array(sections));
}

fn without_empty(entry: &Map<String, Value>) -> Map<String, Value> {
    let mut out = Map::new();
    for key in ["id", "name"] {
        if let Some(value) = entry.get(key) {
            out.insert(key.to_owned(), value.clone());
        }
    }
    for key in ["parent", "note"] {
        if let Some(value) = entry.get(key).filter(|value| is_truthy(value)) {
            out.insert(key.to_owned(), value.clone());
        }
    }
    for key in core::iter::once("hue").chain(KEPT_SECTION_KEYS) {
        if let Some(value) = entry.get(key) {
            out.insert(key.to_owned(), value.clone());
        }
    }
    out
}

pub(crate) fn starting_tag_colours() -> Vec<TagColour> {
    STARTING_TAG_COLOURS
        .iter()
        .map(|(name, hue)| TagColour {
            name: (*name).to_owned(),
            hue: hue.map(Number::from),
            extra: Map::new(),
        })
        .collect()
}

fn starting_tags() -> Vec<Value> {
    STARTING_TAG_COLOURS
        .iter()
        .map(|(name, hue)| {
            let mut tag = Map::new();
            tag.insert("name".to_owned(), Value::from(*name));
            if let Some(hue) = hue {
                tag.insert("hue".to_owned(), Value::from(*hue));
            }
            Value::Object(tag)
        })
        .collect()
}

fn change_tags(next: &mut Map<String, Value>, edit: &Map<String, Value>) {
    let removed = strings(edit, "removedTags");
    let written: Vec<&Map<String, Value>> = listed(edit, "tags")
        .iter()
        .filter_map(Value::as_object)
        .collect();
    if written.is_empty() && removed.is_empty() {
        return;
    }
    let mut tags: Vec<Value> = next
        .get("tags")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_else(starting_tags)
        .into_iter()
        .filter(|tag| !names_one_of(tag.get("name"), &removed))
        .collect();
    for tag in written {
        let mut entry = Map::new();
        for key in TAG_KEYS {
            if let Some(value) = tag.get(key) {
                entry.insert(key.to_owned(), value.clone());
            }
        }
        let name = tag.get("name");
        upsert(
            &mut tags,
            entry,
            |other| other.get("name") == name,
            &TAG_KEYS,
        );
    }
    next.insert("tags".to_owned(), Value::Array(tags));
}

fn upsert(
    list: &mut Vec<Value>,
    entry: Map<String, Value>,
    same: impl Fn(&Map<String, Value>) -> bool,
    known: &[&str],
) {
    let found = list
        .iter_mut()
        .find(|other| other.as_object().is_some_and(&same));
    let Some(found) = found else {
        list.push(Value::Object(entry));
        return;
    };
    let mut merged: Map<String, Value> = found
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(key, _)| !known.contains(&key.as_str()))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    merged.extend(entry);
    *found = Value::Object(merged);
}

fn change_layout(next: &mut Map<String, Value>, change: &Map<String, Value>) {
    let empty = Map::new();
    let patch = change
        .get("layout")
        .and_then(Value::as_object)
        .unwrap_or(&empty);
    let section = change.get("section");
    let target = match section {
        Some(Value::Null) => Some(&mut *next),
        Some(Value::String(id)) => next
            .get_mut("sections")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
            .filter_map(Value::as_object_mut)
            .find(|entry| entry.get("id").and_then(Value::as_str) == Some(id)),
        _ => None,
    };
    let Some(target) = target else {
        return;
    };
    match patched(target.get("layout"), patch) {
        Some(layout) => {
            target.insert("layout".to_owned(), Value::Object(layout));
        }
        None => {
            target.shift_remove("layout");
        }
    }
    let Some(Value::String(_)) = section else {
        return;
    };
    match change.get("next") {
        Some(wanted) if Some(wanted) == section => {}
        Some(Value::Null) => {
            target.shift_remove("next");
        }
        Some(wanted) => {
            target.insert("next".to_owned(), wanted.clone());
        }
        None => {}
    }
}

fn patched(layout: Option<&Value>, patch: &Map<String, Value>) -> Option<Map<String, Value>> {
    let mut next = layout
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    for (key, value) in patch {
        if value.is_null() {
            next.shift_remove(key);
        } else {
            next.insert(key.clone(), value.clone());
        }
    }
    (!next.is_empty()).then_some(next)
}

fn remove_requests(next: &mut Map<String, Value>, removed: &[&str]) {
    if removed.is_empty() {
        return;
    }
    let Some(requests) = next.get_mut("requests").and_then(Value::as_array_mut) else {
        return;
    };
    requests.retain(|request| !names_one_of(request.get("id"), removed));
    if requests.is_empty() {
        next.shift_remove("requests");
    }
}
