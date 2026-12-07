mod add;
mod edit;
mod history;
mod list;
mod mv;
mod set;
mod show;
mod stack;
mod trash;

use std::fs;
use std::io::{IsTerminal, Read};
use std::path::PathBuf;

use clap::{Args, Subcommand};
use wb_core::NoteFile;
use wb_model::{Error, NoteId};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result};
use crate::output::emit;

pub use list::{FilterArgs, NotesFrom, filtered};

const STDIN_PATH: &str = "-";

#[derive(Subcommand)]
pub enum NoteCommand {
    #[command(
        about = "List the notes of the board",
        long_about = "List the notes of the board, sorted by section and title. The board's rules note is left out unless --rules.\n\nJSON: [{id, title, section, stack, order, tags, path}]; `stack` and `order` are null for a note in no stack or without a place given by hand.",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note list --section Beds\n  wb --workspace boards --board garden note list --tag plan --tag watering\n  wb --workspace boards --board garden note list --section Beds --exact --json"
    )]
    List {
        #[command(flatten)]
        filter: FilterArgs,
    },
    #[command(
        about = "Show a note: its front matter, body, backlinks and attachments",
        disable_version_flag = true,
        long_about = "Show a note: its front matter, its body, what it links to, what links to it from its board, and the files attached to it. With --version, what that version of its history says (`wb note history`), without changing the note.\n\nJSON: {version, head, created, stack, order, id, board, path, title, body, section, tags, source, kind, opens, extra: {key: value}, links: [{target, board, id, label, exists, title}], backlinks: [{board, id, title, section, path, label}], attachments: [{name, link, path, folder}]}; `version` is the one shown, `created` when the note was made (ms since 1970)."
    )]
    Show {
        #[arg(help = "The note: `id`, or `board#id`")]
        id: String,
        #[arg(
            long = "version",
            id = "at_version",
            value_name = "VERSION",
            help = "Show this version of the note (`v3`) instead of its head"
        )]
        at_version: Option<String>,
    },
    #[command(
        about = "List the versions of a note, oldest first",
        long_about = "List the versions of a note, oldest first: each change to what it says (title, text, tags, source, other keys, never where it sits), from the app, wb, an agent or another program, kept in the board's .history/<id>/. Typing in the app is one version per editing session; every wb command that changes a note makes one. The head, marked *, is what the note says now; `wb note head` moves it, and editing from an older head starts a branch, so nothing is lost.\n\nJSON: {id, board, head, created, versions: [{v, id, parents, at, author, sealed, copiedFrom, title, head}]}; `v` is a version's label (its place in the history), `id` its lasting id; both name it in `wb note show --version` and `wb note head`; `at` and `created` are ms since 1970, `author` is app, wb, agent:<name> or outside.",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note history n3\n  wb --workspace boards --board garden note show n3 --version v2\n  wb --workspace boards --board garden note head n3 v2"
    )]
    History {
        #[arg(help = "The note: `id`, or `board#id`")]
        id: String,
    },
    #[command(
        about = "Make a version of a note its head: the note says what that version says",
        long_about = "Make a version of a note its head (`wb note history` lists them): the note file takes what that version says (title, text, tags, source and other keys) and stays where it sits, in its section. The versions after it stay in the history, so the head can be moved back. The app shows the change.\n\nJSON: {id, board, head, path, title}"
    )]
    Head {
        #[arg(help = "The note: `id`, or `board#id`")]
        id: String,
        #[arg(
            id = "to_version",
            value_name = "VERSION",
            help = "The version, like `v2`, or its id"
        )]
        to_version: String,
    },
    #[command(
        about = "Merge two versions of a note into a new head with both as parents",
        long_about = history::MERGE_ABOUT,
        after_long_help = history::MERGE_EXAMPLES
    )]
    Merge {
        #[arg(help = "The note: `id`, or `board#id`")]
        id: String,
        #[arg(help = "The first version, like `v4` (its text comes first in a conflict)")]
        a: String,
        #[arg(help = "The second version, like `v5`")]
        b: String,
        #[arg(
            long,
            help = "Print the merge draft, conflicts marked, and change nothing"
        )]
        draft: bool,
        #[command(flatten)]
        body: BodyArgs,
    },
    #[command(
        about = "Put notes into a stack, or move a note within its stack",
        long_about = "Put notes into a stack: a named pile of notes inside one section, which the app shows as one card. A stack exists while a note names it (the `stack` key); the same name in two sections is two stacks. The notes must be in one section, or --section moves them there first. Without an order given by hand the newest note is on top; --top and --bottom put the notes there, in the order given, and --order sets one note's number (lower is nearer the top), which orders the stack by hand. Given one note already in a stack and no --name, it is moved within that stack.\n\nJSON: {board, stack, section, notes: [{id, title, section, stack, order, tags, path}]}, notes top first.",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note stack n1 n2 n3 --name Pile\n  wb --workspace boards --board garden note stack n4 --name Pile --top\n  wb --workspace boards --board garden note stack n2 --bottom"
    )]
    Stack(stack::StackArgs),
    #[command(
        about = "Take notes out of their stack, or dissolve a stack",
        long_about = "Take notes out of their stack; they stay in their section, as cards of their own. With --name, every note of that stack is taken out (--section says which, when several sections have a stack of that name).\n\nJSON: {board, notes: [id]}",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note unstack n3\n  wb --workspace boards --board garden note unstack --name Pile --section Beds"
    )]
    Unstack {
        #[arg(help = "The notes: `id`, or `board#id`")]
        ids: Vec<String>,
        #[arg(long, value_name = "NAME", help = "Dissolve the stack of this name")]
        name: Option<String>,
        #[arg(
            long,
            value_name = "SECTION|none",
            help = "With --name: the section the stack is in"
        )]
        section: Option<String>,
    },
    #[command(
        about = "Add a note. The body comes from --body, --file or stdin",
        long_about = "Add a note. The body comes from --body, --file (`-` for stdin) or stdin when it is not a terminal. Without --title, a body that starts with a `# Heading` line gives the title. The board's automatic tags are added (`branch` adds the current branch's tag), and a note without --section goes into the board's default section.\n\nRefused: a section the config lacks (unless --create), a tag that is not well formed (lowercase words joined by -, with / for a namespace, like plan or ticket/abc-12), a tag close to an existing one such as `plans` beside `plan` (unless --new-tag), a [[link]] to a note that does not exist (unless --allow-broken-links).\n\nPrints the new id and file. JSON: {id, path, board, section, stack, order, tags}",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note add --title \"Plant list\" --body \"Beans and peas.\"\n  wb --workspace boards --board garden note add --title \"Seed order\" --section Beds --tag plan\n  cat plan.md | wb --workspace boards --board garden note add --source \"garden diary\""
    )]
    Add(AddArgs),
    #[command(
        about = "Change a note's tags, source or other front matter keys",
        long_about = "Change a note's tags, its source, or other front matter keys (`--key supersedes=n1`; an empty value, `--key supersedes=`, removes the key). The keys the app owns cannot be set with --key: id, kind and board (what the note is), tags and source (use --add-tag, --rm-tag, --source), and section, stack and order (where it sits: `wb note mv`).\n\nJSON: {id, path, tags, source, extra: {key: value}}",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note set n3 --add-tag watering --rm-tag plan\n  wb --workspace boards --board garden note set n3 --key supersedes=n1 --source \"garden diary, 17 Nov\""
    )]
    Set {
        #[arg(help = "The note: `id`, or `board#id`")]
        id: String,
        #[arg(
            long = "add-tag",
            value_name = "TAG",
            help = "Add a tag. Repeat for more"
        )]
        add_tags: Vec<String>,
        #[arg(
            long = "rm-tag",
            value_name = "TAG",
            help = "Take a tag off. Repeat for more"
        )]
        rm_tags: Vec<String>,
        #[arg(long, help = "Where the note came from, shown small on the card")]
        source: Option<String>,
        #[arg(
            long = "key",
            value_name = "NAME=VALUE",
            help = "A front matter key, as `name=value`. Repeat for more"
        )]
        keys: Vec<String>,
        #[arg(long, help = "Accept a tag that is close to an existing one")]
        new_tag: bool,
    },
    #[command(
        about = "Move a note to another section, or to another board",
        long_about = "Move a note to another section (`--section none` for none); the app moves its card. A note that changes section leaves its stack and its place in the old section's order. With --to-board the file, and the pictures it shows, move to another board, with its versions and attachments. The source board's app then shows the card as deleted, because its file is gone.\n\nJSON: {id, board, path, section, rewritten: [board#id], attachments, left_stack}; `attachments` is true when files/<id>/ moved too, and `left_stack` names the stack the note left.",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note mv n3 --section \"Beds / Spring\"\n  wb --workspace boards --board garden note mv n3 --section \"Shed / Pots\" --create\n  wb --workspace boards --board garden note mv n3 --to-board kitchen/recipes --section Inbox"
    )]
    Mv {
        #[arg(help = "The note: `id`, or `board#id`")]
        id: String,
        #[arg(
            long,
            value_name = "SECTION|none",
            help = "The section: a path, an id, or `none` [default with --to-board: the board's default section]"
        )]
        section: Option<String>,
        #[arg(long, value_name = "BOARD", help = "Move the note to this board")]
        to_board: Option<String>,
        #[arg(
            long,
            help = "Add the section, and the sections above it, when the config lacks them"
        )]
        create: bool,
    },
    #[command(
        about = "Copy a note as a note of its own, with a new id",
        long_about = "Copy a note as a note of its own, with a new id: its title, text, tags, source and other keys are copied, and so are its attachments (files/<id>/), under the copy's id, with the links to them. It is placed anew: in the original's section, or --section, or on another board with --to-board (in that board's default section unless --section), where its pictures go along. What the original is stays its own: the copy of the board's rules is a plain note, the copy of a board card opens a board of its own once it is opened in the app.\n\nJSON: {id, of, board, path, section, attachments}; `attachments` is true when files were copied.",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note copy n3\n  wb --workspace boards --board garden note copy n3 --section \"Beds / Spring\"\n  wb --workspace boards --board garden note copy n3 --to-board kitchen/recipes"
    )]
    Copy {
        #[arg(help = "The note: `id`, or `board#id`")]
        id: String,
        #[arg(
            long,
            value_name = "SECTION|none",
            help = "The copy's section: a path, an id, or `none` [default: the original's; with --to-board, the board's default section]"
        )]
        section: Option<String>,
        #[arg(long, value_name = "BOARD", help = "Put the copy on this board")]
        to_board: Option<String>,
        #[arg(
            long,
            help = "Add the section, and the sections above it, when the config lacks them"
        )]
        create: bool,
    },
    #[command(
        about = "Move a note on to the next section of its section, as ⌘Enter does in the app",
        long_about = "Move a note to the next section of the section it is in: the one the section's `next` in board.config.json names, where the app's ⌘Enter moves a note too. It goes to the bottom there, out of its stack and its place in the old section's order; the app moves its card. A note in no section, or in a section without a next one, is refused. Notes still move anywhere with `wb note mv`.\n\nJSON: {id, board, path, from, section, next}; `from` and `section` are paths, `next` the id of the section it is in now.",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note next n3"
    )]
    Next {
        #[arg(help = "The note: `id`, or `board#id`")]
        id: String,
    },
    #[command(
        about = "Delete a note: its file moves to the board's .trash",
        long_about = "Delete a note: its file moves to the board's .trash folder; its attachments move to .trash/files/<id>. `wb note restore` brings both back. The board's rules note is deleted only with --force.\n\nJSON: {id, board, trashed, attachments}; `attachments` is where they went, or null.",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note rm n3\n  wb --workspace boards --board garden note restore n3"
    )]
    Rm {
        #[arg(help = "The note: `id`, or `board#id`")]
        id: String,
        #[arg(long, help = "Delete it also when it is the board's rules")]
        force: bool,
    },
    #[command(
        about = "Bring a deleted note back from the board's .trash",
        long_about = "Bring a deleted note back from the board's .trash folder, with its attachments. `wb note list --deleted` lists what can be restored.\n\nJSON: {id, board, path, section, attachments}; `attachments` is true when they came back too.",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note list --deleted\n  wb --workspace boards --board garden note restore n3"
    )]
    Restore {
        #[arg(help = "The note's id")]
        id: String,
    },
    #[command(
        about = "Replace a note's title or body, or add to its body",
        long_about = "Replace a note's title and/or body, or with --append add text to the end of its body as a new paragraph. The text comes from --body or --file (`-` for stdin). Without --title it also comes from stdin when that is not a terminal; empty stdin counts as no text. With --title, text on stdin is ignored unless --file - or --append is given, so changing a title never replaces the body by accident. --append always asks for text: from --body, --file or stdin, with or without --title; without any, nothing is changed. Links in the new text must reach existing notes unless --allow-broken-links.\n\nJSON: {id, path, title}",
        after_long_help = "Examples:\n  wb --workspace boards --board garden note edit n3 --title \"Plant list, spring\"\n  echo \"Add peas.\" | wb --workspace boards --board garden note edit n3 --append"
    )]
    Edit {
        #[arg(help = "The note: `id`, or `board#id`")]
        id: String,
        #[arg(long, help = "The new title")]
        title: Option<String>,
        #[command(flatten)]
        body: BodyArgs,
        #[arg(
            long,
            help = "Add the text to the end of the body instead of replacing it"
        )]
        append: bool,
        #[arg(long, help = "Accept links to notes that do not exist")]
        allow_broken_links: bool,
    },
}

#[derive(Args)]
pub struct AddArgs {
    #[arg(
        long,
        help = "The note's title [default: a `# Heading` that starts the body]"
    )]
    title: Option<String>,
    #[arg(
        long,
        value_name = "SECTION",
        help = "The section: a path like `Beds / Spring`, an id, or `none` [default: the board's default section]"
    )]
    section: Option<String>,
    #[arg(long = "tag", value_name = "TAG", help = "A tag. Repeat for more")]
    tags: Vec<String>,
    #[arg(long, help = "Where the note came from, shown small on the card")]
    source: Option<String>,
    #[command(flatten)]
    body: BodyArgs,
    #[arg(
        long,
        help = "Add the section, and the sections above it, when the config lacks them"
    )]
    create: bool,
    #[arg(
        long,
        help = "Accept a tag that is close to an existing one (`plans` beside `plan`)"
    )]
    new_tag: bool,
    #[arg(long, help = "Accept links to notes that do not exist")]
    allow_broken_links: bool,
    #[arg(
        long,
        value_name = "NAME",
        help = "Put the note onto this stack in its section, making the stack when no note names it yet"
    )]
    stack: Option<String>,
    #[arg(
        long,
        value_name = "N",
        requires = "stack",
        help = "With --stack: its place in the stack, a number (lower is nearer the top) [default: on top, as the newest]"
    )]
    order: Option<f64>,
}

impl AddArgs {
    fn into_request(self) -> Result<add::NewNote> {
        Ok(add::NewNote {
            title: self.title,
            section: self.section,
            create: self.create,
            new_tag: self.new_tag,
            stack: self.stack,
            order: self.order,
            tags: self.tags,
            source: self.source.unwrap_or_default(),
            body: read_body(self.body)?,
            allow_broken_links: self.allow_broken_links,
        })
    }
}

#[derive(Args)]
pub struct BodyArgs {
    #[arg(long, conflicts_with = "file", help = "The body text")]
    body: Option<String>,
    #[arg(
        long,
        value_name = "PATH",
        help = "Read the body from this file, `-` for stdin"
    )]
    file: Option<PathBuf>,
}

pub fn run(cx: &Context, command: NoteCommand) -> Result<()> {
    match command {
        NoteCommand::List { filter } => emit(cx.json, &list::list(cx, &filter)?[..], list::render),
        NoteCommand::Show { id, at_version } => emit(
            cx.json,
            &show::show(cx, &id, at_version.as_deref())?,
            show::render,
        ),
        NoteCommand::History { id } => emit(
            cx.json,
            &history::history(cx, &id)?,
            history::render_history,
        ),
        NoteCommand::Head { id, to_version } => emit(
            cx.json,
            &history::head(cx, &id, &to_version)?,
            history::render_head,
        ),
        NoteCommand::Merge {
            id,
            a,
            b,
            draft,
            body,
        } => run_merge(cx, &id, (&a, &b), draft, body),
        NoteCommand::Stack(args) => emit(
            cx.json,
            &stack::stack(cx, &args.into_request())?,
            stack::render_stacked,
        ),
        NoteCommand::Unstack { ids, name, section } => emit(
            cx.json,
            &stack::unstack(cx, &ids, name.as_deref(), section.as_deref())?,
            stack::render_unstacked,
        ),
        NoteCommand::Add(args) => emit(cx.json, &add::add(cx, args.into_request()?)?, add::render),
        NoteCommand::Set {
            id,
            add_tags,
            rm_tags,
            source,
            keys,
            new_tag,
        } => {
            let change = set::NoteChange {
                add_tags,
                rm_tags,
                source,
                keys,
                new_tag,
            };
            emit(cx.json, &set::set(cx, &id, change)?, set::render)
        }
        NoteCommand::Mv {
            id,
            section,
            to_board,
            create,
        } => {
            let to = mv::Destination {
                section: section.as_deref(),
                board: to_board.as_deref(),
                create,
            };
            emit(cx.json, &mv::move_note(cx, &id, &to)?, mv::render_moved)
        }
        NoteCommand::Copy {
            id,
            section,
            to_board,
            create,
        } => {
            let to = mv::Destination {
                section: section.as_deref(),
                board: to_board.as_deref(),
                create,
            };
            emit(cx.json, &mv::copy(cx, &id, &to)?, mv::render_copied)
        }
        NoteCommand::Next { id } => emit(cx.json, &mv::move_next(cx, &id)?, mv::render_moved_on),
        NoteCommand::Rm { id, force } => emit(
            cx.json,
            &trash::remove(cx, &id, force)?,
            trash::render_removed,
        ),
        NoteCommand::Restore { id } => {
            emit(cx.json, &trash::restore(cx, &id)?, trash::render_restored)
        }
        NoteCommand::Edit {
            id,
            title,
            body,
            append,
            allow_broken_links,
        } => run_edit(cx, &id, title, body, append, allow_broken_links),
    }
}

fn run_merge(
    cx: &Context,
    id: &str,
    (a, b): (&str, &str),
    draft: bool,
    body: BodyArgs,
) -> Result<()> {
    if draft {
        return emit(
            cx.json,
            &history::merge_draft(cx, id, a, b)?,
            history::render_merge_draft,
        );
    }
    let text = read_body(body)?;
    emit(
        cx.json,
        &history::merge(cx, id, a, b, text)?,
        history::render_merged,
    )
}

fn run_edit(
    cx: &Context,
    id: &str,
    title: Option<String>,
    body: BodyArgs,
    append: bool,
    allow_broken_links: bool,
) -> Result<()> {
    let body = if title.is_some() && !append {
        read_given_body(body)?
    } else {
        read_body(body)?
    };
    emit(
        cx.json,
        &edit::edit(cx, id, title, body, append, allow_broken_links)?,
        edit::render,
    )
}

pub(crate) fn read_body(args: BodyArgs) -> Result<Option<String>> {
    if args.body.is_some() || args.file.is_some() || std::io::stdin().is_terminal() {
        return read_given_body(args);
    }
    Ok(Some(read_stdin()?).filter(|text| !text.trim().is_empty()))
}

fn read_given_body(args: BodyArgs) -> Result<Option<String>> {
    if args.body.is_some() {
        return Ok(args.body);
    }
    match args.file {
        Some(path) if path.as_os_str() == STDIN_PATH => read_stdin().map(Some),
        Some(path) => fs::read_to_string(&path)
            .map(Some)
            .map_err(|error| Failure(format!("could not read {}: {error}", path.display()))),
        None => Ok(None),
    }
}

fn read_stdin() -> Result<String> {
    let mut text = String::new();
    std::io::stdin()
        .read_to_string(&mut text)
        .map_err(|error| Failure(format!("could not read stdin: {error}")))?;
    Ok(text)
}

pub(crate) fn note_ref(cx: &Context, text: &str) -> Result<(BoardRef, String)> {
    match text.trim().rsplit_once('#') {
        Some((board, id)) => Ok((cx.board_named(board)?, id.trim().to_owned())),
        None => Ok((cx.board()?, text.trim().to_owned())),
    }
}

pub(crate) fn not_found(board: &BoardRef, id: &str) -> Failure {
    let in_the_trash = board
        .board
        .trashed()
        .is_ok_and(|trashed| trashed.iter().any(|file| file.note.id.as_str() == id));
    if in_the_trash {
        return Failure(format!(
            "there is no note {id} on board {}; it is in the trash, and `wb note restore {id}` brings it back",
            board.id
        ));
    }
    Failure(format!(
        "there is no note {id} on board {}; `wb note list` shows the notes there are",
        board.id
    ))
}

pub fn live(board: &BoardRef, id: &str) -> Result<NoteFile> {
    let Ok(note_id) = NoteId::parse(id) else {
        return Err(not_found(board, id));
    };
    match board.board.note_file(&note_id) {
        Ok(file) => Ok(file),
        Err(Error::NoteNotFound { .. }) => Err(not_found(board, id)),
        Err(error) => Err(error.into()),
    }
}
