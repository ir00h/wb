use std::fs;
use std::io;
use std::path::PathBuf;

use wb_model::NoteId;

use crate::folder::TRASH_FOLDER;
use crate::lock::{Held, LockKey};

pub const ATTACHMENTS_FOLDER: &str = "files";

fn on_the_board(held: &Held, id: &NoteId) -> PathBuf {
    held.board().join(ATTACHMENTS_FOLDER).join(id.as_str())
}

fn in_the_trash(held: &Held, id: &NoteId) -> PathBuf {
    held.board()
        .join(TRASH_FOLDER)
        .join(ATTACHMENTS_FOLDER)
        .join(id.as_str())
}

fn proof_of_the_lock(held: &Held, id: &NoteId) -> io::Result<()> {
    held.temporary_file(&LockKey::Note(id.clone())).map(drop)
}

pub fn trash(held: &Held, id: &NoteId) -> io::Result<bool> {
    proof_of_the_lock(held, id)?;
    let (from, to) = (on_the_board(held, id), in_the_trash(held, id));
    if !from.is_dir() {
        return Ok(false);
    }
    if to.exists() {
        fs::remove_dir_all(&to)?;
    }
    if let Some(folder) = to.parent() {
        fs::create_dir_all(folder)?;
    }
    fs::rename(&from, &to)?;
    Ok(true)
}

pub fn restore(held: &Held, id: &NoteId) -> io::Result<bool> {
    proof_of_the_lock(held, id)?;
    let (from, to) = (in_the_trash(held, id), on_the_board(held, id));
    if !from.is_dir() || to.exists() {
        return Ok(false);
    }
    if let Some(folder) = to.parent() {
        fs::create_dir_all(folder)?;
    }
    fs::rename(&from, &to)?;
    Ok(true)
}
