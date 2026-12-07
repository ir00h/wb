#![cfg_attr(not(any(test, feature = "ts")), no_std)]

extern crate alloc;

mod attachment;
mod base64;
mod board_calls;
mod board_edit;
mod board_file;
mod board_files;
mod calls;
mod canvas;
mod config;
mod config_edit;
mod edit;
mod error;
mod finding;
mod hash;
mod history;
mod id;
mod layout;
mod links;
pub mod log_line;
mod merge;
mod move_record;
mod note;
mod note_content;
mod request;
mod section_edit;
mod section_path;
mod sections;
mod shown_history;
mod stack_order;
mod starter_rules;
mod tag;
mod template;
pub mod text;
mod wire;
mod workspace_edit;

pub use attachment::{
    ATTACHMENTS_FOLDER, ATTACHMENTS_HEADING, NotAnAttachment, attachment_entry, attachment_link,
    attachment_links, attachment_parts, with_attachments_listed,
};
pub use base64::Base64Bytes;
pub use board_calls::{
    CopyNotes, CreateBoard, ListedBoard, MergeVersions, NoteOfBoard, NoteTitles, OneBoard,
    OpenBoardFile, OpenLink, Picture, ReadImage, RenameBoard, SaveBoard, SaveImage, SearchNotes,
    TwoVersions, UpdateConfig, VersionOfNote,
};
pub use board_edit::{BoardSettings, BoardState, board_inverse, board_name, set_board};
pub use board_file::{BOARD_FILE, BOARD_FORMAT_VERSION, BoardFile};
pub use board_files::{
    ASSETS_FOLDER, FileKind, FileOpening, is_picture_name, picture_extension, picture_media_type,
    picture_name, runs_when_opened,
};
pub use calls::{
    ApplyOp, BOARD_EVENT, BOARD_HEALTH_EVENT, BoardHealth, BoardUpdate, Boards, CALLS,
    CLOSE_REQUESTED_EVENT, CallFailure, CallShape, CloseAnswer, Handler, OpenBoard, TITLE_BAR,
    TitleBar, call_shapes, dispatch, event_shapes,
};
pub use canvas::{
    Canvas, CardPlace, CardPosition, Frame, Point, SAME_POSITION_WITHIN, SavedView,
    SectionPosition, StoredCard, StoredFrame, StoredIn, UNCOLOURED_HUE,
};
pub use config::{
    BoardConfig, CONFIG_FILE, CONFIG_VERSION, HUE_MAX, HUE_MIN, Retag, SectionEntry, TagColour,
    TagLook,
};
pub use config_edit::apply_config_edit;
pub use edit::{
    NoteState, Refused, StaleBase, edit_note, extra_keys, inverse, move_note, set_keys,
};
pub use error::{Error, Invalid};
pub use finding::{Backlink, Query, WorkspaceHit, backlink_from, label, line_holding};
pub use hash::sha256_hex;
pub use history::{Author, Event, HISTORY_FOLDER, History, IDLE_MS, Version, VersionId};
pub use id::{BOARD_FOLDER_MAX_BYTES, BoardId, ITEM_ID_MAX_CHARS, IdError, NoteId, SectionId};
pub use layout::{
    LayoutKey, LayoutSetting, MAX_COLUMNS, MAX_SIZE, adjusted, describe, layout_setting, tidied,
    unreadable,
};
pub use links::{Link, links_in};
pub use merge::{MergeDraft, Merged, has_conflicts, merge_lines};
pub use move_record::{MoveRecord, Spot};
pub use note::{
    KNOWN_KEYS, Note, NoteKind, Parsed, Placement, attachments_retargeted, clean_body, clean_title,
    copy_as, file_name, is_plain_key, parse, render, render_content, slug, with_content,
};
pub use note_content::{CardKind, CopiedNote, NoteContent, NoteCopy};
pub use request::{REQUEST_TTL_MS, Request, TIDY};
pub use section_edit::{
    LayoutChange, MovedNote, NoteBack, Removal, RemovedSection, Role, SectionChange,
    SectionSettings, change_sections, inside, layout_of, next_of, role_of, section_inverse,
};
pub use section_path::{
    EmptySectionPath, SECTION_SEPARATOR, SectionPath, same_section_name, section_name,
};
pub use sections::{Follow, Placed, SectionNode, SectionRef, SectionTree};
pub use shown_history::{MergeRefusal, NoteVersion, ShownHistory};
pub use stack_order::{ORDER_STEP, order_at};
pub use starter_rules::{STARTER_RULES_TITLE, StarterRules, rules_heading, starter_rules};
pub use tag::{EmptyTag, LookAlike, Tag, first_look_alike};
pub use template::{
    Applied, BUILT_IN_TEMPLATES, Template, TemplateSection, TemplateTag, apply_template,
    is_template_name, parse_template,
};
pub use wire::{
    BoardEvent, BoardInfo, BoardSnapshot, BodyChange, Change, DraftSection, ExtraChange, ExtraKey,
    KeysEdit, NoteCard, NoteDraft, NoteEdit, Op, Outcome, Place, TagHue, TagsChange, diff,
};
pub use workspace_edit::{Undo, WorkspaceOp, WorkspaceOutcome, workspace_inverse};
