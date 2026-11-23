use std::fs::File;

use wb_model::{
    BoardConfig, Error, Follow, MovedNote, NoteBack, Outcome, Refused, Removal, SectionChange,
    SectionPath, SectionTree, StaleBase, change_sections, render,
};

use super::{Board, Placing};
use crate::config;
use crate::failure::{io_failure, kept_changing};
use crate::folder::{self, Found};
use crate::lock::LockKey;
use crate::replace::Flush;
use crate::volume::platform;

enum Decided {
    Applied(Box<(BoardConfig, BoardConfig, Removal)>),
    HeldByAFormerList(SectionPath),
    Stale,
}

impl Board {
    pub(super) fn change_sections(&self, change: &SectionChange) -> Result<Placing, Error> {
        let held = self.lock(&LockKey::Config, "the board's sections")?;
        let listed = folder::scan(&self.folder)?.notes;
        let applied = config::change(&held, |config| {
            let mut changed = config.clone();
            match change_sections(&mut changed, change) {
                Ok(removal) => {
                    if let Some(path) = SectionTree::from_config(config)
                        .path_a_former_list_holds(&SectionTree::from_config(&changed))
                    {
                        return Ok(Decided::HeldByAFormerList(path));
                    }
                    let before = std::mem::replace(config, changed);
                    Ok(Decided::Applied(Box::new((
                        before,
                        config.clone(),
                        removal,
                    ))))
                }
                Err(Refused::Stale(_)) => Ok(Decided::Stale),
                Err(Refused::Invalid(problem)) => Err(Error::Invalid { problem }),
                Err(Refused::NoSection(section)) => Err(Error::SectionNotFound { section }),
            }
        })?;
        drop(held);
        let (before, after, removal) = match applied {
            Decided::Applied(applied) => *applied,
            Decided::HeldByAFormerList(path) => return Ok(Placing::HeldByAFormerList(path)),
            Decided::Stale => {
                return Ok(Placing::Done(Outcome::SectionConflict {
                    sections: self.sections()?.nodes(),
                }));
            }
        };
        let moved = decided(
            &listed,
            &SectionTree::from_config(&before),
            &SectionTree::from_config(&after),
        );
        if let SectionChange::Restore { notes, .. } = change {
            for back in notes {
                self.bring_back(back)?;
            }
        }
        match self.sweep(Some(listed)) {
            Ok(()) | Err(Error::Busy { .. }) => {}
            Err(error) => return Err(error),
        }
        Ok(Placing::Done(Outcome::SectionsChanged {
            sections: self.sections()?.nodes(),
            removed: removal.removed,
            moved,
        }))
    }

    fn bring_back(&self, back: &NoteBack) -> Result<(), Error> {
        let answer = self.change_note(&back.note, |note, sections| {
            let now = note
                .placement
                .section
                .as_ref()
                .and_then(|path| sections.of_note_line(path));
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

    pub(super) fn sweep(&self, listed: Option<Vec<Found>>) -> Result<(), Error> {
        if !self.sections()?.has_former_paths() {
            return Ok(());
        }
        let _one_sweep_at_a_time = self.lock(&LockKey::Sweep, "the board's sections")?;
        let mut listed = listed;
        for _ in 0..config::ATTEMPTS {
            let sections = self.sections()?;
            if !sections.has_former_paths() {
                return Ok(());
            }
            let notes = match listed.take() {
                Some(notes) => notes,
                None => folder::scan(&self.folder)?.notes,
            };
            let mut rewrote = false;
            for found in notes {
                let followed = self.follow(found, &sections)?;
                #[cfg(test)]
                if followed {
                    crate::replace::hook::run(
                        crate::replace::hook::Moment::AfterANoteFollowed,
                        &self.folder,
                    );
                }
                rewrote |= followed;
            }
            if rewrote {
                self.flush()?;
            }
            if self.forget_former_paths()? {
                return Ok(());
            }
        }
        Err(kept_changing(&self.folder))
    }

    fn follow(&self, found: Found, sections: &SectionTree) -> Result<bool, Error> {
        if needs_following(&found, sections).is_none() {
            return Ok(false);
        }
        let id = found.note.id.clone();
        let held = self.lock(&LockKey::Note(id.clone()), &format!("the note `{id}`"))?;
        let mut found = found;
        for _ in 0..config::ATTEMPTS {
            let Some(to) = needs_following(&found, sections) else {
                return Ok(false);
            };
            let mut followed = found.note.clone();
            followed.placement.section = to.path();
            let text = render(&followed);
            match self.replace_note(&held, &found, &followed, &text, Flush::Later) {
                Ok(true) => return Ok(true),
                Ok(false) => {}
                Err(Error::NoteNotFound { .. }) => return Ok(false),
                Err(error) => return Err(error),
            }
            match folder::named(&self.folder, &found.name)? {
                Some(again) if again.note.id == id => found = again,
                _ => return Ok(false),
            }
        }
        Err(kept_changing(&self.folder))
    }

    fn flush(&self) -> Result<(), Error> {
        File::open(&self.folder)
            .and_then(|folder| platform::flush_the_volume(&folder))
            .map_err(io_failure(&self.folder))?;
        #[cfg(test)]
        crate::replace::hook::run(crate::replace::hook::Moment::TheVolumeFlushed, &self.folder);
        Ok(())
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

fn after_the_sweep(sections: &SectionTree, line: &SectionPath) -> Option<SectionPath> {
    match sections.to_follow(line) {
        Some(follow) => follow.path(),
        None => Some(line.clone()),
    }
}

fn decided(listed: &[Found], before: &SectionTree, after: &SectionTree) -> Vec<MovedNote> {
    let written = |path: Option<SectionPath>| path.map(|path| path.to_string());
    listed
        .iter()
        .filter_map(|found| {
            let line = found.note.placement.section.as_ref()?;
            let from = after_the_sweep(before, line)?;
            let to = after_the_sweep(after, line);
            (written(to) != written(Some(from.clone()))).then(|| MovedNote {
                note: found.note.id.clone(),
                from,
            })
        })
        .collect()
}
