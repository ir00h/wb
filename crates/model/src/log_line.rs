use alloc::borrow::ToOwned;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec;
use alloc::vec::Vec;

use serde_json::{Map, Value};

use crate::history::{Author, Event, Version, VersionId};

const ID: &str = "id";
const PARENTS: &str = "parents";
const HASH: &str = "hash";
const AT: &str = "at";
const AUTHOR: &str = "author";
const SEALED: &str = "sealed";
const COPIED_FROM: &str = "copiedFrom";
const SEAL: &str = "seal";
const HEAD: &str = "head";

pub fn write(event: &Event) -> String {
    let fields: Vec<(&str, Value)> = match event {
        Event::Version(version) => {
            let mut fields = vec![
                (ID, Value::from(version.id.as_str())),
                (
                    PARENTS,
                    Value::from(
                        version
                            .parents
                            .iter()
                            .map(VersionId::as_str)
                            .collect::<Vec<_>>(),
                    ),
                ),
                (HASH, Value::from(version.hash.as_str())),
                (AT, Value::from(version.at)),
                (AUTHOR, Value::from(version.author.to_string())),
                (SEALED, Value::from(version.sealed)),
            ];
            if let Some(copied_from) = &version.copied_from {
                fields.push((COPIED_FROM, Value::from(copied_from.as_str())));
            }
            fields
        }
        Event::Seal { seal, at } => {
            vec![(SEAL, Value::from(seal.as_str())), (AT, Value::from(*at))]
        }
        Event::Head { head, at, author } => vec![
            (HEAD, Value::from(head.as_str())),
            (AT, Value::from(*at)),
            (AUTHOR, Value::from(author.to_string())),
        ],
    };
    let members: Vec<String> = fields
        .into_iter()
        .map(|(key, value)| format!("{}:{value}", Value::from(key)))
        .collect();
    format!("{{{}}}\n", members.join(","))
}

pub fn read(line: &str) -> Option<Event> {
    let Ok(Value::Object(fields)) = serde_json::from_str::<Value>(line) else {
        return None;
    };
    version(&fields)
        .map(Event::Version)
        .or_else(|| {
            Some(Event::Seal {
                seal: id(&fields, SEAL)?,
                at: fields.get(AT)?.as_f64()?,
            })
        })
        .or_else(|| {
            Some(Event::Head {
                head: id(&fields, HEAD)?,
                at: fields.get(AT)?.as_f64()?,
                author: author(&fields)?,
            })
        })
}

fn version(fields: &Map<String, Value>) -> Option<Version> {
    let parents = match fields.get(PARENTS) {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(parents)) => parents
            .iter()
            .map(|parent| parent.as_str().map(|text| VersionId::new(text.to_owned())))
            .collect::<Option<Vec<_>>>()?,
        Some(_) => return None,
    };
    Some(Version {
        id: id(fields, ID)?,
        parents,
        hash: fields.get(HASH)?.as_str()?.to_owned(),
        at: fields.get(AT)?.as_f64()?,
        author: author(fields)?,
        sealed: match fields.get(SEALED) {
            None | Some(Value::Null) => false,
            Some(sealed) => sealed.as_bool()?,
        },
        copied_from: match fields.get(COPIED_FROM) {
            None | Some(Value::Null) => None,
            Some(copied) => Some(copied.as_str()?.to_owned()),
        },
    })
}

fn id(fields: &Map<String, Value>, key: &str) -> Option<VersionId> {
    Some(VersionId::new(fields.get(key)?.as_str()?.to_owned()))
}

fn author(fields: &Map<String, Value>) -> Option<Author> {
    Some(Author::from(fields.get(AUTHOR)?.as_str()?.to_owned()))
}

#[cfg(test)]
mod tests {
    use super::{read, write};
    use crate::history::{Author, Event, Version, VersionId};

    const FIRST: &str = "1a1feaa3cc7-54cba466";
    const WRITTEN: &str = "{\"id\":\"1a1feaa3cc7-54cba466\",\"parents\":[],\"hash\":\"a1518e169b0fd828d1d62af820ba18b845ebe211ed906997311d6e052b86cfc5\",\"at\":1795273931975.0,\"author\":\"wb\",\"sealed\":true}\n";

    fn first() -> Version {
        Version {
            id: VersionId::new(FIRST.to_owned()),
            parents: Vec::new(),
            hash: "a1518e169b0fd828d1d62af820ba18b845ebe211ed906997311d6e052b86cfc5".to_owned(),
            at: 1_795_273_931_975.0,
            author: Author::Wb,
            sealed: true,
            copied_from: None,
        }
    }

    #[test]
    fn a_line_is_written_as_the_format_has_it_and_reads_back() {
        let version = Event::Version(first());
        assert_eq!(write(&version), WRITTEN);
        assert_eq!(read(WRITTEN.trim_end()), Some(version));
        let head = Event::Head {
            head: VersionId::new(FIRST.to_owned()),
            at: 2.0,
            author: Author::Agent("planner".to_owned()),
        };
        assert_eq!(
            write(&head),
            "{\"head\":\"1a1feaa3cc7-54cba466\",\"at\":2.0,\"author\":\"agent:planner\"}\n"
        );
        assert_eq!(read(write(&head).trim_end()), Some(head));
        let seal = Event::Seal {
            seal: VersionId::new(FIRST.to_owned()),
            at: 3.0,
        };
        assert_eq!(
            write(&seal),
            "{\"seal\":\"1a1feaa3cc7-54cba466\",\"at\":3.0}\n"
        );
        assert_eq!(read(write(&seal).trim_end()), Some(seal));
    }

    #[test]
    fn a_copy_names_where_it_came_from_and_whole_milliseconds_read_too() {
        let copy = Event::Version(Version {
            copied_from: Some("garden#n3@1a1feaa3cc7-54cba466".to_owned()),
            ..first()
        });
        assert!(write(&copy).ends_with(",\"copiedFrom\":\"garden#n3@1a1feaa3cc7-54cba466\"}\n"));
        assert_eq!(read(write(&copy).trim_end()), Some(copy));
        assert_eq!(
            read(
                "{\"id\":\"1a1feaa3cc7-54cba466\",\"hash\":\"a1518e169b0fd828d1d62af820ba18b845ebe211ed906997311d6e052b86cfc5\",\"at\":1795273931975,\"author\":\"wb\",\"sealed\":true}"
            ),
            Some(Event::Version(first()))
        );
    }

    #[test]
    fn a_torn_or_unknown_line_reads_as_nothing() {
        for line in [
            "{\"id\":\"1a1f",
            "{\"note\":\"something else\"}",
            "[1, 2]",
            "{\"id\":\"x\",\"hash\":\"y\",\"at\":\"soon\",\"author\":\"wb\"}",
        ] {
            assert_eq!(read(line), None, "{line}");
        }
    }
}
