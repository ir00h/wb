use std::path::{Path, PathBuf};

use clap::Subcommand;
use serde::Serialize;
use serde_json::{Map, Value};
use wb_core::{TemplateFile, template_file, template_files};
use wb_model::{
    Applied, STARTER_RULES_TITLE, Template, is_template_name, parse_template, rules_heading, text,
};

use crate::context::{BoardRef, Context};
use crate::error::{Failure, Result, fail, sentence};
use crate::output::{emit, list_or_dash, table};
use crate::{board, git, rules};

pub const ABOUT: &str = "List and show board templates, which `wb board init` applies";
const TEMPLATE_EXTENSION: &str = ".json";

#[derive(Subcommand)]
pub enum TemplateCommand {
    #[command(
        about = "List the templates: built-in ones and the workspace's own",
        long_about = "List the templates `wb board init` can apply: the built-in ones, and the workspace's own in <workspace>/.templates/<name>.json, which win over a built-in one of the same name. A template that cannot be used says why.\n\nJSON: [{name, source, path, description, overrides, problem}]; `source` is built-in or workspace."
    )]
    List,
    #[command(
        about = "Print a template's JSON, to copy and adapt",
        long_about = "Print a template's JSON as it is written, to copy into <workspace>/.templates/<name>.json and adapt.\n\nThe format: {description, tags: [{name, hue}], sections: [{name, note, hue, sections: [...]}], defaultSection, archiveSection, autoTags, hue, rules}. Every key is optional. `hue` is the board's colour; `rules` is Markdown, a first `# Heading` line being the title, written as the board's rules (`wb rules`). Sections nest through `sections`, and their order is the order the app lays them out in. `defaultSection` and `archiveSection` are paths of sections the template defines, like `Plans / In review`. A tag without a hue gives the plain card look. `autoTags` are added to every note `wb note add` writes; `branch` is the current branch's tag. A key the format does not know is refused.\n\nJSON: {name, source, path, template}",
        after_long_help = "Examples:\n  wb --workspace boards template show dev-project\n  wb --workspace boards template show kanban > boards/.templates/my-kanban.json"
    )]
    Show {
        #[arg(help = "The template's name")]
        name: String,
    },
}

pub fn run(cx: &Context, command: TemplateCommand) -> Result<()> {
    match command {
        TemplateCommand::List => emit(cx.json, &list(cx)[..], render_list),
        TemplateCommand::Show { name } => emit(cx.json, &show(cx, &name)?, render_show),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Source {
    BuiltIn,
    Workspace,
}

fn source_of(file: &TemplateFile) -> Source {
    if file.path.is_some() {
        Source::Workspace
    } else {
        Source::BuiltIn
    }
}

fn place(file: &TemplateFile) -> String {
    match &file.path {
        Some(path) => path.display().to_string(),
        None => "built in".to_owned(),
    }
}

fn parsed(file: &TemplateFile) -> Result<Template> {
    parse_template(&file.text).map_err(|problem| {
        Failure(format!(
            "the template {} ({}) cannot be used: {problem}",
            file.name,
            place(file)
        ))
    })
}

fn find(cx: &Context, name: &str) -> Result<TemplateFile> {
    let name = name.trim().trim_end_matches(TEMPLATE_EXTENSION);
    if !is_template_name(name) {
        fail!(
            "\"{name}\" is not a template name; names are lowercase words joined by -, like dev-project"
        )
    }
    let Some(found) = template_file(&cx.root, name)? else {
        let names: Vec<String> = template_files(&cx.root)
            .into_iter()
            .map(|file| file.name)
            .collect();
        fail!(
            "there is no template {name}; templates: {}",
            names.join(", ")
        )
    };
    Ok(found)
}

#[derive(Debug, Serialize)]
pub struct TemplateRow {
    pub name: String,
    pub source: Source,
    pub path: Option<PathBuf>,
    pub description: String,
    pub overrides: bool,
    pub problem: Option<String>,
}

fn list(cx: &Context) -> Vec<TemplateRow> {
    template_files(&cx.root)
        .into_iter()
        .map(|file| {
            let (description, problem) = match parse_template(&file.text) {
                Ok(template) => (template.description, None),
                Err(problem) => (String::new(), Some(problem)),
            };
            TemplateRow {
                source: source_of(&file),
                name: file.name,
                path: file.path,
                description,
                overrides: file.overrides,
                problem,
            }
        })
        .collect()
}

fn render_list(rows: &[TemplateRow]) -> String {
    let lines: Vec<Vec<String>> = rows
        .iter()
        .map(|row| {
            let source = match (row.source, row.overrides) {
                (Source::BuiltIn, _) => "built-in",
                (Source::Workspace, false) => "workspace",
                (Source::Workspace, true) => "workspace, over the built-in",
            };
            let about = match &row.problem {
                Some(problem) => format!("cannot be used: {problem}"),
                None => row.description.clone(),
            };
            vec![row.name.clone(), source.to_owned(), about]
        })
        .collect();
    table(&["NAME", "SOURCE", "DESCRIPTION"], &lines)
}

#[derive(Debug, Serialize)]
pub struct ShownTemplate {
    pub name: String,
    pub source: Source,
    pub path: Option<PathBuf>,
    pub template: Value,
    #[serde(skip)]
    pub text: String,
}

fn show(cx: &Context, name: &str) -> Result<ShownTemplate> {
    let found = find(cx, name)?;
    if let Err(Failure(problem)) = parsed(&found) {
        eprintln!("{}", sentence(&problem));
    }
    let template = serde_json::from_str(&found.text).map_or(Value::Null, keys_in_order);
    Ok(ShownTemplate {
        source: source_of(&found),
        name: found.name,
        path: found.path,
        template,
        text: found.text,
    })
}

fn keys_in_order(value: Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut entries: Vec<(String, Value)> = map.into_iter().collect();
            entries.sort_by(|one, other| one.0.cmp(&other.0));
            Value::Object(
                entries
                    .into_iter()
                    .map(|(key, value)| (key, keys_in_order(value)))
                    .collect::<Map<String, Value>>(),
            )
        }
        Value::Array(items) => Value::Array(items.into_iter().map(keys_in_order).collect()),
        other => other,
    }
}

fn render_show(shown: &ShownTemplate) -> String {
    shown.text.trim_end().to_owned()
}

pub const INIT_ABOUT: &str = "Apply a template (see `wb template list`) to a board: its sections, its coloured tags, the default and archive section and the automatic tags. With --name a board of that name is made first; otherwise the template goes onto the current board (--board, $WB_BOARD or the one linked to this repository). Inside a git repository the repository is linked to the board too, as `wb board link` does, unless --no-link.

Applying only adds. A section that exists (matched by path, without regard to case) keeps its colour and note, a tag that has a colour keeps it, and the default section, archive section, automatic tags and the board's colour are set only when the board has none, unless --force. Running it again changes nothing. --name refuses a name a top-level board has already, so a second run does not make a second board.

The app lays out the sections a template adds at the top level as a row of columns, in the template's order.

A template's rules (`wb rules`) become the board's rules note when the board has none. Rules the board has are never replaced, also not with --force; the output says so.

JSON: {board, name, path, template, created, linked, added: {sections: [path], tags: [name], defaultSection, archiveSection, autoTags, hue}, rules: {id, path, written} | null, unchanged}; `linked` is the repository linked now, or null; `rules` is null for a template without rules, and `written` false when the board kept its own.";
pub const INIT_EXAMPLES: &str = "Examples:\n  wb --workspace boards board init --template dev-project --name Garden\n  wb --workspace boards --board kitchen board init --template kanban --no-link\n  wb --workspace boards --board garden board init --template dev-project --force";
pub const NAME_AND_BOARD: &str = "--name makes a new board, so it does not go with --board";

pub struct InitRequest {
    pub template: String,
    pub name: Option<String>,
    pub link: bool,
    pub force: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Initialised {
    pub board: String,
    pub name: String,
    pub path: PathBuf,
    pub template: String,
    pub created: bool,
    pub linked: Option<PathBuf>,
    pub added: Applied,
    pub rules: Option<InitRules>,
    pub unchanged: bool,
}

#[derive(Debug, Serialize)]
pub struct InitRules {
    pub id: String,
    pub path: PathBuf,
    pub written: bool,
}

pub fn init(cx: &Context, request: &InitRequest) -> Result<Initialised> {
    let found = find(cx, &request.template)?;
    let template = parsed(&found)?;
    let repository = if request.link {
        git::repository(cx.cwd())
    } else {
        None
    };
    let (board, created) = if let Some(name) = &request.name {
        (
            new_board(cx, name, &found.name, repository.as_deref())?,
            true,
        )
    } else {
        (current_board(cx, repository.as_deref())?, false)
    };
    let added = board.board.apply_template(&template, request.force)?;
    let rules = template
        .rules
        .as_deref()
        .map(|text| rules_after(&board, text))
        .transpose()?;
    let linked = match repository {
        Some(repository) if !cx.boards_linked_to(&repository)?.contains(&board.id) => {
            cx.machine()?.link(&cx.root, &repository, &board.id)?;
            Some(repository)
        }
        _ => None,
    };
    Ok(Initialised {
        board: board.id.to_string(),
        name: board.board.info()?.name,
        path: board.board.folder().to_path_buf(),
        template: found.name,
        unchanged: !created
            && linked.is_none()
            && added.is_empty()
            && !rules.as_ref().is_some_and(|rules| rules.written),
        created,
        linked,
        added,
        rules,
    })
}

fn new_board(
    cx: &Context,
    name: &str,
    template: &str,
    repository: Option<&Path>,
) -> Result<BoardRef> {
    refuse_a_taken_name(cx, name, template)?;
    if let Some(repository) = repository
        && let Some(other) = cx.boards_linked_to(repository)?.first()
    {
        fail!(
            "the repository at {} is linked to board {other} already; pass --no-link, or apply the template to that board with `wb board init --template {template}`",
            repository.display()
        )
    }
    let added = board::add(cx, name, None, None)?;
    cx.board_named(&added.id)
}

fn current_board(cx: &Context, repository: Option<&Path>) -> Result<BoardRef> {
    let board = cx.board()?;
    if let Some(repository) = repository
        && let Some(other) = cx
            .boards_linked_to(repository)?
            .into_iter()
            .find(|other| *other != board.id)
    {
        fail!(
            "the repository at {} is linked to board {other}, not {}; pass --no-link, or `wb board unlink` there first",
            repository.display(),
            board.id
        )
    }
    Ok(board)
}

fn rules_after(board: &BoardRef, text: &str) -> Result<InitRules> {
    if let Some(own) = rules::of(board)?.into_iter().next() {
        return Ok(InitRules {
            id: own.note.id.to_string(),
            path: own.path,
            written: false,
        });
    }
    let (title, body) = rules_heading(text);
    let made = board
        .board
        .add_rules(title.as_deref().unwrap_or(STARTER_RULES_TITLE), &body)?;
    Ok(InitRules {
        id: made.note.id.to_string(),
        path: made.path,
        written: true,
    })
}

fn refuse_a_taken_name(cx: &Context, name: &str, template: &str) -> Result<()> {
    let wanted = text::single_spaced(name).to_lowercase();
    let Ok(workspace) = cx.workspace() else {
        return Ok(());
    };
    let taken = workspace
        .boards()
        .unwrap_or_default()
        .into_iter()
        .find(|board| !board.id.as_str().contains('/') && board.name.to_lowercase() == wanted);
    if let Some(taken) = taken {
        fail!(
            "there is a board called {} already ({}); apply the template to it with `wb board init --template {template} --board {}`",
            taken.name,
            taken.id,
            taken.id
        )
    }
    Ok(())
}

pub fn render_init(done: &Initialised) -> String {
    if done.unchanged {
        let rules = if done.rules.is_some() {
            ", its own rules included, which are never replaced"
        } else {
            ""
        };
        return format!(
            "{} ({}) has everything the template {} gives it already{rules}; nothing changed",
            done.name, done.board, done.template
        );
    }
    let what = if done.created {
        "a new board"
    } else {
        "an existing board"
    };
    let mut out = vec![format!(
        "Applied {} to {} ({}), {what}",
        done.template, done.name, done.board
    )];
    let added = &done.added;
    if !added.sections.is_empty() {
        out.push(format!("Sections added: {}", added.sections.join(", ")));
    }
    if !added.tags.is_empty() {
        out.push(format!("Tags added: {}", added.tags.join(", ")));
    }
    if let Some(path) = &added.default_section {
        out.push(format!("Default section: {path}"));
    }
    if let Some(path) = &added.archive_section {
        out.push(format!("Archive section: {path}"));
    }
    if let Some(tags) = &added.auto_tags {
        out.push(format!("Automatic tags: {}", list_or_dash(tags)));
    }
    if let Some(hue) = added.hue {
        out.push(format!("Colour: hue {hue}"));
    }
    match &done.rules {
        Some(rules) if rules.written => out.push(format!(
            "Rules: the template's, in {} (read them with `wb rules`)",
            rules.path.display()
        )),
        Some(rules) => out.push(format!(
            "Rules: the board keeps its own ({}); the template's were not written, also not with --force",
            rules.id
        )),
        None => {}
    }
    if let Some(repository) = &done.linked {
        out.push(format!("Linked the repository at {}", repository.display()));
    }
    out.push(done.path.display().to_string());
    out.join("\n")
}
