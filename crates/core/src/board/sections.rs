use std::fs::File;

use wb_model::{
    Error, Follow, MovedNote, NoteBack, Outcome, Refused, SectionChange, SectionTree, StaleBase,
    change_sections,
};

use super::Board;
use crate::config;
use crate::failure::{io_failure, kept_changing};
use crate::folder::{self, Found};
use crate::history::NoteHistory;
use crate::lock::LockKey;
use crate::replace::Flush;

impl Board {
    pub(super) fn change_sections(&self, change: &SectionChange) -> Result<Outcome, Error> {
        let held = self.lock(&LockKey::Config, "the board's sections")?;
        let applied = config::change(&held, |config| {
            let mut changed = config.clone();
            match change_sections(&mut changed, change) {
                Ok(removal) => {
                    *config = changed;
                    Ok(Some(removal))
                }
                Err(Refused::Stale(_)) => Ok(None),
                Err(Refused::Invalid(problem)) => Err(Error::Invalid { problem }),
                Err(Refused::NoSection(section)) => Err(Error::SectionNotFound { section }),
            }
        })?;
        drop(held);
        let Some(removal) = applied else {
            return Ok(Outcome::SectionConflict {
                sections: self.sections()?.nodes(),
            });
        };
        if let SectionChange::Restore { notes, .. } = change {
            for back in notes {
                self.bring_back(back)?;
            }
        }
        let moved = self.sweep()?;
        Ok(Outcome::SectionsChanged {
            sections: self.sections()?.nodes(),
            removed: removal.removed,
            moved,
        })
    }

    fn bring_back(&self, back: &NoteBack) -> Result<(), Error> {
        let answer = self.change_note(&back.note, |note, sections| {
            let now = note
                .placement
                .section
                .as_ref()
                .and_then(|path| sections.resolve(path));
            if now != back.from.as_ref() {
                return Err(StaleBase::Place.into());
            }
            let mut moved = note.clone();
            moved.placement.section = sections.path_of(&back.section);
            Ok(moved)
        });
        match answer {
            Ok(_) | Err(Error::NoteNotFound { .. }) => Ok(()),
            Err(error) => Err(error),
        }
    }

    pub(super) fn sweep(&self) -> Result<Vec<MovedNote>, Error> {
        let mut moved = Vec::new();
        for _ in 0..config::ATTEMPTS {
            let sections = self.sections()?;
            if !sections.has_former_paths() {
                return Ok(moved);
            }
            let before = moved.len();
            for found in folder::scan(&self.folder)?.notes {
                moved.extend(self.follow(found, &sections)?);
            }
            if moved.len() > before {
                self.flush()?;
            }
            if self.forget_former_paths()? {
                return Ok(moved);
            }
        }
        Err(kept_changing(&self.folder))
    }

    fn follow(&self, found: Found, sections: &SectionTree) -> Result<Option<MovedNote>, Error> {
        if needs_following(&found, sections).is_none() {
            return Ok(None);
        }
        let id = found.note.id.clone();
        let held = self.lock(&LockKey::Note(id.clone()), &format!("the note `{id}`"))?;
        let history = NoteHistory::of(&self.folder, &id);
        let mut found = found;
        for _ in 0..config::ATTEMPTS {
            let (Some(from), Some(to)) = (
                found.note.placement.section.clone(),
                needs_following(&found, sections),
            ) else {
                return Ok(None);
            };
            let mut followed = found.note.clone();
            followed.placement.section = to.path();
            match self.write_recorded(&held, &history, &found, followed, Flush::Later) {
                Ok(Some(_)) => return Ok(Some(MovedNote { note: id, from })),
                Ok(None) => {}
                Err(Error::NoteNotFound { .. }) => return Ok(None),
                Err(error) => return Err(error),
            }
            match folder::named(&self.folder, &found.name)? {
                Some(again) if again.note.id == id => found = again,
                _ => return Ok(None),
            }
        }
        Err(kept_changing(&self.folder))
    }

    fn flush(&self) -> Result<(), Error> {
        File::open(&self.folder)
            .and_then(|folder| folder.sync_all())
            .map_err(io_failure(&self.folder))
    }

    fn forget_former_paths(&self) -> Result<bool, Error> {
        let held = self.lock(&LockKey::Config, "the board's sections")?;
        config::change(&held, |config| {
            let sections = SectionTree::from_config(config);
            let pending = folder::scan(&self.folder)?
                .notes
                .iter()
                .any(|found| needs_following(found, &sections).is_some());
            if !pending {
                config.forget_former_paths();
            }
            Ok(!pending)
        })
    }
}

fn needs_following(found: &Found, sections: &SectionTree) -> Option<Follow> {
    sections.to_follow(found.note.placement.section.as_ref()?)
}
