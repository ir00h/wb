use alloc::string::{String, ToString};
use alloc::vec::Vec;
use core::fmt;

use serde::{Deserialize, Serialize};

use crate::config::BoardConfig;
use crate::id::SectionId;
use crate::section_path::{SectionPath, same_section_name};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct SectionNode {
    pub id: SectionId,
    pub name: String,
    pub note: String,
    pub hue: Option<f64>,
    pub children: Vec<SectionNode>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum SectionRef {
    Id { id: SectionId },
    Path { path: SectionPath },
}

impl fmt::Display for SectionRef {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SectionRef::Id { id } => write!(formatter, "with the id `{id}`"),
            SectionRef::Path { path } => write!(formatter, "at `{path}`"),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Section {
    pub(crate) id: SectionId,
    pub(crate) name: String,
    pub(crate) note: String,
    pub(crate) parent: Option<SectionId>,
    pub(crate) hue: Option<f64>,
    pub(crate) former: Vec<SectionPath>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Placed {
    Current(SectionId),
    Former(SectionId),
    Dropped,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Follow {
    Section(SectionPath),
    NoSection,
}

impl Follow {
    #[must_use]
    pub fn path(self) -> Option<SectionPath> {
        match self {
            Follow::Section(path) => Some(path),
            Follow::NoSection => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct SectionTree {
    sections: Vec<Section>,
    dropped: Vec<SectionPath>,
}

fn paths(written: &[String]) -> Vec<SectionPath> {
    written
        .iter()
        .filter_map(|path| SectionPath::parse(path))
        .collect()
}

fn starts_with(names: &[String], prefix: &[String]) -> bool {
    names.len() >= prefix.len()
        && names
            .iter()
            .zip(prefix)
            .all(|(name, wanted)| same_section_name(name, wanted))
}

impl SectionTree {
    #[must_use]
    pub fn from_config(config: &BoardConfig) -> SectionTree {
        let mut listed: Vec<Section> = Vec::new();
        for entry in config.section_entries() {
            let Ok(id) = SectionId::parse(&entry.id) else {
                continue;
            };
            if listed.iter().any(|section| section.id == id) {
                continue;
            }
            listed.push(Section {
                id,
                name: entry.name.clone(),
                note: entry.note.clone(),
                parent: entry
                    .parent
                    .as_deref()
                    .and_then(|parent| SectionId::parse(parent).ok()),
                hue: entry.hue.as_ref().and_then(serde_json::Number::as_f64),
                former: paths(&entry.former_paths),
            });
        }
        let parents: Vec<Option<SectionId>> = listed
            .iter()
            .map(|section| parent_outside_loops(&listed, section))
            .collect();
        for (section, parent) in listed.iter_mut().zip(parents) {
            section.parent = parent;
        }
        SectionTree {
            sections: listed,
            dropped: paths(&config.former_paths),
        }
    }

    #[must_use]
    pub fn contains(&self, id: &SectionId) -> bool {
        self.get(id).is_some()
    }

    #[must_use]
    pub fn of_note_line(&self, path: &SectionPath) -> Option<&SectionId> {
        match self.place(path) {
            Placed::Current(id) | Placed::Former(id) => self.get(&id).map(|section| &section.id),
            Placed::Dropped | Placed::Unknown => None,
        }
    }

    #[must_use]
    pub fn place(&self, path: &SectionPath) -> Placed {
        if let Some(id) = self.by_current_names(path.names()) {
            return Placed::Current(id.clone());
        }
        let mut names = path.names().to_vec();
        for _ in 0..=self.former_paths() {
            let Some((followed, length)) = self.longest_former_prefix(&names) else {
                return Placed::Unknown;
            };
            let Some(section) = followed else {
                return Placed::Dropped;
            };
            let mut now: Vec<String> = self
                .path_of(section)
                .map(|path| path.names().to_vec())
                .unwrap_or_default();
            now.extend_from_slice(&names[length..]);
            if let Some(id) = self.by_current_names(&now) {
                return Placed::Former(id.clone());
            }
            names = now;
        }
        Placed::Unknown
    }

    #[must_use]
    pub fn seen(&self, path: Option<&SectionPath>) -> Option<SectionPath> {
        let path = path?;
        match self.place(path) {
            Placed::Former(id) => self.path_of(&id),
            Placed::Dropped => None,
            Placed::Current(_) | Placed::Unknown => Some(path.clone()),
        }
    }

    #[must_use]
    pub fn to_follow(&self, path: &SectionPath) -> Option<Follow> {
        match self.place(path) {
            Placed::Former(id) => self.path_of(&id).map(Follow::Section),
            Placed::Dropped => Some(Follow::NoSection),
            Placed::Current(id) => {
                let now = self.path_of(&id)?;
                let respelled = now.to_string() != path.to_string()
                    && self.longest_former_prefix(path.names()).is_some();
                respelled.then_some(Follow::Section(now))
            }
            Placed::Unknown => None,
        }
    }

    #[must_use]
    pub fn parent_of(&self, id: &SectionId) -> Option<&SectionId> {
        self.get(id)?.parent.as_ref()
    }

    #[must_use]
    pub fn children_of(&self, id: &SectionId) -> Vec<SectionId> {
        self.children(Some(id))
            .map(|section| section.id.clone())
            .collect()
    }

    #[must_use]
    pub fn path_a_former_list_holds(&self, after: &SectionTree) -> Option<SectionPath> {
        after.sections.iter().find_map(|section| {
            let now = after.path_of(&section.id)?;
            let placed_anew =
                self.path_of(&section.id).map(|path| path.to_string()) != Some(now.to_string());
            (placed_anew && self.holds_as_former(&now)).then_some(now)
        })
    }

    fn holds_as_former(&self, path: &SectionPath) -> bool {
        self.sections
            .iter()
            .flat_map(|section| &section.former)
            .chain(&self.dropped)
            .any(|former| starts_with(path.names(), former.names()))
    }

    #[must_use]
    pub fn has_former_paths(&self) -> bool {
        self.former_paths() > 0
    }

    fn former_paths(&self) -> usize {
        self.dropped.len()
            + self
                .sections
                .iter()
                .map(|section| section.former.len())
                .sum::<usize>()
    }

    fn longest_former_prefix(&self, names: &[String]) -> Option<(Option<&SectionId>, usize)> {
        let of_sections = self.sections.iter().flat_map(|section| {
            section
                .former
                .iter()
                .map(move |former| (Some(&section.id), former))
        });
        let dropped = self.dropped.iter().map(|former| (None, former));
        of_sections
            .chain(dropped)
            .filter(|(_, former)| starts_with(names, former.names()))
            .map(|(section, former)| (section, former.names().len()))
            .fold(None, |longest, candidate| match longest {
                Some((_, length)) if length >= candidate.1 => longest,
                _ => Some(candidate),
            })
    }

    fn by_current_names(&self, names: &[String]) -> Option<&SectionId> {
        let mut at = None;
        for name in names {
            at = Some(self.child_named(at, name)?);
        }
        at
    }

    #[must_use]
    pub fn current_ref(&self, reference: &SectionRef) -> Option<&SectionId> {
        match reference {
            SectionRef::Id { id } => self.by_id(id),
            SectionRef::Path { path } => self.by_current_names(path.names()),
        }
    }

    #[must_use]
    pub fn current(&self, text: &str) -> Option<&SectionId> {
        self.by_id_text(text)
            .or_else(|| self.by_current_names(SectionPath::parse(text)?.names()))
    }

    #[must_use]
    pub fn of_note_text(&self, text: &str) -> Option<&SectionId> {
        self.by_id_text(text)
            .or_else(|| self.of_note_line(&SectionPath::parse(text)?))
    }

    fn by_id(&self, id: &SectionId) -> Option<&SectionId> {
        self.get(id).map(|section| &section.id)
    }

    fn by_id_text(&self, text: &str) -> Option<&SectionId> {
        self.by_id(&SectionId::parse(crate::text::trim(text)).ok()?)
    }

    #[must_use]
    pub fn path_of(&self, id: &SectionId) -> Option<SectionPath> {
        let mut names = Vec::new();
        let mut at = self.get(id);
        while let Some(section) = at {
            names.insert(0, section.name.as_str());
            at = section.parent.as_ref().and_then(|parent| self.get(parent));
        }
        SectionPath::from_names(&names)
    }

    #[must_use]
    pub fn nodes(&self) -> Vec<SectionNode> {
        self.nodes_inside(None)
    }

    fn nodes_inside(&self, parent: Option<&SectionId>) -> Vec<SectionNode> {
        self.children(parent)
            .map(|section| SectionNode {
                id: section.id.clone(),
                name: section.name.clone(),
                note: section.note.clone(),
                hue: section.hue,
                children: self.nodes_inside(Some(&section.id)),
            })
            .collect()
    }

    pub(crate) fn section(&self, id: &SectionId) -> Option<&Section> {
        self.sections.iter().find(|section| &section.id == id)
    }

    fn get(&self, id: &SectionId) -> Option<&Section> {
        self.section(id)
    }

    fn children<'tree, 'parent>(
        &'tree self,
        parent: Option<&'parent SectionId>,
    ) -> impl Iterator<Item = &'tree Section> + use<'tree, 'parent> {
        self.sections
            .iter()
            .filter(move |section| section.parent.as_ref() == parent)
    }

    fn child_named(&self, parent: Option<&SectionId>, name: &str) -> Option<&SectionId> {
        self.children(parent)
            .find(|section| same_section_name(&section.name, name))
            .map(|section| &section.id)
    }
}

fn parent_outside_loops(listed: &[Section], section: &Section) -> Option<SectionId> {
    let listed_parent = |of: &Section| {
        of.parent
            .as_ref()
            .and_then(|parent| listed.iter().find(|other| &other.id == parent))
    };
    let parent = listed_parent(section)?;
    let mut above = Some(parent);
    for _ in 0..listed.len() {
        match above {
            Some(ancestor) if ancestor.id == section.id => return None,
            Some(ancestor) => above = listed_parent(ancestor),
            None => break,
        }
    }
    Some(parent.id.clone())
}
