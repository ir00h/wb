use std::path::PathBuf;

use clap::{Args, Subcommand};
use serde::Serialize;
use wb_core::NoteFile;
use wb_model::{
    BoardId, BodyChange, Change, Error, Link, NoteEdit, NoteId, Op, Outcome, STARTER_RULES_TITLE,
    links_in, rules_heading,
};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result, fail};
use crate::note::{BodyArgs, read_body};
use crate::notes;
use crate::output::emit;

pub const ABOUT: &str =
    "Show the board's rules, or set, edit or start them: how to work on this board, read first";
pub const LONG_ABOUT: &str = "Show the board's rules as Markdown: the one note that says how to work on this board (how its sections are used, which tags mean what, when a note moves, what must never be done). Agents read them before they work on the board and follow them over their own defaults; `wb context` shows them first.

The rules are a note with `kind: rules` in a file of a fixed name, `rules-<id>.md`, which the app shows as a card marked Rules. A board has at most one. They are left out of `wb note list`, `wb search` and the sections of `wb context` (unless --rules), never archived, never given automatic tags, and `wb note rm` asks for --force.

A board without rules prints nothing and says so on stderr, with exit code 0.

JSON: {board, id, path, title, body, exists}; id, path and title are null and body empty when the board has none.";
pub const EXAMPLES: &str = "Examples:\n  wb --workspace boards --board garden rules\n  wb --workspace boards --board garden rules init\n  wb --workspace boards --board garden rules edit --append --body \"Plans go to Draft first.\"\n  wb --workspace boards --board garden rules set --file rules.md";

#[derive(Args)]
#[command(args_conflicts_with_subcommands = true)]
pub struct RulesArgs {
    #[command(subcommand)]
    command: Option<RulesCommand>,
}

#[derive(Subcommand)]
enum RulesCommand {
    #[command(
        about = "Replace the rules with your own, making the rules note when the board has none",
        long_about = "Replace the board's rules. The text comes from --body, --file (`-` for stdin) or stdin when it is not a terminal; a first line `# Heading` is the title, unless --title. The rules note is made when the board has none, without a section or tags. Links in the text must reach existing notes unless --allow-broken-links.\n\nJSON: {board, id, path, title, created}",
        after_long_help = "Examples:\n  wb --workspace boards --board garden rules set --file rules.md\n  wb --workspace boards --board garden rules set --title Garden --body \"Plans go first.\""
    )]
    Set {
        #[arg(
            long,
            help = "The title [default: a `# Heading` that starts the text, else the title the rules have]"
        )]
        title: Option<String>,
        #[command(flatten)]
        body: BodyArgs,
        #[arg(long, help = "Accept links to notes that do not exist")]
        allow_broken_links: bool,
    },
    #[command(
        about = "Change the rules' title or body, or add a paragraph to them",
        long_about = "Change the board's rules: --title, a new body from --body, --file or stdin, or with --append that text added to the end as a new paragraph. Appending to a board without rules makes them; anything else needs rules to be there.\n\nJSON: {board, id, path, title, created}",
        after_long_help = "Examples:\n  wb --workspace boards --board garden rules edit --append --body \"Plans go to Draft first.\"\n  wb --workspace boards --board garden rules edit --title \"How we work in the garden\""
    )]
    Edit {
        #[arg(long, help = "The new title")]
        title: Option<String>,
        #[command(flatten)]
        body: BodyArgs,
        #[arg(
            long,
            help = "Add the text to the end of the rules instead of replacing them"
        )]
        append: bool,
        #[arg(long, help = "Accept links to notes that do not exist")]
        allow_broken_links: bool,
    },
    #[command(
        about = "Write a first version of the rules, from the board's sections and tags",
        long_about = "Write a first version of the board's rules, derived from what its config says: the sections in order with each section's note as its purpose, the default and archive section, the coloured tags and the automatic tags, and a short list of how agents should work there. It is a scaffold to tailor: change it with `wb rules edit` or in the app. Refused when the board has rules, unless --force, which replaces them.\n\nJSON: {board, id, path, title, created}",
        after_long_help = "Examples:\n  wb --workspace boards --board garden rules init\n  wb --workspace boards --board garden rules init --force"
    )]
    Init {
        #[arg(long, help = "Replace the rules the board has")]
        force: bool,
    },
}

pub fn run(cx: &Context, args: RulesArgs) -> Result<()> {
    match args.command {
        None => {
            let shown = show(cx)?;
            if !shown.exists {
                eprintln!(
                    "Board {} has no rules yet; `wb rules init` writes a first version from its sections and tags.",
                    shown.board
                );
                if !cx.json {
                    return Ok(());
                }
            }
            emit(cx.json, &shown, render_show)
        }
        Some(RulesCommand::Set {
            title,
            body,
            allow_broken_links,
        }) => {
            let text = read_body(body)?;
            emit(
                cx.json,
                &set(cx, title, text, allow_broken_links)?,
                render_written,
            )
        }
        Some(RulesCommand::Edit {
            title,
            body,
            append,
            allow_broken_links,
        }) => {
            let text = read_body(body)?;
            let change = RulesEdit {
                title,
                text,
                append,
            };
            emit(
                cx.json,
                &edit(cx, change, allow_broken_links)?,
                render_written,
            )
        }
        Some(RulesCommand::Init { force }) => emit(cx.json, &init(cx, force)?, render_written),
    }
}

pub fn of(board: &BoardRef) -> Result<Vec<NoteFile>> {
    Ok(board
        .board
        .notes()?
        .into_iter()
        .filter(notes::is_rules)
        .collect())
}

fn the_one(board: &BoardRef) -> Result<Option<NoteFile>> {
    let mut found = of(board)?;
    if found.len() > 1 {
        let ids: Vec<String> = found.iter().map(|file| file.note.id.to_string()).collect();
        fail!(
            "board {} has {} rules notes ({}); keep one and delete the others with `wb note rm <id> --force`",
            board.id,
            found.len(),
            ids.join(", ")
        )
    }
    Ok(found.pop())
}

#[derive(Debug, Serialize)]
struct Shown {
    board: String,
    id: Option<String>,
    path: Option<PathBuf>,
    title: Option<String>,
    body: String,
    exists: bool,
}

fn show(cx: &Context) -> Result<Shown> {
    let board = cx.board()?;
    Ok(match of(&board)?.into_iter().next() {
        Some(found) => Shown {
            board: board.id.to_string(),
            id: Some(found.note.id.to_string()),
            path: Some(found.path),
            title: Some(found.note.title),
            body: found.note.body,
            exists: true,
        },
        None => Shown {
            board: board.id.to_string(),
            id: None,
            path: None,
            title: None,
            body: String::new(),
            exists: false,
        },
    })
}

fn render_show(shown: &Shown) -> String {
    let text = match shown.title.as_deref() {
        Some(title) if !title.is_empty() => format!("# {title}\n\n{}", shown.body),
        _ => shown.body.clone(),
    };
    text.trim_end().to_owned()
}

#[derive(Debug, Serialize)]
struct Written {
    board: String,
    id: String,
    path: PathBuf,
    title: String,
    created: bool,
}

fn written(board: &BoardRef, file: NoteFile, created: bool) -> Written {
    Written {
        board: board.id.to_string(),
        id: file.note.id.to_string(),
        path: file.path,
        title: file.note.title,
        created,
    }
}

fn render_written(done: &Written) -> String {
    let verb = if done.created { "Wrote" } else { "Changed" };
    format!(
        "{verb} the rules of {} ({}): {}",
        done.board,
        done.id,
        done.path.display()
    )
}

fn blind(to: String) -> Change<String> {
    Change { base: None, to }
}

fn rewrite(board: &BoardRef, found: &NoteFile, edit: NoteEdit) -> Result<NoteFile> {
    let id = found.note.id.clone();
    let went_away = || {
        Failure(format!(
            "the rules note {id} went away while it was being changed"
        ))
    };
    match board.board.apply(Op::EditNote {
        note: id.clone(),
        edit,
    }) {
        Ok(Outcome::Applied { note }) => Ok(board.board.note_file(&note.id)?),
        Ok(_) | Err(Error::NoteNotFound { .. }) => Err(went_away()),
        Err(other) => Err(other.into()),
    }
}

fn add(board: &BoardRef, title: Option<&str>, body: &str) -> Result<Written> {
    let made = board
        .board
        .add_rules(title.unwrap_or(STARTER_RULES_TITLE), body)?;
    Ok(written(board, made, true))
}

fn set(
    cx: &Context,
    title: Option<String>,
    text: Option<String>,
    allow_broken_links: bool,
) -> Result<Written> {
    let board = cx.board()?;
    let Some(text) = text else {
        fail!("set needs the rules: pass --body, --file, or write them on stdin")
    };
    let (heading, body) = rules_heading(&text);
    let title = title.or(heading);
    let found = the_one(&board)?;
    if !allow_broken_links {
        refuse_broken_links(cx, &board, &body, found.as_ref())?;
    }
    match found {
        Some(found) => {
            let edit = NoteEdit {
                title: title.map(blind),
                body: Some(BodyChange::Set(blind(body))),
            };
            Ok(written(&board, rewrite(&board, &found, edit)?, false))
        }
        None => add(&board, title.as_deref(), &body),
    }
}

struct RulesEdit {
    title: Option<String>,
    text: Option<String>,
    append: bool,
}

fn edit(cx: &Context, change: RulesEdit, allow_broken_links: bool) -> Result<Written> {
    let board = cx.board()?;
    let RulesEdit {
        title,
        text,
        append,
    } = change;
    if title.is_none() && text.is_none() {
        fail!("nothing to change: pass --title, or text with --body, --file or on stdin")
    }
    if append && text.is_none() {
        fail!("--append needs text, with --body, --file or on stdin")
    }
    let found = the_one(&board)?;
    if let Some(text) = &text
        && !allow_broken_links
    {
        refuse_broken_links(cx, &board, text, found.as_ref())?;
    }
    let Some(found) = found else {
        if !append {
            fail!(
                "board {} has no rules to edit; `wb rules init` writes a first version, `wb rules set` writes your own",
                board.id
            )
        }
        return add(
            &board,
            title.as_deref(),
            text.as_deref().unwrap_or_default().trim(),
        );
    };
    let edit = NoteEdit {
        title: title.map(blind),
        body: text.map(|text| {
            if append {
                BodyChange::Append { text }
            } else {
                BodyChange::Set(blind(text))
            }
        }),
    };
    Ok(written(&board, rewrite(&board, &found, edit)?, false))
}

fn init(cx: &Context, force: bool) -> Result<Written> {
    let board = cx.board()?;
    let found = the_one(&board)?;
    if let Some(found) = &found
        && !force
    {
        fail!(
            "board {} has rules already ({}); change them with `wb rules edit` or `wb rules set`, or pass --force to replace them with a first version",
            board.id,
            found.path.display()
        )
    }
    let starter = board.board.starter_rules()?;
    match found {
        Some(found) => {
            let edit = NoteEdit {
                title: Some(blind(starter.title)),
                body: Some(BodyChange::Set(blind(starter.body))),
            };
            Ok(written(&board, rewrite(&board, &found, edit)?, false))
        }
        None => add(&board, Some(&starter.title), &starter.body),
    }
}

fn refuse_broken_links(
    cx: &Context,
    board: &BoardRef,
    body: &str,
    rules: Option<&NoteFile>,
) -> Result<()> {
    let own = rules.map(|file| &file.note.id);
    let broken: Vec<String> = links_in(body)
        .into_iter()
        .filter(|link| !reaches_a_note(cx, board, link, own))
        .map(|link| written_link(&link))
        .collect();
    match broken.as_slice() {
        [] => Ok(()),
        [one] => fail!(
            "this link reaches no note: {one}; link to an existing id, write [[board#id]] for a note on another board, or pass --allow-broken-links"
        ),
        several => fail!(
            "these links reach no note: {}; link to an existing id, write [[board#id]] for a note on another board, or pass --allow-broken-links",
            several.join(", ")
        ),
    }
}

fn reaches_a_note(cx: &Context, from: &BoardRef, link: &Link, own: Option<&NoteId>) -> bool {
    let (Ok(id), true) = (NoteId::parse(&link.id), link.is_well_formed()) else {
        return false;
    };
    let on = link.board.as_deref().unwrap_or(from.id.as_str());
    if on == from.id.as_str() && own == Some(&id) {
        return true;
    }
    let Ok(on) = BoardId::parse(on) else {
        return false;
    };
    cx.workspace()
        .and_then(|workspace| Ok(workspace.board(&on)?))
        .is_ok_and(|board| board.note_file(&id).is_ok())
}

fn written_link(link: &Link) -> String {
    let board = link
        .board
        .as_deref()
        .map(|board| format!("{board}#"))
        .unwrap_or_default();
    let label = link
        .label
        .as_deref()
        .map(|label| format!("|{label}"))
        .unwrap_or_default();
    format!("[[{board}{}{label}]]", link.id)
}
