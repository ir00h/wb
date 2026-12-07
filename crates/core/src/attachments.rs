use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use wb_model::{ASSETS_FOLDER, Error, NoteId, picture_extension, picture_name};

use crate::folder::TRASH_FOLDER;
use crate::lock::{Held, LockKey};
use crate::volume::{Replacement, platform};

pub use wb_model::ATTACHMENTS_FOLDER;

pub fn on_the_board(board: &Path, id: &NoteId) -> PathBuf {
    board.join(ATTACHMENTS_FOLDER).join(id.as_str())
}

pub fn in_the_trash(board: &Path, id: &NoteId) -> PathBuf {
    board
        .join(TRASH_FOLDER)
        .join(ATTACHMENTS_FOLDER)
        .join(id.as_str())
}

fn proof_of_the_lock(held: &Held, id: &NoteId) -> io::Result<()> {
    held.temporary_file(&LockKey::Note(id.clone())).map(drop)
}

pub fn trash(held: &Held, id: &NoteId) -> io::Result<bool> {
    proof_of_the_lock(held, id)?;
    let (from, to) = (
        on_the_board(held.board(), id),
        in_the_trash(held.board(), id),
    );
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
    let (from, to) = (
        in_the_trash(held.board(), id),
        on_the_board(held.board(), id),
    );
    if !from.is_dir() || to.exists() {
        return Ok(false);
    }
    if let Some(folder) = to.parent() {
        fs::create_dir_all(folder)?;
    }
    fs::rename(&from, &to)?;
    Ok(true)
}

const STAGING_FOLDER: &str = ".attaching";
const REPLACED_EXTENSION: &str = "replaced";
const STAGED_PICTURE: &str = "picture";

#[derive(Debug, Clone, Default)]
pub struct Attaching {
    pub sources: Vec<PathBuf>,
    pub replace: bool,
    pub show_pictures: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AttachRefusal {
    NothingAt { path: PathBuf },
    NoUsableName { path: PathBuf },
    TwoNamed { name: String },
    HoldsTheBoard { path: PathBuf },
    AttachedAlready { name: String },
    NotAPicture { extension: String },
    LeadsOutside { path: PathBuf },
    NoteWentAway { folder: PathBuf },
}

#[derive(Debug, Clone, PartialEq)]
pub enum AttachFailure {
    Refused(AttachRefusal),
    Failed(Error),
}

impl From<Error> for AttachFailure {
    fn from(error: Error) -> AttachFailure {
        AttachFailure::Failed(error)
    }
}

impl From<AttachRefusal> for AttachFailure {
    fn from(refusal: AttachRefusal) -> AttachFailure {
        AttachFailure::Refused(refusal)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attached {
    pub note: PathBuf,
    pub files: Vec<AttachedFile>,
    pub skipped: Vec<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttachedFile {
    pub name: String,
    pub link: String,
    pub path: PathBuf,
    pub folder: bool,
    pub replaced: bool,
    pub picture: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attachment {
    pub name: String,
    pub link: String,
    pub path: PathBuf,
    pub folder: bool,
}

#[derive(Debug, Clone)]
pub(crate) struct Source {
    pub path: PathBuf,
    pub name: String,
    pub picture: Option<String>,
}

pub(crate) fn attached_already(
    board: &Path,
    id: &NoteId,
    attaching: &Attaching,
    source: &Source,
) -> Result<(), AttachRefusal> {
    if !attaching.replace
        && fs::symlink_metadata(on_the_board(board, id).join(&source.name)).is_ok()
    {
        return Err(AttachRefusal::AttachedAlready {
            name: source.name.clone(),
        });
    }
    Ok(())
}

pub(crate) fn sources(
    board: &Path,
    id: &NoteId,
    attaching: &Attaching,
) -> Result<Vec<Source>, AttachRefusal> {
    let canonical_board = board.canonicalize().unwrap_or_else(|_| board.to_path_buf());
    let mut sources: Vec<Source> = Vec::new();
    for given in &attaching.sources {
        let Ok(path) = given.canonicalize() else {
            return Err(AttachRefusal::NothingAt {
                path: given.clone(),
            });
        };
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            return Err(AttachRefusal::NoUsableName { path });
        };
        let name = name.to_owned();
        if sources.iter().any(|source| source.name == name) {
            return Err(AttachRefusal::TwoNamed { name });
        }
        if canonical_board.starts_with(&path) {
            return Err(AttachRefusal::HoldsTheBoard { path });
        }
        let picture = if attaching.show_pictures && path.is_file() {
            path.extension()
                .and_then(|extension| extension.to_str())
                .filter(|extension| picture_extension(extension).is_some())
                .map(str::to_ascii_lowercase)
        } else {
            None
        };
        let source = Source {
            path,
            name,
            picture,
        };
        attached_already(board, id, attaching, &source)?;
        sources.push(source);
    }
    Ok(sources)
}

pub(crate) fn staging(board: &Path, id: &NoteId) -> PathBuf {
    board
        .join(ATTACHMENTS_FOLDER)
        .join(STAGING_FOLDER)
        .join(id.as_str())
}

pub(crate) fn stays_on_the_board(board: &Path, id: &NoteId) -> Result<(), AttachRefusal> {
    let files = board.join(ATTACHMENTS_FOLDER);
    let folders = [
        on_the_board(board, id),
        files.join(STAGING_FOLDER),
        staging(board, id),
        files,
    ];
    match folders
        .into_iter()
        .find(|folder| fs::symlink_metadata(folder).is_ok_and(|meta| !meta.is_dir()))
    {
        Some(path) => Err(AttachRefusal::LeadsOutside { path }),
        None => Ok(()),
    }
}

pub(crate) fn fresh_staging(held: &Held, id: &NoteId) -> io::Result<PathBuf> {
    proof_of_the_lock(held, id)?;
    let staging = staging(held.board(), id);
    match fs::remove_dir_all(&staging) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }
    fs::create_dir_all(&staging)?;
    staging.canonicalize()
}

pub(crate) fn end_staging(staging: &Path) -> io::Result<()> {
    fs::remove_dir_all(staging)?;
    if let Some(parent) = staging.parent() {
        let _still_staging_for_another_note = fs::remove_dir(parent);
    }
    Ok(())
}

pub(crate) fn copy(from: &Path, to: &Path, leave_out: &Path) -> io::Result<Vec<PathBuf>> {
    let mut skipped = Vec::new();
    copy_into(from, to, Path::new(""), leave_out, &mut skipped)?;
    Ok(skipped)
}

fn copy_into(
    from: &Path,
    to: &Path,
    at: &Path,
    leave_out: &Path,
    skipped: &mut Vec<PathBuf>,
) -> io::Result<()> {
    let meta = fs::symlink_metadata(from)?;
    if meta.file_type().is_symlink() {
        skipped.push(at.to_path_buf());
        return Ok(());
    }
    if !meta.is_dir() {
        fs::copy(from, to)?;
        return Ok(());
    }
    fs::create_dir(to)?;
    let mut entries: Vec<fs::DirEntry> = fs::read_dir(from)?.collect::<io::Result<_>>()?;
    entries.sort_by_key(fs::DirEntry::file_name);
    for entry in entries.iter().filter(|entry| entry.path() != leave_out) {
        copy_into(
            &entry.path(),
            &to.join(entry.file_name()),
            &at.join(entry.file_name()),
            leave_out,
            skipped,
        )?;
    }
    Ok(())
}

pub(crate) fn is_empty_picture(source: &Source) -> bool {
    source.picture.is_some() && fs::metadata(&source.path).is_ok_and(|meta| meta.len() == 0)
}

pub(crate) fn save_picture(
    board: &Path,
    staging: &Path,
    source: &Source,
) -> io::Result<Option<String>> {
    let Some(extension) = &source.picture else {
        return Ok(None);
    };
    let bytes = fs::read(&source.path)?;
    let Some(name) = picture_name(&bytes, extension) else {
        return Ok(None);
    };
    let assets = board.join(ASSETS_FOLDER);
    let path = assets.join(&name);
    if fs::symlink_metadata(&path).is_err() {
        fs::create_dir_all(&assets)?;
        let staged = staging.join(STAGED_PICTURE);
        fs::write(&staged, &bytes)?;
        fs::rename(&staged, &path)?;
    }
    Ok(Some(format!("{ASSETS_FOLDER}/{name}")))
}

pub(crate) fn put_in_place(held: &Held, staged: &Path, target: &Path) -> io::Result<bool> {
    if fs::symlink_metadata(target).is_err() {
        fs::rename(staged, target)?;
        return Ok(false);
    }
    match held.volume().replacement {
        Replacement::Exchange => {
            platform::exchange(staged, target)?;
            remove(staged)?;
        }
        Replacement::RenameAfterALastLook => {
            let aside = staged.with_extension(REPLACED_EXTENSION);
            fs::rename(target, &aside)?;
            fs::rename(staged, target)?;
            remove(&aside)?;
        }
    }
    Ok(true)
}

fn remove(path: &Path) -> io::Result<()> {
    if fs::symlink_metadata(path)?.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}
