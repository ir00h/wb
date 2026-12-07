use std::fs;
use std::path::{Path, PathBuf};

use wb_model::{
    Error, FileKind, FileOpening, StarterRules, attachment_parts, runs_when_opened, starter_rules,
};

use crate::attachments::ATTACHMENTS_FOLDER;
use crate::board::Board;
use crate::failure::io_failure;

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
