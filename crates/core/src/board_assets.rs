use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use wb_model::{
    ASSETS_FOLDER, Error, FileKind, FileOpening, StarterRules, attachment_parts, is_picture_name,
    picture_name, runs_when_opened, starter_rules,
};

use crate::attachments::ATTACHMENTS_FOLDER;
use crate::board::Board;
use crate::failure::{io_failure, not_a_plain_file};

const READ_IMAGE_CALL: &str = "readImage";
const TEMPORARY_EXTENSION: &str = "tmp-picture";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Opening {
    Open(PathBuf),
    Reveal(PathBuf),
}

impl Opening {
    #[must_use]
    pub fn path(&self) -> &Path {
        match self {
            Opening::Open(path) | Opening::Reveal(path) => path,
        }
    }

    #[must_use]
    pub fn answer(&self) -> FileOpening {
        match self {
            Opening::Open(_) => FileOpening::Opened,
            Opening::Reveal(_) => FileOpening::Revealed,
        }
    }
}

fn refused(call: &str, message: String) -> Error {
    Error::BadCall {
        call: call.to_owned(),
        message,
    }
}

fn write_new_file(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let folder = path.parent().unwrap_or(path);
    fs::create_dir_all(folder)?;
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let temporary = folder.join(format!(
        ".{name}.{}.{TEMPORARY_EXTENSION}",
        std::process::id()
    ));
    let written = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&temporary, path)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    written
}

#[cfg(unix)]
fn marked_executable(meta: &fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o111 != 0
}

#[cfg(not(unix))]
fn marked_executable(_meta: &fs::Metadata) -> bool {
    false
}

impl Board {
    pub fn save_image(&self, extension: &str, bytes: &[u8]) -> Result<String, Error> {
        let name = picture_name(bytes, extension).ok_or_else(|| Error::PictureRefused {
            extension: extension.to_owned(),
            size: u64::try_from(bytes.len()).unwrap_or(u64::MAX),
        })?;
        let path = self.folder().join(ASSETS_FOLDER).join(&name);
        if fs::symlink_metadata(&path).is_err() {
            write_new_file(&path, bytes).map_err(io_failure(&path))?;
        }
        Ok(format!("{ASSETS_FOLDER}/{name}"))
    }

    pub fn read_image(&self, name: &str) -> Result<Vec<u8>, Error> {
        let bare = name
            .strip_prefix(&format!("{ASSETS_FOLDER}/"))
            .unwrap_or(name);
        if !is_picture_name(bare) {
            return Err(refused(
                READ_IMAGE_CALL,
                format!(
                    "`{name}` is not the name of a picture in the board's {ASSETS_FOLDER} folder"
                ),
            ));
        }
        let path = self.folder().join(ASSETS_FOLDER).join(bare);
        let meta = fs::symlink_metadata(&path).map_err(io_failure(&path))?;
        if !meta.is_file() {
            return Err(not_a_plain_file(&path));
        }
        fs::read(&path).map_err(io_failure(&path))
    }

    pub fn board_file(&self, relative: &str) -> Result<Opening, Error> {
        let refuse = || Error::OutsideBoardFiles {
            path: relative.to_owned(),
        };
        let parts = attachment_parts(relative).map_err(|_| refuse())?;
        let files = self.folder().join(ATTACHMENTS_FOLDER);
        let base = files.canonicalize().map_err(io_failure(&files))?;
        let named = parts
            .iter()
            .fold(self.folder().to_path_buf(), |path, part| path.join(part));
        let full = named.canonicalize().map_err(io_failure(&named))?;
        if !full.starts_with(&base) || full == base {
            return Err(refuse());
        }
        let meta = fs::metadata(&full).map_err(io_failure(&full))?;
        let kind = if meta.is_dir() {
            FileKind::Folder
        } else {
            FileKind::File {
                marked_executable: marked_executable(&meta),
            }
        };
        let name = full
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        Ok(if runs_when_opened(&name, kind) {
            Opening::Reveal(full)
        } else {
            Opening::Open(full)
        })
    }

    pub fn starter_rules(&self) -> Result<StarterRules, Error> {
        Ok(starter_rules(&self.config()?))
    }
}
