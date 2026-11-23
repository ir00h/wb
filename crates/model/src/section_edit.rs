use alloc::borrow::ToOwned;
use alloc::string::{String, ToString};
use alloc::vec;
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};

use crate::config::{BoardConfig, SectionEntry};
use crate::edit::{Refused, StaleBase};
use crate::error::Invalid;
use crate::id::{NoteId, SectionId};
use crate::section_path::{SectionPath, same_section_name, section_name};
use crate::sections::{SectionRef, SectionTree};
use crate::text;
use crate::wire::Change;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum SectionChange {
    Rename {
        section: SectionId,
        name: Change<String>,
    },
    Move {
        section: SectionId,
        parent: Change<Option<SectionId>>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct MovedNote {
    pub note: NoteId,
    pub from: SectionPath,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Removal {
    pub removed: Vec<SectionId>,
}

fn missing(id: &SectionId) -> Refused {
    Refused::NoSection(SectionRef::Id { id: id.clone() })
}

fn entry_of<'c>(config: &'c BoardConfig, id: &SectionId) -> Option<&'c SectionEntry> {
    config
        .section_entries()
        .iter()
        .find(|entry| entry.id == id.as_str())
}

fn entry_mut<'c>(
    config: &'c mut BoardConfig,
    id: &SectionId,
) -> Result<&'c mut SectionEntry, Refused> {
    config
        .sections
        .get_or_insert_default()
        .iter_mut()
        .find(|entry| entry.id == id.as_str())
        .ok_or_else(|| missing(id))
}

fn path_text(sections: &SectionTree, id: &SectionId) -> String {
    sections
        .path_of(id)
        .map(|path| path.to_string())
        .unwrap_or_default()
}

fn existing(sections: &SectionTree, id: &SectionId) -> Result<(), Refused> {
    if sections.contains(id) {
        Ok(())
    } else {
        Err(missing(id))
    }
}

#[must_use]
pub fn inside(sections: &SectionTree, id: &SectionId) -> Vec<SectionId> {
    let mut found = Vec::new();
    let mut stack = vec![id.clone()];
    while let Some(at) = stack.pop() {
        stack.extend(sections.children_of(&at).into_iter().rev());
        found.push(at);
    }
    found
}

fn refuse_a_taken_name(
    config: &BoardConfig,
    id: &SectionId,
    parent: Option<&SectionId>,
    name: &str,
) -> Result<(), Refused> {
    let taken = config.section_entries().iter().any(|entry| {
        entry.id != id.as_str()
            && entry.parent.as_deref() == parent.map(SectionId::as_str)
            && same_section_name(&entry.name, name)
    });
    if taken {
        return Err(Invalid::SectionNameTaken {
            name: name.to_owned(),
        }
        .into());
    }
    Ok(())
}

fn remember(former: &mut Vec<String>, path: String) {
    let written = |text: &String| SectionPath::parse(text).map(|path| path.to_string());
    if !former.iter().any(|kept| written(kept) == written(&path)) {
        former.push(path);
    }
}

fn keep_the_former_path(config: &mut BoardConfig, id: &SectionId, before: String) {
    let now = path_text(&SectionTree::from_config(config), id);
    if now != before
        && let Ok(entry) = entry_mut(config, id)
    {
        remember(&mut entry.former_paths, before);
    }
}

fn rename(config: &mut BoardConfig, id: &SectionId, name: &Change<String>) -> Result<(), Refused> {
    let sections = SectionTree::from_config(config);
    existing(&sections, id)?;
    let wanted = text::single_spaced(&name.to);
    if section_name(&wanted).is_empty() {
        return Err(Invalid::EmptySectionName.into());
    }
    let entry = entry_of(config, id).ok_or_else(|| missing(id))?;
    if name
        .base
        .as_ref()
        .is_some_and(|base| text::single_spaced(base) != entry.name)
    {
        return Err(StaleBase::Section.into());
    }
    refuse_a_taken_name(config, id, sections.parent_of(id), &wanted)?;
    let before = path_text(&sections, id);
    entry_mut(config, id)?.name = wanted;
    keep_the_former_path(config, id, before);
    Ok(())
}

fn move_into(
    config: &mut BoardConfig,
    id: &SectionId,
    parent: &Change<Option<SectionId>>,
) -> Result<(), Refused> {
    let sections = SectionTree::from_config(config);
    existing(&sections, id)?;
    if let Some(to) = &parent.to {
        existing(&sections, to)?;
        if inside(&sections, id).contains(to) {
            return Err(Invalid::MoveIntoItself {
                path: path_text(&sections, id),
            }
            .into());
        }
    }
    if parent
        .base
        .as_ref()
        .is_some_and(|base| base.as_ref() != sections.parent_of(id))
    {
        return Err(StaleBase::Section.into());
    }
    let name = entry_of(config, id)
        .ok_or_else(|| missing(id))?
        .name
        .clone();
    refuse_a_taken_name(config, id, parent.to.as_ref(), &name)?;
    let before = path_text(&sections, id);
    entry_mut(config, id)?.parent = parent.to.as_ref().map(|to| to.as_str().to_owned());
    keep_the_former_path(config, id, before);
    Ok(())
}

pub fn change_sections(
    config: &mut BoardConfig,
    change: &SectionChange,
) -> Result<Removal, Refused> {
    match change {
        SectionChange::Rename { section, name } => rename(config, section, name)?,
        SectionChange::Move { section, parent } => move_into(config, section, parent)?,
    }
    Ok(Removal::default())
}

#[must_use]
pub fn section_inverse(
    change: &SectionChange,
    before: &BoardConfig,
    after: &BoardConfig,
    _moved: &[MovedNote],
) -> Option<SectionChange> {
    match change {
        SectionChange::Rename { section, .. } => Some(SectionChange::Rename {
            section: section.clone(),
            name: Change {
                base: Some(entry_of(after, section)?.name.clone()),
                to: entry_of(before, section)?.name.clone(),
            },
        }),
        SectionChange::Move { section, .. } => {
            let parent =
                |config: &BoardConfig| SectionTree::from_config(config).parent_of(section).cloned();
            entry_of(after, section)?;
            Some(SectionChange::Move {
                section: section.clone(),
                parent: Change {
                    base: Some(parent(after)),
                    to: parent(before),
                },
            })
        }
    }
}
