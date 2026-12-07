use std::collections::BTreeMap;
use std::fmt::Write;
use std::fs;
use std::path::Path;

use clap::Subcommand;
use serde::Serialize;
use serde_json::Value;
use wb_core::{TRASH_FOLDER, canonical};
use wb_model::{
    BoardSettings, BoardState, Change, HUE_MAX, HUE_MIN, LayoutChange, Op, Outcome, SectionId,
    SectionTree, WorkspaceOp, WorkspaceOutcome, describe, text,
};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result, fail};
use crate::layout::LayoutArgs;
use crate::notes;
use crate::output::{count, emit, list_or_dash, or_dash, table};
use crate::section::{self, SectionRow};
use crate::template;

#[derive(Subcommand)]
pub enum BoardCommand {
    #[command(
        about = "List every board in the workspace",
        long_about = "List every board in the workspace, parents before the boards inside them, with the number of notes, the board's colour and the linked repositories.\n\nJSON: [{id, name, notes, repos, hue}]; `hue` is null for a board without a colour."
    )]
    List,
    #[command(
        about = "Show a board: its sections as a tree, its tags and its settings",
        long_about = "Show a board: its name, its sections as a tree with the number of notes in each, the tags in use with their counts, the default and archive section, the automatic tags, the linked repositories, the board's colour and whether it has rules. The rules note is not counted in a section, nor as a note without one.\n\nJSON: {id, name, path, notes, unsectioned, sections: [{id, name, path, parent, depth, note, hue, notes, listed, default, archive, layout, next}], tags: [{name, notes}], defaultSection, archiveSection, autoTags, repos, hue, layout, rules: {id, title, path} | null}; `layout` is null where none is set."
    )]
    Show {
        #[arg(help = "The board [default: the current board]")]
        id: Option<String>,
    },
    #[command(
        about = "Create a board, at the top level or inside another board",
        long_about = "Create a board, at the top level or inside another board. Inside another board it also gets a card there (a `kind: board` note), in --section or the parent's default section.\n\nJSON: {id, name, path, card: {board, id, path} | null}",
        after_long_help = "Examples:\n  wb --workspace boards board add Garden\n  wb --workspace boards board add Recipes --parent kitchen --section Inbox"
    )]
    Add {
        #[arg(help = "The board's name. Its folder is made from it")]
        name: String,
        #[arg(long, value_name = "BOARD", help = "The board to create it inside")]
        parent: Option<String>,
        #[arg(
            long,
            requires = "parent",
            value_name = "SECTION",
            help = "With --parent: the section of the parent board its card goes into"
        )]
        section: Option<String>,
    },
    #[command(
        about = "Copy a board, with its notes, pictures and inner boards, next to it",
        long_about = "Copy a board, with its notes, pictures, config and inner boards, next to the original.\n\nJSON: {id, name, path}"
    )]
    Dup {
        #[arg(help = "The board [default: the current board]")]
        id: Option<String>,
    },
    #[command(
        about = "Delete a board: its folder moves to the workspace's .trash",
        long_about = "Delete a board, with the boards inside it: its folder moves to the workspace's .trash folder, from where it can be moved back by hand. A card for it on the parent board stays.\n\nJSON: {id, trashed}"
    )]
    Rm {
        #[arg(help = "The board. Required, so a board is never deleted by accident")]
        id: String,
    },
    #[command(
        about = "Rename the current board",
        long_about = "Rename the current board. Only the name in its board.json changes; the folder, and so the board's id, stays. An app that has the board open shows the new name and keeps it. `wb board set --name` does the same.\n\nJSON: {id, name}"
    )]
    Rename {
        #[arg(help = "The new name")]
        name: String,
    },
    #[command(
        about = "Set the current board's colour, its name, or its own layout",
        long_about = "Set the current board's colour, `hue` in its board.config.json, which the app shows wherever boards are listed: a hue from 0 to 360, or `none` to take the colour away. --name renames the board, like `wb board rename`. The layout options set the board's own layout, `layout` in its config: how its top-level sections and loose notes are laid out, and what a section without its own layout follows. At least one option is needed.\n\nA layout says how a container lays out what it holds; every option sets one key, and `none` takes the key away so it follows what is around it again (the notes options the section around it, then the board; the others the defaults):\n- the sections inside: --arrange free|row|column|grid, --columns N (per row of a grid), --order manual|name|listed, --align stretch|start;\n- the notes: --view cards|compact|list, --card-columns N|auto, --card-order manual|title|title-desc|tag|date|date-desc (manual: the notes' own order, as placed while they have none; date: when each was made);\n- its size on each axis: --width/--height fit|fill|N with --min-/--max-width/height N: fit closes up around the content, fill takes the room an arranged parent gives, a max height wraps the notes into more columns.\nwb writes no position: the app carries the layout out when it has the board open, or when it opens it.\n\nJSON: {id, name, hue, layout}; `hue` and `layout` are null when the board has none.",
        after_long_help = "Examples:\n  wb --workspace boards --board garden board set --hue 210\n  wb --workspace boards --board garden board set --hue none\n  wb --workspace boards --board garden board set --hue 30 --name \"Back garden\"\n  wb --workspace boards --board garden board set --arrange row --align start"
    )]
    Set {
        #[arg(
            long,
            value_name = "0-360|none",
            value_parser = parse_hue,
            help = "The colour, as a hue from 0 to 360, or `none`"
        )]
        hue: Option<Hue>,
        #[arg(long, help = "A new name for the board")]
        name: Option<String>,
        #[command(flatten)]
        layout: Box<LayoutArgs>,
    },
    #[command(
        about = "Ask the app to tidy every section of the board once",
        long_about = "Ask the app to tidy every section of the board once, with the layout each keeps: its notes into columns in their order, and the sections inside it as arranged. Nothing is stored as a standing rule. The request waits in board.config.json until the app has the board open, which carries it out and removes it; one the app has not carried out within a day is dropped.\n\nJSON: {id, kind, target, path, layout}; `target` and `path` are null for the whole board."
    )]
    Tidy,
    #[command(
        about = "Link the current git repository to a board, so commands run in it use that board",
        long_about = "Link the current git repository to a board (--board or $WB_BOARD): this machine keeps the link, and every command run in the repository or any of its worktrees uses that board. A repository is linked to one board at most. A repository listed in a board's own `repos` is linked to it too.\n\nJSON: {board, repo, repos}"
    )]
    Link,
    #[command(
        about = "Unlink the current git repository from the board it is linked to",
        long_about = "Unlink the current git repository from the current board: the link this machine keeps, and the repository in the board's `repos`.\n\nJSON: {board, repo, repos}"
    )]
    Unlink,
    #[command(
        about = "Set a board up from a template: its sections, coloured tags and settings, and link this repository",
        long_about = template::INIT_ABOUT,
        after_long_help = template::INIT_EXAMPLES
    )]
    Init {
        #[arg(
            long,
            value_name = "NAME",
            help = "The template: a built-in one, or <workspace>/.templates/<name>.json"
        )]
        template: String,
        #[arg(long, help = "Make a board with this name first")]
        name: Option<String>,
        #[arg(long, help = "Do not link the current git repository to the board")]
        no_link: bool,
        #[arg(
            long,
            help = "Set the default section, archive section and automatic tags even when the board has them"
        )]
        force: bool,
    },
}

const NO_HUE: &str = "none";

#[derive(Debug, Clone, Copy)]
pub struct Hue(Option<f64>);

fn parse_hue(text: &str) -> std::result::Result<Hue, String> {
    let text = text.trim();
    if text.eq_ignore_ascii_case(NO_HUE) {
        return Ok(Hue(None));
    }
    let Ok(hue) = text.parse::<f64>() else {
        return Err(format!(
            "--hue takes a number from {HUE_MIN} to {HUE_MAX}, or none, not \"{text}\""
        ));
    };
    if !(HUE_MIN..=HUE_MAX).contains(&hue) {
        return Err(format!(
            "a hue is a number from {HUE_MIN} to {HUE_MAX}, not {hue}"
        ));
    }
    Ok(Hue(Some(hue)))
}

pub fn run(cx: &Context, command: BoardCommand) -> Result<()> {
    match command {
        BoardCommand::List => emit(cx.json, &list(cx)?[..], render_list),
        BoardCommand::Show { id } => emit(cx.json, &show(cx, id.as_deref())?, render_show),
        BoardCommand::Add {
            name,
            parent,
            section,
        } => emit(
            cx.json,
            &add(cx, &name, parent.as_deref(), section.as_deref())?,
            render_added,
        ),
        BoardCommand::Dup { id } => emit(cx.json, &copy(cx, id.as_deref())?, render_added),
        BoardCommand::Rm { id } => emit(cx.json, &remove(cx, &id)?, render_removed),
        BoardCommand::Rename { name } => emit(cx.json, &rename(cx, &name)?, render_renamed),
        BoardCommand::Set { hue, name, layout } => {
            let settings = BoardSettings {
                name: name.map(|to| Change { base: None, to }),
                hue: hue.map(|Hue(to)| Change { base: None, to }),
                layout: Some(layout.settings())
                    .filter(|settings| !settings.is_empty())
                    .map(|settings| LayoutChange::Adjust { settings }),
            };
            emit(cx.json, &set(cx, settings)?, render_set)
        }
        BoardCommand::Tidy => emit(
            cx.json,
            &section::tidy(cx, None, LayoutArgs::default())?,
            section::render_tidy,
        ),
        BoardCommand::Link => emit(cx.json, &link(cx)?, render_linked),
        BoardCommand::Unlink => emit(cx.json, &unlink(cx)?, render_linked),
        BoardCommand::Init {
            template,
            name,
            no_link,
            force,
        } => {
            let request = template::InitRequest {
                template,
                name,
                link: !no_link,
                force,
            };
            emit(
                cx.json,
                &template::init(cx, &request)?,
                template::render_init,
            )
        }
    }
}

#[derive(Debug, Serialize)]
pub struct BoardRow {
    pub id: String,
    pub name: String,
    pub notes: usize,
    pub repos: Vec<String>,
    pub hue: Option<f64>,
}

fn list(cx: &Context) -> Result<Vec<BoardRow>> {
    let workspace = cx.workspace()?;
    workspace.read(|| {
        workspace
            .boards()?
            .into_iter()
            .map(|info| {
                let board = cx.board_named(info.id.as_str())?;
                let config = board.board.config().unwrap_or_default();
                Ok(BoardRow {
                    notes: board.board.notes()?.len(),
                    id: info.id.to_string(),
                    name: info.name,
                    repos: cx.linked_repositories(&board)?,
                    hue: config.hue.as_ref().and_then(serde_json::Number::as_f64),
                })
            })
            .collect()
    })
}

fn hue_text(hue: Option<f64>) -> String {
    hue.map_or_else(|| or_dash(None), |hue| hue.to_string())
}

fn render_list(rows: &[BoardRow]) -> String {
    if rows.is_empty() {
        return "No boards.".to_owned();
    }
    let lines: Vec<Vec<String>> = rows
        .iter()
        .map(|row| {
            vec![
                row.id.clone(),
                row.name.clone(),
                row.notes.to_string(),
                hue_text(row.hue),
                list_or_dash(&row.repos),
            ]
        })
        .collect();
    table(&["ID", "NAME", "NOTES", "HUE", "REPOS"], &lines)
}

#[derive(Debug, Serialize)]
pub struct TagCount {
    pub name: String,
    pub notes: usize,
}

#[derive(Debug, Serialize)]
pub struct RulesRef {
    pub id: String,
    pub title: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShownBoard {
    pub id: String,
    pub name: String,
    pub path: String,
    pub notes: usize,
    pub unsectioned: usize,
    pub sections: Vec<SectionRow>,
    pub tags: Vec<TagCount>,
    pub default_section: Option<String>,
    pub archive_section: Option<String>,
    pub auto_tags: Vec<String>,
    pub repos: Vec<String>,
    pub hue: Option<f64>,
    pub layout: Option<Value>,
    pub rules: Option<RulesRef>,
}

fn show(cx: &Context, id: Option<&str>) -> Result<ShownBoard> {
    let board = match id {
        Some(id) => cx.board_named(id)?,
        None => cx.board()?,
    };
    let files = board.board.notes()?;
    let config = board.board.config()?;
    let sections = SectionTree::from_config(&config);
    let (_, unsectioned) = section::counts(&sections, &files);
    let mut tally: BTreeMap<String, usize> = BTreeMap::new();
    for tag in files.iter().flat_map(|file| file.note.shown_tags()) {
        *tally.entry(tag.to_string()).or_insert(0) += 1;
    }
    let mut tags: Vec<TagCount> = tally
        .into_iter()
        .map(|(name, notes)| TagCount { name, notes })
        .collect();
    tags.sort_by(|one, other| {
        other
            .notes
            .cmp(&one.notes)
            .then_with(|| one.name.cmp(&other.name))
    });
    let section_path = |id: Option<&String>| {
        id.map(|text| match SectionId::parse(text) {
            Ok(id) if sections.contains(&id) => section::path_text(&sections, &id),
            _ => section::missing(text),
        })
    };
    let rules = files
        .iter()
        .find(|file| notes::is_rules(file))
        .map(|file| RulesRef {
            id: file.note.id.to_string(),
            title: file.note.title.clone(),
            path: file.path.display().to_string(),
        });
    Ok(ShownBoard {
        id: board.id.to_string(),
        name: board.board.info()?.name,
        path: board.board.folder().display().to_string(),
        notes: files.len(),
        unsectioned,
        sections: section::rows(&config, &files),
        tags,
        default_section: section_path(config.default_section.as_ref()),
        archive_section: section_path(config.archive_section.as_ref()),
        auto_tags: config.auto_tags.clone().unwrap_or_default(),
        repos: cx.linked_repositories(&board)?,
        hue: config.hue.as_ref().and_then(serde_json::Number::as_f64),
        layout: config.layout.clone().filter(|layout| !layout.is_null()),
        rules,
    })
}

fn render_show(board: &ShownBoard) -> String {
    let tags: Vec<String> = board
        .tags
        .iter()
        .map(|tag| format!("{} ({})", tag.name, tag.notes))
        .collect();
    let sections = if board.sections.is_empty() {
        "No sections.".to_owned()
    } else {
        section::render_tree(&board.sections)
    };
    let rules = match &board.rules {
        Some(rules) => format!(
            "Rules: {} ({}), read them with `wb rules`",
            rules.id, rules.path
        ),
        None => "Rules: none; `wb rules init` writes a first version".to_owned(),
    };
    [
        format!("{} ({})", board.name, board.id),
        format!(
            "{}, {} in no section",
            count(board.notes, "note", "notes"),
            board.unsectioned
        ),
        board.path.clone(),
        String::new(),
        sections,
        String::new(),
        format!("Tags: {}", list_or_dash(&tags)),
        format!(
            "Default section: {}",
            or_dash(board.default_section.as_deref())
        ),
        format!(
            "Archive section: {}",
            or_dash(board.archive_section.as_deref())
        ),
        format!("Automatic tags: {}", list_or_dash(&board.auto_tags)),
        format!("Repositories: {}", list_or_dash(&board.repos)),
        format!(
            "Colour: {}",
            board
                .hue
                .map_or_else(|| or_dash(None), |hue| format!("hue {hue}"))
        ),
        format!("Layout: {}", describe(board.layout.as_ref())),
        rules,
    ]
    .join("\n")
}

#[derive(Debug, Serialize)]
pub struct BoardCard {
    pub board: String,
    pub id: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct AddedBoard {
    pub id: String,
    pub name: String,
    pub path: String,
    pub card: Option<BoardCard>,
}

pub fn add(
    cx: &Context,
    name: &str,
    parent: Option<&str>,
    section: Option<&str>,
) -> Result<AddedBoard> {
    if text::single_spaced(name).is_empty() {
        fail!("a board needs a name")
    }
    let parent = parent.map(|parent| cx.board_named(parent)).transpose()?;
    let card_section = match (&parent, section) {
        (Some(parent), Some(text)) => Some(section::named(&parent.sections()?, text)?),
        _ => None,
    };
    fs::create_dir_all(&cx.root).map_err(|error| {
        Failure(format!(
            "could not make the workspace {}: {error}",
            cx.root.display()
        ))
    })?;
    let workspace = cx.workspace()?;
    let op = WorkspaceOp::AddBoard {
        name: name.to_owned(),
        parent: parent.as_ref().map(|parent| parent.id.clone()),
        card_section,
    };
    let WorkspaceOutcome::BoardAdded { board, card } = workspace.apply(op)? else {
        fail!("the workspace answered with something other than the new board")
    };
    let made = cx.board_named(board.id.as_str())?;
    let card = match (card, &parent) {
        (Some(card), Some(parent)) => Some(BoardCard {
            board: parent.id.to_string(),
            path: parent.board.note_file(&card.id)?.path.display().to_string(),
            id: card.id.to_string(),
        }),
        _ => None,
    };
    Ok(AddedBoard {
        id: board.id.to_string(),
        name: board.name,
        path: made.board.folder().display().to_string(),
        card,
    })
}

fn render_added(added: &AddedBoard) -> String {
    let mut out = format!("{}\n{}", added.id, added.path);
    if let Some(card) = &added.card {
        let _ = write!(out, "\nIts card on {} is {}", card.board, card.id);
    }
    out
}

fn copy(cx: &Context, id: Option<&str>) -> Result<AddedBoard> {
    let board = match id {
        Some(id) => cx.board_named(id)?,
        None => cx.board()?,
    };
    let workspace = cx.workspace()?;
    let op = WorkspaceOp::CopyBoard {
        board: board.id.clone(),
    };
    let WorkspaceOutcome::BoardCopied { board } = workspace.apply(op)? else {
        fail!("the workspace answered with something other than the copy")
    };
    let made = cx.board_named(board.id.as_str())?;
    Ok(AddedBoard {
        id: board.id.to_string(),
        name: board.name,
        path: made.board.folder().display().to_string(),
        card: None,
    })
}

#[derive(Debug, Serialize)]
pub struct RemovedBoard {
    pub id: String,
    pub trashed: String,
}

fn remove(cx: &Context, id: &str) -> Result<RemovedBoard> {
    let board = cx.board_named(id)?;
    let workspace = cx.workspace()?;
    let op = WorkspaceOp::RemoveBoard {
        board: board.id.clone(),
        card: None,
    };
    let WorkspaceOutcome::BoardRemoved { board, trashed } = workspace.apply(op)? else {
        fail!("the workspace answered with something other than the removed board")
    };
    Ok(RemovedBoard {
        id: board.to_string(),
        trashed: workspace
            .root()
            .join(TRASH_FOLDER)
            .join(trashed)
            .display()
            .to_string(),
    })
}

fn render_removed(removed: &RemovedBoard) -> String {
    format!("Moved {} to the trash: {}", removed.id, removed.trashed)
}

#[derive(Debug, Serialize)]
pub struct Renamed {
    pub id: String,
    pub name: String,
}

fn settle(cx: &Context, settings: BoardSettings) -> Result<BoardState> {
    let board = cx.board()?;
    match board.board.apply(Op::SetBoard { settings })? {
        Outcome::BoardChanged { state } | Outcome::BoardConflict { state } => Ok(state),
        _ => fail!("the board answered with something other than its settings"),
    }
}

fn rename(cx: &Context, name: &str) -> Result<Renamed> {
    let state = settle(
        cx,
        BoardSettings {
            name: Some(Change {
                base: None,
                to: name.to_owned(),
            }),
            ..BoardSettings::default()
        },
    )?;
    Ok(Renamed {
        id: state.board.id.to_string(),
        name: state.board.name,
    })
}

fn render_renamed(renamed: &Renamed) -> String {
    format!("{} is now called {}", renamed.id, renamed.name)
}

#[derive(Debug, Serialize)]
pub struct SetBoard {
    pub id: String,
    pub name: String,
    pub hue: Option<f64>,
    pub layout: Option<Value>,
}

fn set(cx: &Context, settings: BoardSettings) -> Result<SetBoard> {
    if settings.is_empty() {
        cx.board()?;
        fail!(
            "nothing to change: pass --hue <0-360|none>, --name <name> or a layout option such as --arrange row"
        )
    }
    let state = settle(cx, settings)?;
    Ok(SetBoard {
        id: state.board.id.to_string(),
        name: state.board.name,
        hue: state.hue,
        layout: state.layout,
    })
}

fn render_set(set: &SetBoard) -> String {
    format!(
        "{} ({}): colour {}; layout {}",
        set.name,
        set.id,
        set.hue
            .map_or_else(|| NO_HUE.to_owned(), |hue| format!("hue {hue}")),
        describe(set.layout.as_ref())
    )
}

#[derive(Debug, Serialize)]
pub struct Linked {
    pub board: String,
    pub repo: String,
    pub repos: Vec<String>,
}

fn linked(cx: &Context, board: &BoardRef, repository: &Path) -> Result<Linked> {
    Ok(Linked {
        board: board.id.to_string(),
        repo: repository.display().to_string(),
        repos: cx.linked_repositories(board)?,
    })
}

fn link(cx: &Context) -> Result<Linked> {
    let repository = cx.repository()?;
    let Some(id) = cx.explicit_board() else {
        fail!(
            "say which board to link the repository at {} to: wb board link --board <id>{}",
            repository.display(),
            cx.known_boards()
        )
    };
    let board = cx.board_named(id)?;
    if let Some(other) = cx
        .boards_linked_to(&repository)?
        .into_iter()
        .find(|other| *other != board.id)
    {
        fail!(
            "the repository at {} is linked to board {other} already; run `wb board unlink` there first",
            repository.display()
        )
    }
    cx.machine()?.link(&cx.root, &repository, &board.id)?;
    linked(cx, &board, &repository)
}

fn unlink(cx: &Context) -> Result<Linked> {
    let repository = cx.repository()?;
    let board = cx.board()?;
    let is_linked = cx
        .linked_repositories(&board)?
        .iter()
        .any(|written| canonical(Path::new(written)) == repository);
    if !is_linked {
        fail!(
            "the repository at {} is not linked to board {}",
            repository.display(),
            board.id
        )
    }
    cx.machine()?.unlink(&cx.root, &repository, &board.id)?;
    board.board.forget_repository(&repository)?;
    linked(cx, &board, &repository)
}

fn render_linked(linked: &Linked) -> String {
    format!(
        "Board {} repositories: {}",
        linked.board,
        list_or_dash(&linked.repos)
    )
}
