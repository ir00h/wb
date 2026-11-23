use std::fs;
use std::io::{self, ErrorKind};

use wb_model::{BOARD_FILE, BoardFile, Error};

use crate::config::ATTEMPTS;
use crate::failure::{io_failure, kept_changing, malformed, not_a_plain_file, not_text};
use crate::lock::Held;
use crate::replace::{Flush, Replaced, Target, replace_if_unchanged};

pub fn change<T>(
    held: &Held,
    mut edit: impl FnMut(&mut BoardFile) -> Result<T, Error>,
) -> Result<T, Error> {
    let path = held.board().join(BOARD_FILE);
    let mut on_disk = fs::read(&path).map_err(io_failure(&path))?;
    for _ in 0..ATTEMPTS {
        let text = std::str::from_utf8(&on_disk).map_err(not_text(&path))?;
        let read = BoardFile::parse(text).map_err(malformed(&path))?;
        let mut file = read.clone();
        let answer = edit(&mut file)?;
        if file == read {
            return Ok(answer);
        }
        let new = file.render().map_err(malformed(&path))?;
        on_disk = match replace_if_unchanged(
            held,
            Target::BoardFile,
            &on_disk,
            new.as_bytes(),
            Flush::Now,
        )
        .map_err(io_failure(&path))?
        {
            Replaced::Done => return Ok(answer),
            Replaced::Changed { now } => now,
            Replaced::Gone => {
                return Err(io_failure(&path)(io::Error::from(ErrorKind::NotFound)));
            }
            Replaced::NotAPlainFile => return Err(not_a_plain_file(&path)),
        };
    }
    Err(kept_changing(&path))
}
