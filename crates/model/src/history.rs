use alloc::borrow::ToOwned;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec;
use alloc::vec::Vec;
use core::fmt;

pub const HISTORY_FOLDER: &str = ".history";
pub const IDLE_MS: f64 = 10.0 * 60.0 * 1000.0;
const LABEL_PREFIX: char = 'v';
const AGENT_PREFIX: &str = "agent:";

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct VersionId(String);

impl VersionId {
    #[must_use]
    pub fn new(id: String) -> VersionId {
        VersionId(id)
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for VersionId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Author {
    App,
    Wb,
    Outside,
    Agent(String),
    Other(String),
}

impl From<String> for Author {
    fn from(written: String) -> Author {
        match written.as_str() {
            "app" => Author::App,
            "wb" => Author::Wb,
            "outside" => Author::Outside,
            _ => match written.strip_prefix(AGENT_PREFIX) {
                Some(name) => Author::Agent(name.to_owned()),
                None => Author::Other(written),
            },
        }
    }
}

impl fmt::Display for Author {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Author::App => formatter.write_str("app"),
            Author::Wb => formatter.write_str("wb"),
            Author::Outside => formatter.write_str("outside"),
            Author::Agent(name) => write!(formatter, "{AGENT_PREFIX}{name}"),
            Author::Other(written) => formatter.write_str(written),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Version {
    pub id: VersionId,
    pub parents: Vec<VersionId>,
    pub hash: String,
    pub at: f64,
    pub author: Author,
    pub sealed: bool,
    pub copied_from: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Version(Version),
    Seal {
        seal: VersionId,
        at: f64,
    },
    Head {
        head: VersionId,
        at: f64,
        author: Author,
    },
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct History {
    versions: Vec<Version>,
    head: Option<VersionId>,
    created: Option<f64>,
    last: Option<Event>,
}

impl History {
    #[must_use]
    pub fn read(events: impl IntoIterator<Item = Event>, head_file: Option<&str>) -> History {
        let mut history = History::default();
        for event in events {
            history.take(event);
        }
        if let Some(named) = head_file.map(str::trim)
            && let Some(version) = history.by_id(named)
        {
            history.head = Some(version.id.clone());
        }
        history
    }

    pub fn take(&mut self, event: Event) {
        match &event {
            Event::Version(version) => {
                self.created.get_or_insert(version.at);
                match self
                    .versions
                    .iter_mut()
                    .find(|known| known.id == version.id)
                {
                    Some(known) => {
                        known.hash.clone_from(&version.hash);
                        known.at = version.at;
                        known.author = version.author.clone();
                        known.sealed |= version.sealed;
                    }
                    None => self.versions.push(version.clone()),
                }
                self.head = Some(version.id.clone());
            }
            Event::Seal { seal, .. } => {
                if let Some(known) = self.versions.iter_mut().find(|known| known.id == *seal) {
                    known.sealed = true;
                }
            }
            Event::Head { head, .. } => {
                if self.by_id(head.as_str()).is_some() {
                    self.head = Some(head.clone());
                }
            }
        }
        self.last = Some(event);
    }

    #[must_use]
    pub fn versions(&self) -> &[Version] {
        &self.versions
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.versions.is_empty()
    }

    #[must_use]
    pub fn head(&self) -> Option<&Version> {
        self.head
            .as_ref()
            .and_then(|head| self.by_id(head.as_str()))
    }

    #[must_use]
    pub fn head_label(&self) -> Option<String> {
        self.head.as_ref().map(|head| self.label(head))
    }

    #[must_use]
    pub fn created(&self) -> Option<f64> {
        self.created
    }

    fn by_id(&self, id: &str) -> Option<&Version> {
        self.versions
            .iter()
            .find(|version| version.id.as_str() == id)
    }

    #[must_use]
    pub fn find(&self, key: &str) -> Option<&Version> {
        self.by_id(key).or_else(|| {
            let place = key.strip_prefix(LABEL_PREFIX)?.parse::<usize>().ok()?;
            if format!("{LABEL_PREFIX}{place}") != key {
                return None;
            }
            self.versions.get(place.checked_sub(1)?)
        })
    }

    #[must_use]
    pub fn label(&self, id: &VersionId) -> String {
        self.versions
            .iter()
            .position(|version| version.id == *id)
            .map_or_else(
                || id.to_string(),
                |place| format!("{LABEL_PREFIX}{}", place + 1),
            )
    }

    #[must_use]
    pub fn says(&self, hash: &str) -> bool {
        self.head().is_some_and(|head| head.hash == hash)
    }

    #[must_use]
    pub fn record(
        &self,
        hash: &str,
        author: &Author,
        at: f64,
        fresh: VersionId,
    ) -> Option<Version> {
        if self.says(hash) {
            return None;
        }
        let head = self.head();
        if let Some(head) = head.filter(|head| self.amends(head, author, at)) {
            return Some(Version {
                hash: hash.to_owned(),
                at,
                ..head.clone()
            });
        }
        Some(Version {
            id: fresh,
            parents: head.map(|head| vec![head.id.clone()]).unwrap_or_default(),
            hash: hash.to_owned(),
            at,
            author: author.clone(),
            sealed: *author != Author::App,
            copied_from: None,
        })
    }

    fn amends(&self, head: &Version, author: &Author, at: f64) -> bool {
        let head_is_the_newest_event =
            matches!(&self.last, Some(Event::Version(last)) if last.id == head.id);
        head_is_the_newest_event
            && !head.sealed
            && *author == Author::App
            && head.author == Author::App
            && at - head.at < IDLE_MS
    }
}
