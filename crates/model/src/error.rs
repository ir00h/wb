use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::config::{HUE_MAX, HUE_MIN};
use crate::id::{BoardId, NoteId, SectionId};
use crate::sections::SectionRef;
use crate::tag::Tag;

#[derive(Debug, Clone, PartialEq, Eq, Error, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(rename = "CoreError"))]
pub enum Error {
    #[error("the workspace folder `{path}` does not exist")]
    WorkspaceNotFound { path: String },
    #[error("there is no board `{board}` in this workspace")]
    BoardNotFound { board: BoardId },
    #[error("there is no note `{note}` on this board")]
    NoteNotFound { note: NoteId },
    #[error(
        "the note `{note}` is in more than one file (`{}`); keep one and remove the others or give them another id",
        files.join("`, `")
    )]
    DuplicateNote { note: NoteId, files: Vec<String> },
    #[error(
        "`{path}` is a link or a folder, not a plain file, and the board writes only to plain files, so nothing was written to it or through it"
    )]
    NotAPlainFile { path: String },
    #[error("the note `{note}` has no version {version}")]
    VersionNotFound { note: NoteId, version: String },
    #[error(
        "the note `{note}` was written, but its version was not recorded: {cause}; its next change records it"
    )]
    NotRecorded { note: NoteId, cause: String },
    #[error("the note `{note}` is on this board already, not in its trash")]
    NoteOnBoard { note: NoteId },
    #[error("there is no note `{note}` in the trash of this board")]
    NotInTrash { note: NoteId },
    #[error("`{path}` already exists")]
    FileExists { path: String },
    #[error("there is no section {section} on this board")]
    SectionNotFound { section: SectionRef },
    #[error("{problem}")]
    Invalid { problem: Invalid },
    #[error(
        "{what} is busy: another program has held it for {waited_ms} ms; nothing was changed, try again"
    )]
    Busy { what: String, waited_ms: u64 },
    #[error("the folder of `{path}` does not support file locks, so nothing was changed")]
    LocksUnsupported { path: String },
    #[error("`{path}` cannot be read as written: {message}")]
    Malformed { path: String, message: String },
    #[error("`{path}`: {message}")]
    Io { path: String, message: String },
    #[error("the window called `{call}` in a way the app does not understand: {message}")]
    BadCall { call: String, message: String },
    #[error("{note} is the card of a board inside {board}, which cannot move to another board")]
    BoardCardStays { note: NoteId, board: BoardId },
    #[error("board {board} already has a note or card with the id {note}")]
    NoteIdTaken { board: BoardId, note: NoteId },
    #[error("board {board} has a folder {path} already; move or delete it first")]
    FolderTaken { board: BoardId, path: String },
    #[error("board {board} has a history for {note} already ({path}); move or delete it first")]
    HistoryTaken {
        board: BoardId,
        note: NoteId,
        path: String,
    },
    #[error("this workspace has no board yet; make one with `wb board add`")]
    NoBoardToOpen,
    #[error(
        "a picture is kept only as png, jpg, gif, webp, avif or svg and not empty; this one is `{extension}` with {size} bytes"
    )]
    PictureRefused { extension: String, size: u64 },
    #[error(
        "\"{path}\" is not a file in a note's folder of this board's files, so it was not opened"
    )]
    OutsideBoardFiles { path: String },
    #[error(
        "the merged text of `{note}` still has a conflict marked (<<<<<<< … >>>>>>>); settle it first"
    )]
    ConflictLeft { note: NoteId },
}

fn quoted(paths: &[String]) -> String {
    let quoted: Vec<String> = paths.iter().map(|path| format!("\"{path}\"")).collect();
    quoted.join(", ")
}

#[derive(Debug, Clone, PartialEq, Eq, Error, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum Invalid {
    #[error("a section needs a name")]
    EmptySectionName,
    #[error("\"{path}\" cannot move into itself or a section inside it")]
    MoveIntoItself { path: String },
    #[error(
        "\"{path}\" holds other sections ({}); remove those first, or remove them with it",
        quoted(inner)
    )]
    HoldsSections { path: String, inner: Vec<String> },
    #[error("the section \"{path}\" its notes would go to is being removed itself")]
    MoveToRemoved { path: String },
    #[error("a section with the id `{id}` is on the board already")]
    SectionIdTaken { id: String },
    #[error("a removed section to bring back cannot be read")]
    UnreadableSection,
    #[error("\"{path}\" cannot be its own next section")]
    OwnNext { path: String },
    #[error("the {axis}: min {min} is above max {max}")]
    SizeBounds {
        axis: String,
        min: String,
        max: String,
    },
    #[error("{message}")]
    LayoutValue { message: String },
    #[error("a section called `{name}` already exists there; pick another name")]
    SectionNameTaken { name: String },
    #[error(
        "the tag `{tag}` is not well formed: a tag is made of lowercase letters, digits, `-`, `_` and `.`, with `/` between its parts"
    )]
    MalformedTag { tag: String },
    #[error("a hue is a number from {HUE_MIN} to {HUE_MAX}")]
    HueOutOfRange,
    #[error("a board needs a name")]
    EmptyBoardName,
    #[error("the note has no tag `{tag}`")]
    NoSuchTag { tag: Tag, tags: Vec<Tag> },
    #[error(
        "the front matter key `{key}` cannot be set this way: the app owns it, or it would not read back as written"
    )]
    UnusableKey { key: String },
    #[error("the card `{note}` was given a position that is not a pair of finite numbers")]
    Position { note: NoteId },
    #[error("the card `{note}` was named twice in one placement")]
    RepeatedCard { note: NoteId },
    #[error(
        "the section `{section}` was given a box that is not four finite numbers with a size of 0 or more"
    )]
    Frame { section: SectionId },
    #[error("the section `{section}` was named twice in one placement")]
    RepeatedSection { section: SectionId },
    #[error("a view needs finite numbers and a zoom above 0")]
    View,
    #[error("`{key}` in the board file is not an object, so nothing was written into it")]
    CanvasNotWritable { key: String },
}
