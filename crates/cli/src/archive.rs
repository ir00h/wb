use std::collections::BTreeSet;
use std::path::Path;

use clap::Args;
use serde::Serialize;
use wb_core::NoteFile;
use wb_model::{Change, Error, Op, Place, SectionId, SectionRef, Tag};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result, fail};
use crate::git::{self, Branch};
use crate::note::{FilterArgs, NotesFrom, filtered, live};
use crate::notes::{branch_of, label, section_of};
use crate::output::{count, list_or_dash};
use crate::places::Places;

pub const ABOUT: &str = "Move notes into the board's archive section: by tag, by branch, by section, or those whose branch is merged or gone";

pub const LONG_ABOUT: &str = "Move notes into the board's archive section by rewriting their `section:` line; the app moves the cards. Nothing is deleted, and the board's rules note is never archived. Pick the notes with --tag (repeat it: a note needs every one), --here (the current branch's tag), --section (with the sections inside it) or --merged; several of them must all match, and at least one is required. Notes already in the archive section are skipped.

--merged picks notes tagged `branch/<name>` whose branch is finished in the linked repository: gone (no local or remote branch of that name) or merged (its history is part of the default branch, origin/HEAD else main or master; it is not the default branch, no worktree has it checked out, and something was committed to it since it was made). A local branch nothing was ever committed to stays open. When no linked repository can be read, nothing is archived.

A board without an archive section is refused; `wb section set-archive <section>` names one.

JSON: {board, archiveSection, dryRun, moved: [{id, title, from, path}], skipped: [id], branches: [{tag, state}]}; `state` is gone, merged or open, listed with --merged only.";

pub const EXAMPLES: &str = "\
Examples:
  wb --workspace boards --board garden archive --merged --dry-run
  wb --workspace boards --board garden archive --tag branch/feature-x
  wb --workspace boards --board garden archive --here --tag plan
  wb --workspace boards --board garden archive --section Done";

#[derive(Args)]
pub struct ArchiveArgs {
    #[arg(
        long = "tag",
        value_name = "TAG",
        help = "Notes with this tag. Repeat for notes that carry every one"
    )]
    tags: Vec<String>,
    #[arg(long, help = "Notes tagged with the current git branch")]
    here: bool,
    #[arg(
        long,
        value_name = "SECTION",
        help = "Notes in this section and the sections inside it"
    )]
    section: Option<String>,
    #[arg(
        long,
        help = "Notes whose branch is merged into the default branch, or gone"
    )]
    merged: bool,
    #[arg(long, help = "List what would move, and move nothing")]
    dry_run: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Archived {
    pub board: String,
    pub archive_section: String,
    pub dry_run: bool,
    pub moved: Vec<MovedNote>,
    pub skipped: Vec<String>,
    pub branches: Vec<BranchState>,
}

#[derive(Debug, Serialize)]
pub struct MovedNote {
    pub id: String,
    pub title: String,
    pub from: Option<String>,
    pub path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Gone,
    Merged,
    Open,
}

#[derive(Debug, Serialize)]
pub struct BranchState {
    pub tag: String,
    pub state: State,
}

pub fn run(cx: &Context, args: ArchiveArgs) -> Result<()> {
    crate::output::emit(cx.json, &archive(cx, args)?, render)
}

fn archive(cx: &Context, args: ArchiveArgs) -> Result<Archived> {
    if args.tags.is_empty() && !args.here && args.section.is_none() && !args.merged {
        fail!("say which notes to archive: --tag <tag>, --here, --section <section> or --merged")
    }
    let board = cx.board()?;
    let places = Places::new(&board.board.config()?);
    let Some(archive) = places.archive.clone() else {
        fail!(
            "board {} has no archive section; choose one with `wb section set-archive <section>`",
            board.id
        )
    };
    let archive_path = places
        .sections
        .path_of(&archive)
        .map(|path| path.to_string())
        .unwrap_or_default();
    let filter = FilterArgs {
        section: args.section,
        exact: false,
        tags: args.tags,
        here: args.here,
        from: NotesFrom::default(),
        stack: None,
    };
    let mut picked = filtered(cx, &board, &filter)?;
    picked.sort_by(|one, other| one.name.cmp(&other.name));
    let branches = if args.merged {
        branch_states(&cx.linked_repositories(&board)?, &board.board.notes()?)?
    } else {
        Vec::new()
    };
    let finished = |file: &NoteFile| {
        file.note.tags.iter().any(|tag| {
            branches
                .iter()
                .any(|branch| branch.tag == tag.as_str() && branch.state != State::Open)
        })
    };
    let (mut moved, mut skipped) = (Vec::new(), Vec::new());
    for file in picked.iter().filter(|file| !args.merged || finished(file)) {
        if places.in_archive(file) {
            skipped.push(file.note.id.to_string());
            continue;
        }
        let path = if args.dry_run {
            file.path.display().to_string()
        } else {
            move_into(&board, file, &archive)?
        };
        moved.push(MovedNote {
            id: file.note.id.to_string(),
            title: label(&file.note),
            from: section_of(&file.note),
            path,
        });
    }
    Ok(Archived {
        board: board.id.to_string(),
        archive_section: archive_path,
        dry_run: args.dry_run,
        moved,
        skipped,
        branches,
    })
}

fn move_into(board: &BoardRef, file: &NoteFile, archive: &SectionId) -> Result<String> {
    let placement = &file.note.placement;
    let op = Op::MoveNote {
        note: file.note.id.clone(),
        place: Change {
            base: None,
            to: Place {
                section: Some(SectionRef::Id {
                    id: archive.clone(),
                }),
                stack: placement.stack.clone(),
                order: placement.order,
            },
        },
    };
    let gone = || {
        Failure(format!(
            "the note {} went away while it was being archived",
            file.note.id
        ))
    };
    match board.board.apply(op) {
        Ok(_) => {}
        Err(Error::NoteNotFound { .. }) => return Err(gone()),
        Err(other) => return Err(other.into()),
    }
    let written = live(board, file.note.id.as_str()).map_err(|_| gone())?;
    Ok(written.path.display().to_string())
}

fn branch_states(repositories: &[String], notes: &[NoteFile]) -> Result<Vec<BranchState>> {
    if repositories.is_empty() {
        fail!(
            "--merged needs to know the project's branches, and no repository is linked to the board; link one with `wb board link`"
        )
    }
    let readable: Vec<(&Path, Vec<Branch>)> = repositories
        .iter()
        .map(Path::new)
        .filter_map(|repository| Some((repository, git::branches(repository)?)))
        .collect();
    if readable.is_empty() {
        fail!(
            "the linked {} cannot be read ({}), so nothing was archived",
            if repositories.len() == 1 {
                "repository"
            } else {
                "repositories"
            },
            repositories.join(", ")
        )
    }
    let tags: BTreeSet<String> = notes
        .iter()
        .flat_map(|file| file.note.tags.iter().map(ToString::to_string))
        .collect();
    Ok(tags
        .into_iter()
        .filter_map(|tag| {
            let state = state_of(&readable, branch_of(&tag)?);
            Some(BranchState { tag, state })
        })
        .collect())
}

fn named(branch: &Branch, name: &str) -> bool {
    Tag::new(&branch.name).is_some_and(|tag| tag.as_str() == name)
}

fn state_of(repositories: &[(&Path, Vec<Branch>)], name: &str) -> State {
    let (mut exists, mut merged, mut open) = (false, false, false);
    for (repository, branches) in repositories {
        let matching: Vec<&Branch> = branches.iter().filter(|b| named(b, name)).collect();
        let Some(first) = matching.first() else {
            continue;
        };
        exists = true;
        let default = git::default_branch(repository, branches);
        let is_default = default.as_ref().is_some_and(|branch| named(branch, name));
        let checked_out = git::checked_out(repository)
            .iter()
            .any(|branch| Tag::new(branch).is_some_and(|tag| tag.as_str() == name));
        let tip = matching.iter().find(|branch| branch.local).unwrap_or(first);
        let merged_into_default = default
            .as_ref()
            .is_some_and(|into| git::is_merged(repository, &tip.reference, &into.reference));
        if is_default
            || checked_out
            || !merged_into_default
            || !git::was_committed_to(repository, tip)
        {
            open = true;
        } else {
            merged = true;
        }
    }
    match (exists, merged && !open) {
        (false, _) => State::Gone,
        (true, true) => State::Merged,
        (true, false) => State::Open,
    }
}

fn render(done: &Archived) -> String {
    let mut out = Vec::new();
    if !done.branches.is_empty() {
        let of = |state: State| -> Vec<String> {
            done.branches
                .iter()
                .filter(|branch| branch.state == state)
                .map(|branch| branch.tag.clone())
                .collect()
        };
        out.push(format!(
            "Branches gone: {}; merged: {}; open: {}",
            list_or_dash(&of(State::Gone)),
            list_or_dash(&of(State::Merged)),
            list_or_dash(&of(State::Open))
        ));
    }
    if done.moved.is_empty() {
        out.push(format!("Nothing to move to {}", done.archive_section));
    } else {
        let verb = if done.dry_run { "Would move" } else { "Moved" };
        out.push(format!(
            "{verb} {} to {}:",
            count(done.moved.len(), "note", "notes"),
            done.archive_section
        ));
        out.extend(done.moved.iter().map(|moved| {
            format!(
                "  {}  {}  (from {})",
                moved.id,
                moved.title,
                moved.from.as_deref().unwrap_or("no section")
            )
        }));
    }
    if !done.skipped.is_empty() {
        out.push(format!("Already there: {}", done.skipped.join(", ")));
    }
    out.join("\n")
}
