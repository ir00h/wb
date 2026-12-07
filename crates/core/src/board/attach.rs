use std::fs;
use std::path::PathBuf;

use wb_model::{Error, Note, NoteId, attachment_entry, attachment_link, with_attachments_listed};

use super::Board;
use crate::attachments::{
    self, AttachFailure, AttachRefusal, Attached, AttachedFile, Attaching, Attachment, Source,
};
use crate::config;
use crate::failure::{io_failure, kept_changing};
use crate::history::NoteHistory;
use crate::lock::{Held, LockKey};

impl Board {
    #[must_use]
    pub fn attachments(&self, id: &NoteId) -> Vec<Attachment> {
        let folder = attachments::on_the_board(&self.folder, id);
        let Ok(entries) = fs::read_dir(&folder) else {
            return Vec::new();
        };
        let mut listed: Vec<Attachment> = entries
            .flatten()
            .filter_map(|entry| entry.file_name().into_string().ok())
            .filter(|name| !name.starts_with('.'))
            .map(|name| Attachment {
                link: attachment_link(id, &name),
                path: folder.join(&name),
                folder: folder.join(&name).is_dir(),
                name,
            })
            .collect();
        listed.sort_by(|one, other| one.name.cmp(&other.name));
        listed
    }

    pub fn attach(&self, id: &NoteId, attaching: &Attaching) -> Result<Attached, AttachFailure> {
        self.workspace.finish_moves_touching(&self.id)?.leaves(id)?;
        let key = LockKey::Note(id.clone());
        if let Err(refusal) = self.find(id)
            && !self.locks.was_ever_taken(&key)
        {
            return Err(refusal.into());
        }
        let sources = attachments::sources(&self.folder, id, attaching)?;
        let held = self.lock(&key, &format!("the note `{id}`"))?;
        self.find(id)?;
        attachments::stays_on_the_board(&self.folder, id)?;
        for source in &sources {
            attachments::attached_already(&self.folder, id, attaching, source)?;
        }
        if let Some(empty) = sources
            .iter()
            .find(|source| attachments::is_empty_picture(source))
        {
            return Err(AttachRefusal::NotAPicture {
                extension: empty.picture.clone().unwrap_or_default(),
            }
            .into());
        }
        let (files, skipped) = self.copy_into_place(&held, id, &sources)?;
        let entries: Vec<String> = files
            .iter()
            .map(|file| attachment_entry(&file.name, &file.link, file.picture.as_deref()))
            .collect();
        let note = self.list_attachments(&held, id, &entries)?;
        Ok(Attached {
            note,
            files,
            skipped,
        })
    }

    fn copy_into_place(
        &self,
        held: &Held,
        id: &NoteId,
        sources: &[Source],
    ) -> Result<(Vec<AttachedFile>, Vec<PathBuf>), Error> {
        let folder = attachments::on_the_board(&self.folder, id);
        let staging = attachments::staging(&self.folder, id);
        let staging = attachments::fresh_staging(held, id).map_err(io_failure(&staging))?;
        let every_staging = staging.parent().unwrap_or(&staging);
        let mut skipped = Vec::new();
        for (index, source) in sources.iter().enumerate() {
            let staged = staging.join(index.to_string());
            let left_out = attachments::copy(&source.path, &staged, every_staging)
                .map_err(io_failure(&source.path))?;
            skipped.extend(
                left_out
                    .into_iter()
                    .map(|inner| PathBuf::from(&source.name).join(inner)),
            );
        }
        #[cfg(test)]
        crate::replace::hook::run(crate::replace::hook::Moment::AfterTheCopy, &staging);
        let mut files = Vec::new();
        for source in sources {
            let picture = attachments::save_picture(&self.folder, &staging, source)
                .map_err(io_failure(&source.path))?;
            files.push(AttachedFile {
                link: attachment_link(id, &source.name),
                path: folder.join(&source.name),
                name: source.name.clone(),
                folder: false,
                replaced: false,
                picture,
            });
        }
        fs::create_dir_all(&folder).map_err(io_failure(&folder))?;
        for (index, file) in files.iter_mut().enumerate() {
            file.replaced =
                attachments::put_in_place(held, &staging.join(index.to_string()), &file.path)
                    .map_err(io_failure(&file.path))?;
            file.folder = file.path.is_dir();
        }
        attachments::end_staging(&staging).map_err(io_failure(&staging))?;
        #[cfg(test)]
        crate::replace::hook::run(
            crate::replace::hook::Moment::AfterTheAttachmentsPlaced,
            &folder,
        );
        Ok((files, skipped))
    }

    fn list_attachments(
        &self,
        held: &Held,
        id: &NoteId,
        entries: &[String],
    ) -> Result<PathBuf, AttachFailure> {
        let history = NoteHistory::of(&self.folder, id);
        let went_away = |error: Error| match error {
            Error::NoteNotFound { .. } => AttachFailure::Refused(AttachRefusal::NoteWentAway {
                folder: attachments::on_the_board(&self.folder, id),
            }),
            other => AttachFailure::Failed(other),
        };
        for _ in 0..config::ATTEMPTS {
            let found = self.find(id).map_err(went_away)?;
            let listed = Note {
                body: with_attachments_listed(&found.note.body, entries),
                ..found.note.clone()
            };
            let path = self.folder.join(&found.name);
            if listed == found.note {
                return Ok(path);
            }
            if self
                .write_recorded(held, &history, &found, listed)
                .map_err(went_away)?
                .is_some()
            {
                return Ok(path);
            }
        }
        Err(kept_changing(&self.folder).into())
    }
}
