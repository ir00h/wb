use std::fs::{self, File, OpenOptions};
use std::hash::{BuildHasher, RandomState};
use std::io;
use std::path::{Path, PathBuf};

use wb_model::{BOARD_FILE, BoardFile, BoardId, BoardInfo, Error, WorkspaceOutcome};

use crate::board::read_board_file;
use crate::failure::{io_failure, malformed};
use crate::folder::TRASH_FOLDER;
use crate::lock::LOCKS_FOLDER;
use crate::replace::{Renamed, move_without_replacing};
use crate::workspace::{Workspace, child_id, folder_base};

const COPY_SUFFIX: &str = " copy";
const STAGING_PREFIX: char = '.';
const STAGING_EXTENSION: &str = "copying";
const STAGING_LOCK_EXTENSION: &str = "lock";
const WINDOW_ONLY_KEYS: [&str; 1] = ["chats"];

fn staging_name(base: &str) -> String {
    let random = RandomState::new().hash_one(std::process::id());
    format!("{STAGING_PREFIX}{base}.{random:016x}.{STAGING_EXTENSION}")
}

fn is_staging(name: &str) -> bool {
    name.starts_with(STAGING_PREFIX)
        && Path::new(name)
            .extension()
            .is_some_and(|extension| extension == STAGING_EXTENSION)
}

fn remove_abandoned_copies(parent: &Path) {
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        if !name.to_str().is_some_and(is_staging) {
            continue;
        }
        let folder = entry.path();
        if !folder.is_dir() {
            continue;
        }
        let abandoned = match File::open(lock_of(&folder)) {
            Ok(lock) => lock.try_lock().is_ok(),
            Err(error) => error.kind() == io::ErrorKind::NotFound,
        };
        if abandoned {
            let _ = fs::remove_dir_all(&folder);
        }
    }
}

fn lock_of(staging: &Path) -> PathBuf {
    staging.with_extension(format!("{STAGING_EXTENSION}.{STAGING_LOCK_EXTENSION}"))
}

fn copy_folder(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    let mut entries: Vec<fs::DirEntry> = fs::read_dir(from)?.collect::<io::Result<_>>()?;
    entries.sort_by_key(fs::DirEntry::file_name);
    for entry in entries {
        let name = entry.file_name();
        let skipped =
            name == TRASH_FOLDER || name == LOCKS_FOLDER || name.to_str().is_some_and(is_staging);
        if skipped {
            continue;
        }
        let kind = entry.file_type()?;
        let target = to.join(&name);
        if kind.is_dir() {
            copy_folder(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

impl Workspace {
    pub(crate) fn copy_board(&self, id: &BoardId) -> Result<WorkspaceOutcome, Error> {
        let board = self.board(id)?;
        self.finish_moves_touching(id)?.leaves_none()?;
        let parent = board
            .folder()
            .parent()
            .map_or_else(|| self.root().to_path_buf(), Path::to_path_buf);
        remove_abandoned_copies(&parent);
        let mut file = read_board_file(board.folder())?;
        file.name = format!("{}{COPY_SUFFIX}", file.name);
        for key in WINDOW_ONLY_KEYS {
            file.extra.remove(key);
        }
        let base = folder_base(&file.name);
        let staging = parent.join(staging_name(&base));
        let lock = lock_of(&staging);
        let held = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&lock)
            .map_err(io_failure(&lock))?;
        held.lock().map_err(io_failure(&lock))?;
        let copied = self.read(|| {
            let _ = fs::remove_dir_all(&staging);
            copy_folder(board.folder(), &staging).map_err(io_failure(board.folder()))
        });
        let published = copied.and_then(|()| self.publish(&staging, &parent, &base, &file));
        if published.is_err() {
            let _ = fs::remove_dir_all(&staging);
        }
        let _ = fs::remove_file(&lock);
        drop(held);
        let folder_name = published?;
        let parent_id = id.as_str().rsplit_once('/').map(|(parent, _)| parent);
        let copy = child_id(
            parent_id
                .and_then(|parent| BoardId::parse(parent).ok())
                .as_ref(),
            &folder_name,
        )
        .ok_or_else(|| Error::Io {
            path: parent.join(&folder_name).display().to_string(),
            message: "the copy's folder name is not a board id".to_owned(),
        })?;
        Ok(WorkspaceOutcome::BoardCopied {
            board: BoardInfo {
                id: copy,
                name: file.name,
            },
        })
    }

    fn publish(
        &self,
        staging: &Path,
        parent: &Path,
        base: &str,
        file: &BoardFile,
    ) -> Result<String, Error> {
        let path = staging.join(BOARD_FILE);
        let text = file.render().map_err(malformed(&path))?;
        fs::write(&path, text).map_err(io_failure(&path))?;
        let _held = self.structure().exclusive()?;
        let mut attempt = 0_u32;
        loop {
            attempt += 1;
            let name = if attempt == 1 {
                base.to_owned()
            } else {
                format!("{base}-{attempt}")
            };
            let target: PathBuf = parent.join(&name);
            match move_without_replacing(staging, &target).map_err(io_failure(staging))? {
                Renamed::Done => return Ok(name),
                Renamed::Taken => {}
                Renamed::Gone => {
                    return Err(Error::Io {
                        path: staging.display().to_string(),
                        message: "the copy went away before it was finished".to_owned(),
                    });
                }
            }
        }
    }
}
