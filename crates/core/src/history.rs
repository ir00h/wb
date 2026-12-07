use std::fs::{self, File, OpenOptions};
use std::hash::{BuildHasher, RandomState};
use std::io::{self, ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use wb_model::{
    Author, Error, Event, HISTORY_FOLDER, History, NoteId, Version, VersionId, log_line, sha256_hex,
};

use crate::failure::io_failure;
use crate::lock::{Held, LockKey};

const LOG_FILE: &str = "log.jsonl";
const HEAD_FILE: &str = "HEAD";
const OBJECTS_FOLDER: &str = "objects";
const OBJECT_EXTENSION: &str = "md";
const TEMPORARY_EXTENSION: &str = "tmp-write";
const VERSION_ID_TIME_DIGITS: usize = 11;
const VERSION_ID_RANDOM_MASK: u64 = 0xffff_ffff;
const TEMPORARY_RANDOM_MASK: u64 = 0xffff_ffff_ffff;
const MILLISECONDS_PER_SECOND: f64 = 1000.0;

#[derive(Debug, Clone, Copy)]
pub struct Moment(Duration);

impl Moment {
    pub fn now() -> Moment {
        Moment(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default(),
        )
    }

    pub fn birth_of(path: &Path) -> Option<Moment> {
        let made = fs::metadata(path).ok()?.created().ok()?;
        Some(Moment(made.duration_since(UNIX_EPOCH).ok()?))
    }

    pub fn at(self) -> f64 {
        (self.0.as_secs_f64() * MILLISECONDS_PER_SECOND).floor()
    }

    pub(crate) fn millis(self) -> u64 {
        u64::try_from(self.0.as_millis()).unwrap_or(u64::MAX)
    }
}

fn random_bits() -> u64 {
    RandomState::new().hash_one(std::process::id())
}

pub(crate) fn new_version_id(moment: Moment) -> VersionId {
    VersionId::new(format!(
        "{:0width$x}-{:08x}",
        moment.millis(),
        random_bits() & VERSION_ID_RANDOM_MASK,
        width = VERSION_ID_TIME_DIGITS
    ))
}

pub struct NoteHistory {
    note: NoteId,
    folder: PathBuf,
}

impl NoteHistory {
    pub fn of(board: &Path, note: &NoteId) -> NoteHistory {
        NoteHistory {
            note: note.clone(),
            folder: board.join(HISTORY_FOLDER).join(note.as_str()),
        }
    }

    pub fn read(&self) -> Result<History, Error> {
        let path = self.folder.join(LOG_FILE);
        #[cfg(test)]
        crate::replace::hook::run(crate::replace::hook::Moment::TheLogRead, &path);
        let log = read_if_there(&path)?;
        let head = read_if_there(&self.folder.join(HEAD_FILE))?;
        Ok(History::read(
            log.as_deref()
                .unwrap_or_default()
                .lines()
                .filter_map(log_line::read),
            head.as_deref(),
        ))
    }

    pub fn content(&self, version: &Version) -> Result<String, Error> {
        let path = self.object_path(&version.hash);
        fs::read_to_string(&path).map_err(io_failure(&path))
    }

    pub fn capture(
        &self,
        held: &Held,
        content: &str,
        born: Option<Moment>,
    ) -> Result<History, Error> {
        let history = self.read()?;
        let moment = match born {
            Some(born) if history.is_empty() => born,
            _ => Moment::now(),
        };
        self.record_onto(held, history, content, &Author::Outside, moment)
    }

    pub fn record(&self, held: &Held, content: &str, author: &Author) -> Result<History, Error> {
        self.record_after(held, self.read()?, content, author)
    }

    pub fn record_after(
        &self,
        held: &Held,
        history: History,
        content: &str,
        author: &Author,
    ) -> Result<History, Error> {
        self.record_onto(held, history, content, author, Moment::now())
    }

    pub fn record_copy(
        &self,
        held: &Held,
        content: &str,
        author: &Author,
        copied_from: Option<String>,
    ) -> Result<(), Error> {
        self.check(held)?;
        let moment = Moment::now();
        let history = self.read()?;
        let hash = sha256_hex(content.as_bytes());
        let Some(mut version) = history.record(&hash, author, moment.at(), new_version_id(moment))
        else {
            return Ok(());
        };
        version.copied_from = copied_from;
        self.store_object(&hash, content)?;
        let id = version.id.clone();
        self.append(&Event::Version(version))?;
        self.write_head(&id)
    }

    pub fn move_head(&self, held: &Held, version: &Version, author: &Author) -> Result<(), Error> {
        self.check(held)?;
        self.append(&Event::Head {
            head: version.id.clone(),
            at: Moment::now().at(),
            author: author.clone(),
        })?;
        self.write_head(&version.id)
    }

    fn record_onto(
        &self,
        held: &Held,
        mut history: History,
        content: &str,
        author: &Author,
        moment: Moment,
    ) -> Result<History, Error> {
        self.check(held)?;
        let hash = sha256_hex(content.as_bytes());
        let Some(version) = history.record(&hash, author, moment.at(), new_version_id(moment))
        else {
            return Ok(history);
        };
        self.store_object(&hash, content)?;
        let id = version.id.clone();
        let event = Event::Version(version);
        self.append(&event)?;
        self.write_head(&id)?;
        history.take(event);
        Ok(history)
    }

    pub(crate) fn check(&self, held: &Held) -> Result<(), Error> {
        if held.covers(&LockKey::Note(self.note.clone())) {
            return Ok(());
        }
        Err(io_failure(&self.folder)(io::Error::new(
            ErrorKind::PermissionDenied,
            format!(
                "this writer does not hold the lock of the note {}",
                self.note
            ),
        )))
    }

    fn object_path(&self, hash: &str) -> PathBuf {
        self.folder
            .join(OBJECTS_FOLDER)
            .join(format!("{hash}.{OBJECT_EXTENSION}"))
    }

    pub(crate) fn store_object(&self, hash: &str, content: &str) -> Result<(), Error> {
        let path = self.object_path(hash);
        if path.is_file() {
            return Ok(());
        }
        write_through_a_temporary_file(&path, content.as_bytes(), Durability::Synced)
            .map_err(io_failure(&path))
    }

    pub(crate) fn write_head(&self, id: &VersionId) -> Result<(), Error> {
        let path = self.folder.join(HEAD_FILE);
        write_through_a_temporary_file(&path, id.as_str().as_bytes(), Durability::Cached)
            .map_err(io_failure(&path))
    }

    pub(crate) fn append(&self, event: &Event) -> Result<(), Error> {
        let path = self.folder.join(LOG_FILE);
        append_line(&path, &log_line::write(event)).map_err(io_failure(&path))
    }
}

fn read_if_there(path: &Path) -> Result<Option<String>, Error> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(io_failure(path)(error)),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Durability {
    Synced,
    Cached,
}

fn write_through_a_temporary_file(
    path: &Path,
    bytes: &[u8],
    durability: Durability,
) -> io::Result<()> {
    let folder = path.parent().unwrap_or(path);
    fs::create_dir_all(folder)?;
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let temporary = folder.join(format!(
        ".{name}.{:012x}.{TEMPORARY_EXTENSION}",
        random_bits() & TEMPORARY_RANDOM_MASK
    ));
    let written = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        file.write_all(bytes)?;
        if durability == Durability::Synced {
            file.sync_all()?;
        }
        fs::rename(&temporary, path)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    written
}

fn ends_in_a_torn_line(path: &Path) -> io::Result<bool> {
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };
    if file.metadata()?.len() == 0 {
        return Ok(false);
    }
    file.seek(SeekFrom::End(-1))?;
    let mut last = [0_u8; 1];
    file.read_exact(&mut last)?;
    Ok(last[0] != b'\n')
}

fn append_line(path: &Path, line: &str) -> io::Result<()> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    let line = if ends_in_a_torn_line(path)? {
        format!("\n{line}")
    } else {
        line.to_owned()
    };
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?
        .write_all(line.as_bytes())
}
