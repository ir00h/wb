use std::collections::BTreeSet;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use wb_model::{Error, Note, NoteId, Parsed, parse};

use crate::failure::io_failure;

pub const TRASH_FOLDER: &str = ".trash";
const NOTE_EXTENSION: &str = ".md";

#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub name: String,
    pub text: String,
    pub note: Note,
}

impl Found {
    fn is_named_for_its_id(&self) -> bool {
        is_named_for(&self.name, &self.note.id)
    }
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Scan {
    pub notes: Vec<Found>,
    pub strays: Vec<String>,
}

enum Read {
    Note(Box<Found>),
    Stray,
    Missing,
}

fn is_named_for(name: &str, id: &NoteId) -> bool {
    name.strip_suffix(NOTE_EXTENSION)
        .and_then(|stem| stem.strip_suffix(id.as_str()))
        .is_some_and(|rest| rest.ends_with('-'))
}

fn note_file_names(folder: &Path) -> Result<Vec<String>, Error> {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(io_failure(folder)(error)),
    };
    let mut names = Vec::new();
    for entry in entries {
        let entry = entry.map_err(io_failure(folder))?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if !name.ends_with(NOTE_EXTENSION) || name.starts_with('.') {
            continue;
        }
        let kind = entry.file_type().map_err(io_failure(folder))?;
        if kind.is_file() || (kind.is_symlink() && entry.path().is_file()) {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

fn read(folder: &Path, name: String) -> Result<Read, Error> {
    let path = folder.join(&name);
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Read::Missing),
        Err(error) if error.kind() == ErrorKind::InvalidData => return Ok(Read::Stray),
        Err(error) => return Err(io_failure(&path)(error)),
    };
    Ok(match parse(&text) {
        Parsed::Note(note) => Read::Note(Box::new(Found {
            name,
            text,
            note: *note,
        })),
        Parsed::Stray { .. } => Read::Stray,
    })
}

pub fn named(folder: &Path, name: &str) -> Result<Option<Found>, Error> {
    Ok(match read(folder, name.to_owned())? {
        Read::Note(file) => Some(*file),
        Read::Stray | Read::Missing => None,
    })
}

pub fn scan(folder: &Path) -> Result<Scan, Error> {
    let mut scan = Scan::default();
    let names = note_file_names(folder)?;
    #[cfg(test)]
    crate::replace::hook::run(crate::replace::hook::Moment::AfterTheScanListing, folder);
    for name in names {
        match read(folder, name.clone())? {
            Read::Note(file) => {
                let same_id = scan
                    .notes
                    .iter_mut()
                    .find(|other| other.note.id == file.note.id);
                match same_id {
                    None => scan.notes.push(*file),
                    Some(shown) if !shown.is_named_for_its_id() && file.is_named_for_its_id() => {
                        scan.strays.push(std::mem::replace(shown, *file).name);
                    }
                    Some(_) => scan.strays.push(name),
                }
            }
            Read::Stray => scan.strays.push(name),
            Read::Missing => {}
        }
    }
    scan.strays.sort();
    Ok(scan)
}

fn trashed_file_names(board: &Path) -> Vec<String> {
    note_file_names(&board.join(TRASH_FOLDER)).unwrap_or_default()
}

pub fn ids_named_in_the_trash(board: &Path) -> BTreeSet<String> {
    let mut ids = BTreeSet::new();
    for name in trashed_file_names(board) {
        let Some(stem) = name.strip_suffix(NOTE_EXTENSION) else {
            continue;
        };
        ids.extend(
            stem.match_indices('-')
                .map(|(at, _)| stem[at + 1..].to_owned()),
        );
    }
    ids
}

pub fn look_again(folder: &Path, scan: &mut Scan) -> Result<(), Error> {
    for name in note_file_names(folder)? {
        let read_before =
            scan.notes.iter().any(|file| file.name == name) || scan.strays.contains(&name);
        if read_before {
            continue;
        }
        match read(folder, name.clone())? {
            Read::Note(file) if !scan.notes.iter().any(|other| other.note.id == file.note.id) => {
                scan.notes.push(*file);
            }
            Read::Note(_) | Read::Stray => scan.strays.push(name),
            Read::Missing => {}
        }
    }
    scan.strays.sort();
    Ok(())
}

fn the_one_file(id: &NoteId, mut holding: Vec<Found>) -> Result<Option<Found>, Error> {
    if holding.len() > 1 {
        return Err(Error::DuplicateNote {
            note: id.clone(),
            files: holding.into_iter().map(|file| file.name).collect(),
        });
    }
    Ok(holding.pop())
}

fn holding(folder: &Path, id: &NoteId, names: Vec<String>) -> Result<Vec<Found>, Error> {
    let mut holding = Vec::new();
    for name in names {
        if let Read::Note(file) = read(folder, name)?
            && &file.note.id == id
        {
            holding.push(*file);
        }
    }
    Ok(holding)
}

pub fn find(folder: &Path, id: &NoteId) -> Result<Option<Found>, Error> {
    let listed = note_file_names(folder)?;
    #[cfg(test)]
    crate::replace::hook::run(crate::replace::hook::Moment::AfterTheListing, folder);
    let (named, other): (Vec<String>, Vec<String>) =
        listed.into_iter().partition(|name| is_named_for(name, id));
    let named = holding(folder, id, named)?;
    if named.is_empty() {
        the_one_file(id, holding(folder, id, other)?)
    } else {
        the_one_file(id, named)
    }
}

pub fn trash(board: &Path) -> Result<Vec<Found>, Error> {
    let folder = board.join(TRASH_FOLDER);
    let mut newest: Vec<(SystemTime, Found)> = Vec::new();
    for name in trashed_file_names(board) {
        let Read::Note(file) = read(&folder, name)? else {
            continue;
        };
        let changed = fs::metadata(folder.join(&file.name))
            .and_then(|entry| entry.modified())
            .unwrap_or(UNIX_EPOCH);
        match newest
            .iter_mut()
            .find(|(_, kept)| kept.note.id == file.note.id)
        {
            Some(kept) if kept.0 <= changed => *kept = (changed, *file),
            Some(_) => {}
            None => newest.push((changed, *file)),
        }
    }
    Ok(newest.into_iter().map(|(_, file)| file).collect())
}

pub fn trashed(board: &Path, id: &NoteId) -> Result<Option<Found>, Error> {
    Ok(trash(board)?.into_iter().find(|file| &file.note.id == id))
}
