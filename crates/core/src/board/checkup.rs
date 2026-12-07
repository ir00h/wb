use std::fs;
use std::path::{Component, Path, PathBuf};

use wb_model::{ATTACHMENTS_FOLDER, CONFIG_FILE, Error, NoteId};

use super::Board;
use crate::folder;

const HERE: &str = "./";

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct FileFaults {
    pub duplicates: Vec<(NoteId, Vec<String>)>,
    pub strays: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AttachmentFault {
    NotAPath,
    NotPlain,
    OutsideTheFiles,
    NoFilesFolder,
    Missing,
    LeadsOutside,
}

impl Board {
    #[must_use]
    pub fn config_path(&self) -> PathBuf {
        self.folder.join(CONFIG_FILE)
    }

    pub fn file_faults(&self) -> Result<FileFaults, Error> {
        let scan = folder::scan(&self.folder)?;
        let mut faults = FileFaults::default();
        for name in scan.strays {
            let kept = folder::named(&self.folder, &name)?.and_then(|stray| {
                scan.notes
                    .iter()
                    .find(|file| file.note.id == stray.note.id)
                    .map(|kept| (stray.note.id, kept.name.clone()))
            });
            let Some((id, kept)) = kept else {
                faults.strays.push(name);
                continue;
            };
            match faults.duplicates.iter_mut().find(|(other, _)| *other == id) {
                Some((_, names)) => names.push(name),
                None => faults.duplicates.push((id, vec![kept, name])),
            }
        }
        for (_, names) in &mut faults.duplicates {
            names.sort();
        }
        faults.duplicates.sort_by(|one, other| one.1.cmp(&other.1));
        Ok(faults)
    }

    #[must_use]
    pub fn attachment_folders(&self) -> Vec<String> {
        let Ok(entries) = fs::read_dir(self.folder.join(ATTACHMENTS_FOLDER)) else {
            return Vec::new();
        };
        let mut names: Vec<String> = entries
            .flatten()
            .filter(|entry| entry.path().is_dir())
            .filter_map(|entry| entry.file_name().into_string().ok())
            .filter(|name| !name.starts_with('.'))
            .collect();
        names.sort();
        names
    }

    #[must_use]
    pub fn attachment_fault(&self, relative: &str) -> Option<AttachmentFault> {
        let text = relative.trim();
        let text = text.strip_prefix(HERE).unwrap_or(text);
        if text.is_empty() || text.contains(['\\', '\0']) || Path::new(text).is_absolute() {
            return Some(AttachmentFault::NotAPath);
        }
        let parts: Vec<&str> = text.trim_end_matches('/').split('/').collect();
        if parts
            .iter()
            .any(|part| part.is_empty() || *part == "." || *part == "..")
        {
            return Some(AttachmentFault::NotPlain);
        }
        let plain = Path::new(text)
            .components()
            .all(|part| matches!(part, Component::Normal(_)));
        if parts.len() < 2 || parts[0] != ATTACHMENTS_FOLDER || !plain {
            return Some(AttachmentFault::OutsideTheFiles);
        }
        let Ok(base) = self.folder.join(ATTACHMENTS_FOLDER).canonicalize() else {
            return Some(AttachmentFault::NoFilesFolder);
        };
        let named = parts
            .iter()
            .fold(self.folder.clone(), |path, part| path.join(part));
        let Ok(full) = named.canonicalize() else {
            return Some(AttachmentFault::Missing);
        };
        (!full.starts_with(&base) || full == base).then_some(AttachmentFault::LeadsOutside)
    }
}
