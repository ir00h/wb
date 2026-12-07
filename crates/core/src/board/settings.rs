use std::fs;
use std::path::Path;

use wb_model::{
    BOARD_FILE, BoardFile, BoardSettings, BoardState, Error, Outcome, Refused, set_board,
};

use super::Board;
use crate::config;
use crate::failure::{io_failure, kept_changing, malformed, not_a_plain_file};
use crate::lock::{Held, LockKey};
use crate::machine::canonical;
use crate::replace::{Flush, Replaced, Target, replace_if_unchanged};

enum Settled {
    Done,
    Stale,
}

impl Board {
    pub fn state(&self) -> Result<BoardState, Error> {
        Ok(BoardState::of(
            &self.id,
            &super::read_board_file(&self.folder)?,
            &self.config()?,
        ))
    }

    pub fn forget_repository(&self, repository: &Path) -> Result<(), Error> {
        let held = self.lock(&LockKey::Config, "the board's settings")?;
        let repository = canonical(repository);
        config::change(&held, |config| {
            if let Some(repos) = config.repos.as_mut() {
                repos.retain(|linked| canonical(Path::new(linked)) != repository);
            }
            Ok(())
        })
    }

    pub(super) fn set_settings(&self, settings: &BoardSettings) -> Result<Outcome, Error> {
        let held = self.lock(&LockKey::Config, "the board's settings")?;
        let settled = match self.write_name(&held, settings)? {
            Settled::Stale => Settled::Stale,
            Settled::Done => write_settings(&held, settings)?,
        };
        let state = self.state()?;
        Ok(match settled {
            Settled::Done => Outcome::BoardChanged { state },
            Settled::Stale => Outcome::BoardConflict { state },
        })
    }

    fn write_name(&self, held: &Held, settings: &BoardSettings) -> Result<Settled, Error> {
        let path = self.folder.join(BOARD_FILE);
        for _ in 0..config::ATTEMPTS {
            let read = fs::read(&path).map_err(io_failure(&path))?;
            let text = String::from_utf8_lossy(&read);
            let mut file = BoardFile::parse(&text).map_err(malformed(&path))?;
            let mut config = config::read(&self.folder)?;
            match set_board(&mut file, &mut config, settings) {
                Ok(()) => {}
                Err(Refused::Stale(_)) => return Ok(Settled::Stale),
                Err(Refused::Invalid(problem)) => return Err(Error::Invalid { problem }),
                Err(Refused::NoSection(section)) => return Err(Error::SectionNotFound { section }),
            }
            if settings.name.is_none() {
                return Ok(Settled::Done);
            }
            let new = file.render().map_err(malformed(&path))?;
            if new.as_bytes() == read.as_slice() {
                return Ok(Settled::Done);
            }
            match replace_if_unchanged(held, Target::BoardFile, &read, new.as_bytes(), Flush::Now)
                .map_err(io_failure(&path))?
            {
                Replaced::Done => return Ok(Settled::Done),
                Replaced::NotAPlainFile => return Err(not_a_plain_file(&path)),
                Replaced::Gone => {
                    return Err(Error::BoardNotFound {
                        board: self.id.clone(),
                    });
                }
                Replaced::Changed { .. } => {}
            }
        }
        Err(kept_changing(&path))
    }
}

fn write_settings(held: &Held, settings: &BoardSettings) -> Result<Settled, Error> {
    if settings.hue.is_none() && settings.layout.is_none() {
        return Ok(Settled::Done);
    }
    let rest = BoardSettings {
        name: None,
        ..settings.clone()
    };
    config::change(held, |config| {
        let mut file = BoardFile::new("");
        match set_board(&mut file, config, &rest) {
            Ok(()) => Ok(Settled::Done),
            Err(Refused::Stale(_)) => Ok(Settled::Stale),
            Err(Refused::Invalid(problem)) => Err(Error::Invalid { problem }),
            Err(Refused::NoSection(section)) => Err(Error::SectionNotFound { section }),
        }
    })
}
