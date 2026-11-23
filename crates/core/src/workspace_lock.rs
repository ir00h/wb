use std::fs::{self, File, OpenOptions, TryLockError};
use std::io;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};

use wb_model::Error;

use crate::failure::lock_failure;
use crate::lock::{LOCKS_FOLDER, LockError, LockKey, SIDECAR_EXTENSION};

const POLL_INTERVAL: Duration = Duration::from_millis(10);
const WHAT: &str = "the workspace's boards";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Exclusive,
    Shared,
}

#[derive(Debug)]
pub struct WorkspaceHeld {
    _file: File,
}

#[derive(Debug, Clone)]
pub struct WorkspaceLock {
    root: PathBuf,
    deadline: Duration,
}

impl WorkspaceLock {
    pub fn of(root: &Path, deadline: Duration) -> WorkspaceLock {
        WorkspaceLock {
            root: root.to_path_buf(),
            deadline,
        }
    }

    fn path(&self) -> PathBuf {
        self.root
            .join(LOCKS_FOLDER)
            .join(LockKey::Workspace.file_name(SIDECAR_EXTENSION))
    }

    pub fn exclusive(&self) -> Result<WorkspaceHeld, Error> {
        let folder = self.root.join(LOCKS_FOLDER);
        let opened = fs::create_dir_all(&folder).and_then(|()| {
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(self.path())
        });
        let file = opened.map_err(|error| lock_failure(&self.root, WHAT)(LockError::Io(error)))?;
        self.hold(file, Mode::Exclusive)
    }

    pub fn read<T, E: From<Error>>(&self, mut read: impl FnMut() -> Result<T, E>) -> Result<T, E> {
        loop {
            match File::open(self.path()) {
                Ok(file) => {
                    let _held = self.hold(file, Mode::Shared)?;
                    return read();
                }
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => {
                    return Err(lock_failure(&self.root, WHAT)(LockError::Io(error)).into());
                }
            }
            let answer = read();
            if !self.path().exists() {
                return answer;
            }
        }
    }

    fn hold(&self, file: File, mode: Mode) -> Result<WorkspaceHeld, Error> {
        let started = Instant::now();
        loop {
            let taken = match mode {
                Mode::Exclusive => file.try_lock(),
                Mode::Shared => file.try_lock_shared(),
            };
            let error = match taken {
                Ok(()) => return Ok(WorkspaceHeld { _file: file }),
                Err(TryLockError::WouldBlock) => {
                    let waited = started.elapsed();
                    if waited < self.deadline {
                        thread::sleep(POLL_INTERVAL);
                        continue;
                    }
                    LockError::Busy {
                        key: LockKey::Workspace,
                        waited,
                    }
                }
                Err(TryLockError::Error(error)) if error.kind() == io::ErrorKind::Unsupported => {
                    LockError::Unsupported { path: self.path() }
                }
                Err(TryLockError::Error(error)) => LockError::Io(error),
            };
            return Err(lock_failure(&self.root, WHAT)(error));
        }
    }
}
