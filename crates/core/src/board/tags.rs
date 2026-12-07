use wb_model::{BoardConfig, Error, NoteId, Tag, TagLook};

use super::Board;
use crate::config;
use crate::failure::kept_changing;
use crate::folder::{self, Found};
use crate::lock::LockKey;

const TAGS: &str = "the board's tags";

impl Board {
    pub fn colour_tags(&self, set: &[TagLook], remove: &[Tag]) -> Result<(), Error> {
        let held = self.lock(&LockKey::Config, TAGS)?;
        config::change(&held, |config| {
            config
                .colour_tags(set, remove)
                .map_err(|problem| Error::Invalid { problem })
        })
    }

    pub fn retag(&self, from: &Tag, to: Option<&Tag>) -> Result<Vec<NoteId>, Error> {
        let held = self.lock(&LockKey::Config, TAGS)?;
        let carried = config::change(&held, |config| {
            let carried = folder::scan(&self.folder)?
                .notes
                .into_iter()
                .filter(|found| config.retagged(&found.note.tags).contains(from))
                .map(|found| found.note.id)
                .collect();
            config.retag(from, to);
            Ok(carried)
        })?;
        drop(held);
        self.finish_retags()?;
        Ok(carried)
    }

    pub(super) fn finish_retags_unless_busy(&self) -> Result<(), Error> {
        match self.finish_retags() {
            Ok(()) | Err(Error::Busy { .. }) => Ok(()),
            Err(error) => Err(error),
        }
    }

    pub(super) fn finish_retags(&self) -> Result<(), Error> {
        if self.config()?.retags.is_empty() {
            return Ok(());
        }
        let _one_sweep_at_a_time = self.lock(&LockKey::Sweep, TAGS)?;
        for _ in 0..config::ATTEMPTS {
            let config = self.config()?;
            if config.retags.is_empty() {
                return Ok(());
            }
            for found in folder::scan(&self.folder)?.notes {
                if !is_retagged(&found, &config) {
                    continue;
                }
                match self.change_note(&found.note.id, |seen, _| Ok(seen.clone())) {
                    Ok(_) | Err(Error::NoteNotFound { .. }) => {}
                    Err(error) => return Err(error),
                }
                #[cfg(test)]
                crate::replace::hook::run(
                    crate::replace::hook::Moment::AfterANoteFollowed,
                    &self.folder,
                );
            }
            if self.forget_retags()? {
                return Ok(());
            }
        }
        Err(kept_changing(&self.folder))
    }

    fn forget_retags(&self) -> Result<bool, Error> {
        let held = self.lock(&LockKey::Config, TAGS)?;
        config::change(&held, |config| {
            let pending = folder::scan(&self.folder)?
                .notes
                .iter()
                .any(|found| is_retagged(found, config));
            if !pending {
                config.retags.clear();
            }
            Ok(!pending)
        })
    }
}

fn is_retagged(found: &Found, config: &BoardConfig) -> bool {
    config.retagged(&found.note.tags) != found.note.tags
}
