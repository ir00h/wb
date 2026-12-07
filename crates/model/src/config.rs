use alloc::borrow::ToOwned;
use alloc::collections::BTreeMap;
use alloc::string::{String, ToString};
use alloc::vec::Vec;

use serde::ser::SerializeMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};

use crate::error::Invalid;
use crate::id::SectionId;
use crate::section_path::{same_section_name, section_name};
use crate::tag::Tag;
use crate::text;
use crate::wire::TagHue;

pub const CONFIG_FILE: &str = "board.config.json";
pub const CONFIG_VERSION: u32 = 1;
pub const HUE_MIN: f64 = 0.0;
pub const HUE_MAX: f64 = 360.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardConfig {
    #[serde(default = "current_version")]
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<TagColour>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sections: Option<Vec<SectionEntry>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub former_paths: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_section: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archive_section: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_tags: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repos: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hue: Option<Number>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requests: Option<Vec<Value>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub retags: Vec<Retag>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Retag {
    pub from: Tag,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<Tag>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct TagLook {
    pub name: Tag,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(optional = nullable))]
    pub hue: Option<f64>,
}

const STARTING_TAG_COLOURS: [(&str, Option<u16>); 6] = [
    ("idea", None),
    ("feature", Some(201)),
    ("decision", Some(140)),
    ("question", Some(36)),
    ("lesson", Some(0)),
    ("session", None),
];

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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TagColour {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hue: Option<Number>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct SectionEntry {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub hue: Option<Number>,
    #[serde(default)]
    pub layout: Option<Value>,
    #[serde(default)]
    pub next: Option<Value>,
    #[serde(default, rename = "formerPaths")]
    pub former_paths: Vec<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

const FORMER_PATHS_KEY: &str = "formerPaths";

impl Serialize for SectionEntry {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut by_name: BTreeMap<&str, Value> = self
            .extra
            .iter()
            .map(|(key, value)| (key.as_str(), value.clone()))
            .collect();
        if !self.former_paths.is_empty() {
            by_name.insert(FORMER_PATHS_KEY, Value::from(self.former_paths.clone()));
        }
        let mut map = serializer.serialize_map(None)?;
        map.serialize_entry("id", &self.id)?;
        map.serialize_entry("name", &self.name)?;
        if let Some(parent) = &self.parent {
            map.serialize_entry("parent", parent)?;
        }
        if !self.note.is_empty() {
            map.serialize_entry("note", &self.note)?;
        }
        if let Some(hue) = &self.hue {
            map.serialize_entry("hue", hue)?;
        }
        if let Some(layout) = self.layout.as_ref().filter(|layout| !layout.is_null()) {
            map.serialize_entry("layout", layout)?;
        }
        if let Some(next) = self.next.as_ref().filter(|next| !next.is_null()) {
            map.serialize_entry("next", next)?;
        }
        for (key, value) in &by_name {
            map.serialize_entry(key, value)?;
        }
        map.end()
    }
}

pub(crate) fn written_hue(hue: f64) -> Option<Number> {
    if !(HUE_MIN..=HUE_MAX).contains(&hue) {
        return None;
    }
    serde_json::from_str(&hue.to_string()).ok()
}

fn current_version() -> u32 {
    CONFIG_VERSION
}

impl Default for BoardConfig {
    fn default() -> BoardConfig {
        BoardConfig {
            version: CONFIG_VERSION,
            tags: None,
            sections: None,
            former_paths: Vec::new(),
            default_section: None,
            archive_section: None,
            auto_tags: None,
            repos: None,
            hue: None,
            layout: None,
            requests: None,
            retags: Vec::new(),
            extra: Map::new(),
        }
    }
}

impl BoardConfig {
    pub fn parse(text: &str) -> Result<BoardConfig, serde_json::Error> {
        if text::trim(text).is_empty() {
            return Ok(BoardConfig::default());
        }
        serde_json::from_str(text)
    }

    pub fn render(&self) -> Result<String, serde_json::Error> {
        let mut text = serde_json::to_string_pretty(self)?;
        text.push('\n');
        Ok(text)
    }

    #[must_use]
    pub fn tag_colours(&self) -> Vec<TagColour> {
        self.tags.clone().unwrap_or_else(starting_tag_colours)
    }

    pub fn colour_tags(&mut self, set: &[TagLook], remove: &[Tag]) -> Result<(), Invalid> {
        let mut looks = Vec::with_capacity(set.len());
        for look in set {
            let hue = match look.hue {
                Some(hue) => Some(written_hue(hue).ok_or(Invalid::HueOutOfRange)?),
                None => None,
            };
            looks.push((look.name.as_str(), hue));
        }
        if looks.is_empty() && remove.is_empty() {
            return Ok(());
        }
        let colours = self.tags.get_or_insert_with(starting_tag_colours);
        colours.retain(|entry| !remove.iter().any(|tag| tag.as_str() == entry.name));
        for (name, hue) in looks {
            match colours.iter_mut().find(|entry| entry.name == name) {
                Some(entry) => entry.hue = hue,
                None => colours.push(TagColour {
                    name: name.to_owned(),
                    hue,
                    extra: Map::new(),
                }),
            }
        }
        Ok(())
    }

    pub fn retag(&mut self, from: &Tag, to: Option<&Tag>) {
        let mut colours = self.tag_colours();
        if let Some(at) = colours.iter().position(|entry| entry.name == from.as_str()) {
            let colour = colours.remove(at);
            if let Some(to) = to
                && !colours.iter().any(|entry| entry.name == to.as_str())
            {
                colours.push(TagColour {
                    name: to.to_string(),
                    ..colour
                });
            }
            self.tags = Some(colours);
        }
        for pending in &mut self.retags {
            if pending.to.as_ref() == Some(from) {
                pending.to = to.cloned();
            }
        }
        self.retags
            .retain(|pending| pending.to.as_ref() != Some(&pending.from));
        if to != Some(from) && !self.retags.iter().any(|pending| &pending.from == from) {
            self.retags.push(Retag {
                from: from.clone(),
                to: to.cloned(),
            });
        }
    }

    #[must_use]
    pub fn retagged(&self, tags: &[Tag]) -> Vec<Tag> {
        let mut seen: Vec<Tag> = Vec::with_capacity(tags.len());
        for tag in tags {
            let now = match self.retags.iter().find(|pending| &pending.from == tag) {
                Some(pending) => pending.to.clone(),
                None => Some(tag.clone()),
            };
            if let Some(now) = now
                && !seen.contains(&now)
            {
                seen.push(now);
            }
        }
        seen
    }

    #[must_use]
    pub fn tag_hues(&self) -> Vec<TagHue> {
        let mut hues: Vec<TagHue> = Vec::new();
        for entry in &self.tag_colours() {
            let (Some(tag), Some(hue)) = (
                Tag::new(&entry.name),
                entry.hue.as_ref().and_then(Number::as_f64),
            ) else {
                continue;
            };
            if !hues.iter().any(|known| known.tag == tag) {
                hues.push(TagHue { tag, hue });
            }
        }
        hues
    }

    #[must_use]
    pub fn section_entries(&self) -> &[SectionEntry] {
        self.sections.as_deref().unwrap_or_default()
    }

    pub fn forget_former_paths(&mut self) {
        self.former_paths.clear();
        for entry in self.sections.iter_mut().flatten() {
            entry.former_paths.clear();
        }
    }

    pub fn add_section(
        &mut self,
        id: &SectionId,
        name: &str,
        parent: Option<&SectionId>,
        note: &str,
        hue: Option<f64>,
    ) -> Result<(), Invalid> {
        let name = text::single_spaced(name);
        if section_name(&name).is_empty() {
            return Err(Invalid::EmptySectionName);
        }
        let parent = parent.map(SectionId::as_str);
        let taken = self.section_entries().iter().any(|entry| {
            entry.parent.as_deref() == parent && same_section_name(&entry.name, &name)
        });
        if taken {
            return Err(Invalid::SectionNameTaken { name });
        }
        let hue = match hue {
            Some(hue) => Some(written_hue(hue).ok_or(Invalid::HueOutOfRange)?),
            None => None,
        };
        self.sections.get_or_insert_default().push(SectionEntry {
            id: id.as_str().to_owned(),
            name,
            parent: parent.map(str::to_owned),
            note: text::trim(note).to_owned(),
            hue,
            layout: None,
            next: None,
            former_paths: Vec::new(),
            extra: Map::new(),
        });
        self.version = self.version.max(CONFIG_VERSION);
        Ok(())
    }
}
