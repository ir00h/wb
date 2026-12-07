mod archive;
mod attach;
mod board;
mod context;
mod doctor;
mod error;
mod git;
mod layout;
mod links;
mod note;
mod notes;
mod output;
mod overview;
mod places;
mod rules;
mod section;
mod tag;
mod template;

use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Args, Parser, Subcommand};

use board::BoardCommand;
use context::Context;
use note::NoteCommand;
use overview::ContextArgs;
use section::SectionCommand;
use tag::TagCommand;

const ABOUT: &str = "The whiteboard from the command line: boards, sections and notes, written as the files the Whiteboard app reads.";

const LONG_ABOUT: &str = "\
The whiteboard from the command line: boards, sections and notes, written as the files the
Whiteboard app reads. The app may be running on the same board at the same time.

wb owns meaning, the app owns geometry: wb writes note files and board.config.json, never a
position. A note that names a section is moved into it by the app; a section added here is drawn
by the app.

Which workspace: --workspace, else $WHITEBOARD_WORKSPACE, else the folder the app uses (its
settings.json), else ~/Documents/Whiteboard.

Which board: --board <id> (the board's folder path in the workspace, such as garden or
kitchen/recipes), else $WB_BOARD, else the board linked to the current git repository
(`wb board link`). Every worktree of a repository finds the same board.

A board may hold one rules note: how to work on that board, which an agent reads first and
follows over its own defaults (`wb rules`; `wb context` shows it before the notes).

Output is text for people; --json prints JSON for programs. Errors are one sentence on stderr
with exit code 1 (2 for wrong arguments).";

const CONTEXT_ABOUT: &str = "Show what an agent should know at the start of a session: first the board's rules (`wb rules`), which come before the agent's own defaults, then every note on the board tagged with the current branch (`branch/<name>`), grouped by section in the board's order, then the open questions. The board is the one linked to the repository, so every worktree reads the same board and sees its own branch.

- The rules note is shown whole under its own heading and left out of the sections, unless --rules. A board without rules says so in one line.
- The archive section, and the sections inside it, are left out unless --archived.
- --tag picks notes by tags instead of the branch (repeat it: a note needs every one); --here adds the branch again; --all shows the whole board.
- Open questions are notes tagged `question` that are not in the archive section (or inside it) and not in a section called Done at any depth. They are those of the same branch, or of the whole board with --all-questions or --all.

The text is compact Markdown: per section `- [id] Title (tags) — first line`, with the file on the next line; --full adds each body.

Exit codes: 0 shown; 1 an error; 3 the repository is linked to no board (or the folder is in no repository and no --board was given), with one sentence on stderr. With --quiet-if-unlinked that case prints nothing and exits with 0, for hooks.

JSON: {board: {id, name, path}, rules: {id, title, path, body} | null, branch, tags, archiveSection, archived, layout, sections: [{id, path, note, layout, next, notes: [note]}], questions: [note], questionTags}, where a note is {id, title, section, stack, tags, summary, path, body (with --full)}. A group with a null id holds notes naming a section the board lacks (path set) or none (path null). `layout` is the board's or the section's layout (`wb section set`), or null; `next` the id of the section its notes move on to, or null.";

const CONTEXT_EXAMPLES: &str = "\
Examples:
  wb context
  wb context --full --json
  wb context --all-questions
  wb context --tag ticket/abc-12
  wb context --quiet-if-unlinked";

const HELP_WIDTH: usize = 100;

const EXAMPLES: &str = "\
Examples:
  wb --workspace boards board list
  wb --workspace boards board add Garden
  wb --workspace boards --board garden section add Beds
  wb --workspace boards --board garden section add Spring --parent Beds
  echo \"Beans.\" | wb --workspace boards --board garden note add --title \"Plant list\" --tag plan
  wb --workspace boards --board garden note list --tag plan
  wb --workspace boards --board garden note edit n3 --append --body \"Add peas.\"";

#[derive(Parser)]
#[command(
    name = "wb",
    version,
    about = ABOUT,
    long_about = LONG_ABOUT,
    after_long_help = EXAMPLES,
    term_width = HELP_WIDTH,
    propagate_version = true
)]
struct Cli {
    #[command(flatten)]
    global: Global,
    #[command(subcommand)]
    command: Command,
}

#[derive(Args)]
struct Global {
    #[arg(
        long,
        global = true,
        value_name = "PATH",
        help = "The workspace folder [default: $WHITEBOARD_WORKSPACE, else the app's choice, else ~/Documents/Whiteboard]"
    )]
    workspace: Option<PathBuf>,
    #[arg(
        long,
        global = true,
        value_name = "ID",
        help = "The board: its folder path in the workspace, like `kitchen/recipes` [default: $WB_BOARD, else the board linked to this git repository]"
    )]
    board: Option<String>,
    #[arg(
        long,
        global = true,
        help = "Print JSON for programs instead of text for people"
    )]
    json: bool,
}

#[derive(Subcommand)]
enum Command {
    #[command(
        subcommand,
        about = "List, show, create, rename, colour, copy and delete boards, and link one to a git repository"
    )]
    Board(BoardCommand),
    #[command(
        subcommand,
        about = "List, add, rename, move, set and remove the sections of a board"
    )]
    Section(SectionCommand),
    #[command(
        subcommand,
        about = "List, show, add, edit, move and copy notes, and their versions"
    )]
    Note(NoteCommand),
    #[command(subcommand, about = "List, colour, remove and rename tags")]
    Tag(TagCommand),
    #[command(subcommand, about = template::ABOUT)]
    Template(template::TemplateCommand),
    #[command(
        about = rules::ABOUT,
        long_about = rules::LONG_ABOUT,
        after_long_help = rules::EXAMPLES
    )]
    Rules(rules::RulesArgs),
    #[command(
        about = "Show what is on the board for the current branch, and the open questions: one call at the start of a session",
        long_about = CONTEXT_ABOUT,
        after_long_help = CONTEXT_EXAMPLES
    )]
    Context(ContextArgs),
    #[command(
        about = archive::ABOUT,
        long_about = archive::LONG_ABOUT,
        after_long_help = archive::EXAMPLES
    )]
    Archive(archive::ArchiveArgs),
    #[command(
        about = attach::ABOUT,
        long_about = attach::LONG_ABOUT,
        after_long_help = attach::EXAMPLES
    )]
    Attach(attach::AttachArgs),
    #[command(
        about = "List what a note links to",
        long_about = "List what a note links to: every [[id]], [[id|label]] and [[board#id]] in its body, outside code, with the title of the note each one reaches, or `missing`.\n\nJSON: [{target, board, id, label, exists, title}]"
    )]
    Links {
        #[arg(help = "The note: `id`, or `board#id` for a note on another board")]
        note: String,
    },
    #[command(
        about = "List the notes that link to a note",
        long_about = "List the notes that link to a note, on its board and, with --all-boards, on every board. Backlinks are never stored: they are found by reading the notes.\n\nJSON: [{board, id, title, section, path, label}]"
    )]
    Backlinks {
        #[arg(help = "The note: `id`, or `board#id` for a note on another board")]
        note: String,
        #[arg(
            long,
            help = "Search every board of the workspace, not only the note's own"
        )]
        all_boards: bool,
    },
    #[command(
        about = "Find notes whose title, body or tags hold some text",
        long_about = "Find notes whose title, body or tags hold some text, without regard to case. Shows each note's id, title, section, tags and the first line that matched. The board's rules note is left out unless --rules.\n\nJSON: [{id, title, section, tags, line, path}]",
        after_long_help = "Examples:\n  wb --workspace boards --board garden search \"seed order\"\n  wb --workspace boards --board garden search beans --tag plan --section Beds\n  wb --workspace boards --board garden search peas --json"
    )]
    Search {
        #[arg(help = "The text to look for")]
        text: String,
        #[command(flatten)]
        filter: note::FilterArgs,
    },
    #[command(
        about = "Check a board for broken links, unknown sections, duplicate ids and other problems",
        long_about = doctor::LONG_ABOUT
    )]
    Doctor(doctor::DoctorArgs),
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    if let (Command::Board(BoardCommand::Init { name: Some(_), .. }), Some(_)) =
        (&cli.command, &cli.global.board)
    {
        return error::Failure(template::NAME_AND_BOARD.to_owned()).report();
    }
    let outcome =
        Context::new(cli.global.workspace, cli.global.board, cli.global.json).and_then(|cx| {
            match cli.command {
                Command::Board(command) => board::run(&cx, command),
                Command::Section(command) => section::run(&cx, command),
                Command::Note(command) => note::run(&cx, command),
                Command::Tag(command) => tag::run(&cx, command),
                Command::Context(args) => return overview::run(&cx, &args),
                Command::Doctor(args) => return doctor::run(&cx, &args),
                Command::Archive(args) => archive::run(&cx, args),
                Command::Attach(args) => attach::run(&cx, &args),
                Command::Links { note } => {
                    output::emit(cx.json, &links::links(&cx, &note)?[..], links::render_links)
                }
                Command::Backlinks { note, all_boards } => output::emit(
                    cx.json,
                    &links::backlinks(&cx, &note, all_boards)?[..],
                    links::render_backlinks,
                ),
                Command::Search { text, filter } => output::emit(
                    cx.json,
                    &links::search(&cx, &text, &filter)?[..],
                    links::render_search,
                ),
                Command::Template(command) => template::run(&cx, command),
                Command::Rules(args) => rules::run(&cx, args),
            }
            .map(|()| ExitCode::SUCCESS)
        });
    match outcome {
        Ok(code) => code,
        Err(failure) => failure.report(),
    }
}
