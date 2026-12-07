#[cfg(test)]
mod attached_notes;
mod attachments;
mod board;
mod board_assets;
mod board_copy;
mod board_folders;
mod canvas;
mod config;
#[cfg(test)]
mod crossed_notes;
mod failure;
mod finding;
mod folder;
#[cfg(test)]
mod held_sections;
mod history;
mod ids;
#[cfg(test)]
mod killed_retags;
#[cfg(test)]
mod killed_sections;
pub mod lock;
mod machine;
#[cfg(test)]
mod outside_writers;
#[cfg(test)]
mod recorded_versions;
#[cfg(test)]
mod removed_notes;
mod replace;
mod templates;
mod volume;
mod workspace;
mod workspace_lock;

pub use attachments::{
    ATTACHMENTS_FOLDER, AttachFailure, AttachRefusal, Attached, AttachedFile, Attaching, Attachment,
};
pub use board::{AttachmentFault, Board, FileFaults, NoteFile};
pub use board_assets::Opening;
pub use finding::{LinkTarget, LinkingNote, LinksFrom};
pub use folder::TRASH_FOLDER;
pub use machine::{APP_IDENTIFIER, Machine, WORKSPACE_VARIABLE, canonical};
pub use templates::{TemplateFile, template_file, template_files};
#[cfg(any(test, feature = "volume-seam"))]
pub use volume::{Creation, Replacement, Volume};
pub use wb_model::BOARD_FILE;
pub use workspace::{DEFAULT_LOCK_DEADLINE, Workspace, is_board_folder};
