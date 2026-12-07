use alloc::borrow::ToOwned;
use alloc::collections::VecDeque;
use alloc::string::{String, ToString};
use alloc::vec;
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};

use crate::history::{Author, History, Version, VersionId};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct NoteVersion {
    pub id: String,
    pub v: String,
    pub parents: Vec<String>,
    pub hash: String,
    pub at: f64,
    pub author: String,
    pub sealed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub copied_from: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(rename = "NoteHistory"))]
pub struct ShownHistory {
    pub head: Option<String>,
    pub created: Option<f64>,
    pub versions: Vec<NoteVersion>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MergeRefusal {
    NoVersion(String),
    OneVersion(String),
}

impl History {
    #[must_use]
    pub fn shown(&self) -> ShownHistory {
        ShownHistory {
            head: self.head_label(),
            created: self.created(),
            versions: self
                .versions()
                .iter()
                .map(|version| NoteVersion {
                    id: version.id.to_string(),
                    v: self.label(&version.id),
                    parents: version
                        .parents
                        .iter()
                        .map(|parent| self.label(parent))
                        .collect(),
                    hash: version.hash.clone(),
                    at: version.at,
                    author: version.author.to_string(),
                    sealed: version.sealed,
                    copied_from: version.copied_from.clone(),
                })
                .collect(),
        }
    }

    #[must_use]
    pub fn unsealed_head(&self) -> Option<&Version> {
        self.head().filter(|head| !head.sealed)
    }

    fn ancestors(&self, key: &str) -> Vec<&Version> {
        let mut found: Vec<&Version> = Vec::new();
        let mut queue: VecDeque<&Version> = self.find(key).into_iter().collect();
        while let Some(version) = queue.pop_front() {
            if found.iter().any(|seen| seen.id == version.id) {
                continue;
            }
            found.push(version);
            queue.extend(
                version
                    .parents
                    .iter()
                    .filter_map(|parent| self.find(parent.as_str())),
            );
        }
        found
    }

    #[must_use]
    pub fn common_ancestor(&self, a: &str, b: &str) -> Option<&Version> {
        let of_a = self.ancestors(a);
        self.ancestors(b)
            .into_iter()
            .find(|version| of_a.iter().any(|other| other.id == version.id))
    }

    pub fn two_versions(&self, a: &str, b: &str) -> Result<(&Version, &Version), MergeRefusal> {
        let side = |key: &str| {
            self.find(key)
                .ok_or_else(|| MergeRefusal::NoVersion(key.to_owned()))
        };
        let (ours, theirs) = (side(a)?, side(b)?);
        if ours.id == theirs.id {
            return Err(MergeRefusal::OneVersion(self.label(&ours.id)));
        }
        Ok((ours, theirs))
    }

    pub fn merge_of(
        &self,
        a: &str,
        b: &str,
        hash: &str,
        author: &Author,
        at: f64,
        fresh: VersionId,
    ) -> Result<Version, MergeRefusal> {
        let (ours, theirs) = self.two_versions(a, b)?;
        Ok(Version {
            id: fresh,
            parents: vec![ours.id.clone(), theirs.id.clone()],
            hash: hash.to_owned(),
            at,
            author: author.clone(),
            sealed: true,
            copied_from: None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::Event;

    fn version(id: &str, parents: &[&str], author: Author, sealed: bool) -> Event {
        Event::Version(Version {
            id: VersionId::new(id.to_owned()),
            parents: parents
                .iter()
                .map(|parent| VersionId::new((*parent).to_owned()))
                .collect(),
            hash: alloc::format!("hash-{id}"),
            at: 10.0,
            author,
            sealed,
            copied_from: None,
        })
    }

    fn branched() -> History {
        History::read(
            [
                version("a1", &[], Author::Wb, true),
                version("b2", &["a1"], Author::Wb, true),
                version("c3", &["b2"], Author::Wb, true),
                version("d4", &["b2"], Author::App, false),
            ],
            None,
        )
    }

    #[test]
    fn the_shown_history_names_heads_and_parents_by_label() {
        let shown = branched().shown();
        assert_eq!(shown.head.as_deref(), Some("v4"));
        assert_eq!(shown.created, Some(10.0));
        let last = &shown.versions[3];
        assert_eq!((last.v.as_str(), last.id.as_str()), ("v4", "d4"));
        assert_eq!(last.parents, ["v2"]);
        assert_eq!(last.author, "app");
        let written = serde_json::to_value(last).expect("json");
        assert_eq!(
            written,
            serde_json::json!({
                "id": "d4", "v": "v4", "parents": ["v2"], "hash": "hash-d4",
                "at": 10.0, "author": "app", "sealed": false
            })
        );
    }

    #[test]
    fn the_common_ancestor_is_the_nearest_version_both_were_made_from() {
        let history = branched();
        assert_eq!(
            history.common_ancestor("v3", "v4").map(|v| v.id.as_str()),
            Some("b2")
        );
        assert_eq!(
            history.common_ancestor("v2", "v4").map(|v| v.id.as_str()),
            Some("b2")
        );
        let apart = History::read(
            [
                version("a1", &[], Author::Wb, true),
                version("z9", &[], Author::Wb, true),
            ],
            None,
        );
        assert_eq!(apart.common_ancestor("v1", "v2"), None);
    }

    #[test]
    fn a_merge_has_both_versions_as_parents_and_is_sealed() {
        let history = branched();
        let merged = history
            .merge_of(
                "v3",
                "v4",
                "h",
                &Author::App,
                20.0,
                VersionId::new("e5".to_owned()),
            )
            .expect("a merge");
        assert_eq!(
            merged.parents,
            [
                VersionId::new("c3".to_owned()),
                VersionId::new("d4".to_owned())
            ]
        );
        assert!(merged.sealed);
        assert_eq!(
            history.merge_of(
                "v3",
                "c3",
                "h",
                &Author::App,
                1.0,
                VersionId::new("x".to_owned())
            ),
            Err(MergeRefusal::OneVersion("v3".to_owned()))
        );
        assert_eq!(
            history.two_versions("v3", "v9").map(|_| ()),
            Err(MergeRefusal::NoVersion("v9".to_owned()))
        );
    }

    #[test]
    fn only_an_unsealed_head_is_left_to_seal() {
        assert_eq!(
            branched().unsealed_head().map(|v| v.id.as_str()),
            Some("d4")
        );
        let sealed = History::read([version("a1", &[], Author::App, true)], None);
        assert_eq!(sealed.unsealed_head(), None);
    }
}
