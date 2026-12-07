use std::collections::HashMap;
use std::fmt::Write;
use std::process::ExitCode;

use clap::Args;
use serde::Serialize;
use serde_json::Value;
use wb_core::NoteFile;
use wb_model::{BoardConfig, Note, SectionId, SectionPath, SectionTree, Tag, same_section_name};

use crate::context::Context;
use crate::error::{Result, fail, sentence};
use crate::git;
use crate::notes::{self, label, malformed_tag, section_of, tag_names};
use crate::output::emit;
use crate::section::{self, SectionRow};

const UNLINKED: u8 = 3;
const QUESTION: &str = "question";
const DONE: &str = "done";
const BRANCH_NAMESPACE: &str = "branch";
const SUMMARY_LENGTH: usize = 120;
const DEEPEST_HEADING: usize = 6;
const FENCES: [&str; 2] = ["```", "~~~"];

#[derive(Args)]
pub struct ContextArgs {
    #[command(flatten)]
    pick: Pick,
    #[command(flatten)]
    include: Include,
    #[arg(long, help = "Include each note's body")]
    full: bool,
    #[arg(
        long,
        help = "When the repository has no board, print nothing and exit with 0"
    )]
    quiet_if_unlinked: bool,
}

#[derive(Args)]
struct Pick {
    #[arg(
        long = "tag",
        value_name = "TAG",
        conflicts_with = "all",
        help = "Notes with this tag instead of the branch's. Repeat for notes that carry every one"
    )]
    tags: Vec<String>,
    #[arg(
        long,
        conflicts_with = "all",
        help = "With --tag: also the current branch's tag"
    )]
    here: bool,
    #[arg(long, help = "Every note on the board, not only the branch's")]
    all: bool,
}

#[derive(Args)]
struct Include {
    #[arg(long, help = "Also the notes in the archive section")]
    archived: bool,
    #[arg(
        long,
        help = "Open questions of the whole board, not only the branch's"
    )]
    all_questions: bool,
    #[arg(
        long,
        help = "Also list the rules note among the notes of its section; it is always shown first"
    )]
    rules: bool,
}

enum Outcome {
    Shown(Box<Overview>),
    Unlinked(String),
}

#[derive(Debug, Serialize)]
pub struct BoardSummary {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub board: BoardSummary,
    pub rules: Option<Rules>,
    pub branch: Option<String>,
    pub tags: Vec<String>,
    pub archive_section: Option<String>,
    pub archived: bool,
    pub layout: Option<Value>,
    pub sections: Vec<Group>,
    pub questions: Vec<Item>,
    pub question_tags: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Rules {
    pub id: String,
    pub title: String,
    pub path: String,
    pub body: String,
}

#[derive(Debug, Serialize)]
pub struct Group {
    pub id: Option<String>,
    pub path: Option<String>,
    pub note: String,
    pub layout: Option<Value>,
    pub next: Option<String>,
    pub notes: Vec<Item>,
}

#[derive(Debug, Serialize)]
pub struct Item {
    pub id: String,
    pub title: String,
    pub section: Option<String>,
    pub stack: Option<String>,
    pub tags: Vec<String>,
    pub summary: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
}

pub fn run(cx: &Context, args: &ContextArgs) -> Result<ExitCode> {
    match context(cx, args)? {
        Outcome::Shown(overview) => {
            emit(cx.json, overview.as_ref(), render)?;
            Ok(ExitCode::SUCCESS)
        }
        Outcome::Unlinked(_) if args.quiet_if_unlinked => Ok(ExitCode::SUCCESS),
        Outcome::Unlinked(why) => {
            eprintln!("{}", sentence(&why));
            Ok(ExitCode::from(UNLINKED))
        }
    }
}

fn branch_tag(branch: &str) -> Option<String> {
    Tag::new(branch).map(|tag| format!("{BRANCH_NAMESPACE}/{tag}"))
}

fn is_within(sections: &SectionTree, id: &SectionId, outer: &SectionId) -> bool {
    let mut at = Some(id);
    while let Some(section) = at {
        if section == outer {
            return true;
        }
        at = sections.parent_of(section);
    }
    false
}

fn in_done(path: Option<&SectionPath>) -> bool {
    path.is_some_and(|path| {
        path.names()
            .iter()
            .any(|name| same_section_name(name, DONE))
    })
}

fn unlinked(cx: &Context) -> Result<Option<String>> {
    if cx.explicit_board().is_some() {
        return Ok(None);
    }
    let Ok(repository) = cx.repository() else {
        return Ok(Some(format!(
            "{} is not inside a git repository, so no board belongs to it; pass --board <id> to read one",
            cx.cwd().display()
        )));
    };
    if !cx.root.is_dir() || cx.boards_linked_to(&repository)?.is_empty() {
        return Ok(Some(format!(
            "no board is linked to the repository at {}; make one with `wb board init --template dev-project --name <name>`, or link one with `wb board link --board <id>`",
            repository.display()
        )));
    }
    Ok(None)
}

fn picked_tags(pick: &Pick, branch: Option<&String>) -> Result<Vec<String>> {
    let given = Tag::list(&pick.tags);
    if let Some(tag) = given.iter().find(|tag| !tag.is_well_formed()) {
        return Err(malformed_tag(&pick.tags, tag.as_str()));
    }
    let mut tags: Vec<String> = given.iter().map(ToString::to_string).collect();
    if !pick.all && (tags.is_empty() || pick.here) {
        match branch {
            Some(branch) if !tags.contains(branch) => tags.push(branch.clone()),
            Some(_) => {}
            None => fail!(
                "there is no branch here (outside a git repository, or on a detached HEAD) to pick notes by; pass --tag <tag> or --all"
            ),
        }
    }
    Ok(tags)
}

fn carries(note: &Note, wanted: &[String]) -> bool {
    wanted.iter().all(|tag| {
        note.shown_tags()
            .iter()
            .any(|carried| carried.as_str() == tag)
    })
}

struct Places {
    sections: SectionTree,
    archive: Option<SectionId>,
}

impl Places {
    fn new(config: &BoardConfig) -> Places {
        let sections = SectionTree::from_config(config);
        let archive = config
            .archive_section
            .as_deref()
            .and_then(|id| SectionId::parse(id).ok())
            .filter(|id| sections.contains(id));
        Places { sections, archive }
    }

    fn section_of(&self, file: &NoteFile) -> Option<SectionId> {
        file.note
            .placement
            .section
            .as_ref()
            .and_then(|path| self.sections.of_note_line(path))
            .cloned()
    }

    fn in_archive(&self, file: &NoteFile) -> bool {
        match (&self.archive, self.section_of(file)) {
            (Some(archive), Some(id)) => is_within(&self.sections, &id, archive),
            _ => false,
        }
    }
}

fn grouped(
    places: &Places,
    rows: Vec<SectionRow>,
    picked: Vec<&NoteFile>,
    sorted: impl Fn(Vec<&NoteFile>) -> Vec<Item>,
) -> Vec<Group> {
    let mut by_section: HashMap<Option<SectionId>, Vec<&NoteFile>> = HashMap::new();
    let mut unknown: Vec<(String, Vec<&NoteFile>)> = Vec::new();
    for file in picked {
        match (&file.note.placement.section, places.section_of(file)) {
            (Some(_), Some(id)) => by_section.entry(Some(id)).or_default().push(file),
            (Some(path), None) => {
                let path = path.to_string();
                match unknown.iter_mut().find(|(other, _)| *other == path) {
                    Some((_, files)) => files.push(file),
                    None => unknown.push((path, vec![file])),
                }
            }
            (None, _) => by_section.entry(None).or_default().push(file),
        }
    }
    let loose = |path: Option<String>, files| Group {
        id: None,
        path,
        note: String::new(),
        layout: None,
        next: None,
        notes: sorted(files),
    };
    let mut groups = Vec::new();
    for row in rows {
        let Ok(id) = SectionId::parse(&row.id) else {
            continue;
        };
        if let Some(files) = by_section.remove(&Some(id)) {
            groups.push(Group {
                id: Some(row.id),
                path: Some(row.path),
                note: row.note,
                layout: row.layout,
                next: row.next,
                notes: sorted(files),
            });
        }
    }
    unknown.sort_by(|one, other| one.0.cmp(&other.0));
    groups.extend(
        unknown
            .into_iter()
            .map(|(path, files)| loose(Some(path), files)),
    );
    groups.extend(by_section.remove(&None).map(|files| loose(None, files)));
    groups
}

fn context(cx: &Context, args: &ContextArgs) -> Result<Outcome> {
    if let Some(why) = unlinked(cx)? {
        return Ok(Outcome::Unlinked(why));
    }
    let board = cx.board()?;
    let config = board.board.config()?;
    let places = Places::new(&config);
    let branch = git::repository(cx.cwd())
        .and_then(|_| git::current_branch(cx.cwd()))
        .and_then(|branch| branch_tag(&branch));
    let tags = picked_tags(&args.pick, branch.as_ref())?;
    let question_tags = if args.pick.all || args.include.all_questions {
        Vec::new()
    } else {
        tags.clone()
    };
    let all_notes = board.board.notes()?;
    let rules = all_notes
        .iter()
        .find(|file| notes::is_rules(file))
        .map(|file| Rules {
            id: file.note.id.to_string(),
            title: file.note.title.clone(),
            path: file.path.display().to_string(),
            body: file.note.body.clone(),
        });
    let shown: Vec<&NoteFile> = all_notes
        .iter()
        .filter(|file| args.include.rules || !notes::is_rules(file))
        .collect();
    let item = |file: &NoteFile| Item {
        id: file.note.id.to_string(),
        title: label(&file.note),
        section: section_of(&file.note),
        stack: file.note.placement.stack.clone(),
        tags: tag_names(&file.note),
        summary: summary(&file.note),
        path: file.path.display().to_string(),
        body: args.full.then(|| file.note.body.clone()),
    };
    let sorted = |mut files: Vec<&NoteFile>| {
        files.sort_by_key(|file| (label(&file.note).to_lowercase(), file.note.id.to_string()));
        files.into_iter().map(item).collect::<Vec<Item>>()
    };
    let picked = shown
        .iter()
        .copied()
        .filter(|file| {
            carries(&file.note, &tags) && (args.include.archived || !places.in_archive(file))
        })
        .collect();
    let groups = grouped(&places, section::rows(&config, &all_notes), picked, sorted);
    let open = |file: &&NoteFile| {
        file.note
            .shown_tags()
            .iter()
            .any(|tag| tag.as_str() == QUESTION)
            && carries(&file.note, &question_tags)
            && !places.in_archive(file)
            && !in_done(file.note.placement.section.as_ref())
    };
    let questions = sorted(shown.iter().copied().filter(open).collect());

    Ok(Outcome::Shown(Box::new(Overview {
        board: BoardSummary {
            id: board.id.to_string(),
            name: board.board.info()?.name,
            path: board.board.folder().display().to_string(),
        },
        rules,
        branch,
        tags,
        archive_section: places
            .archive
            .as_ref()
            .map(|id| section::path_text(&places.sections, id)),
        archived: args.include.archived,
        layout: config.layout.clone().filter(|layout| !layout.is_null()),
        sections: groups,
        questions,
        question_tags,
    })))
}

fn shorten(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_owned();
    }
    let cut: String = text.chars().take(max.saturating_sub(1)).collect();
    format!("{}…", cut.trim_end())
}

fn summary(note: &Note) -> String {
    let line = note
        .body
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or_default();
    let line = line.trim_start_matches('#').trim();
    if note.title.is_empty() || line == note.title {
        String::new()
    } else {
        shorten(line, SUMMARY_LENGTH)
    }
}

fn render(overview: &Overview) -> String {
    let mut out = vec![
        format!("# {} ({})", overview.board.name, overview.board.id),
        String::new(),
    ];
    match &overview.rules {
        Some(rules) => {
            let title = if rules.title.is_empty() {
                "Rules for this board"
            } else {
                &rules.title
            };
            out.push(format!("## Rules: {title}"));
            out.push(format!(
                "The board's rules ({}, {}). Follow them; they come before your own defaults.",
                rules.id, rules.path
            ));
            if !rules.body.trim().is_empty() {
                out.push(String::new());
                out.push(demote_headings(&rules.body));
            }
        }
        None => out.push(
            "This board has no rules yet; `wb rules init` writes a first version.".to_owned(),
        ),
    }
    out.push(String::new());
    let picked = if overview.tags.is_empty() {
        "Every note on the board".to_owned()
    } else {
        format!("Notes tagged {}", overview.tags.join(" and "))
    };
    let archive = match (&overview.archive_section, overview.archived) {
        (Some(path), false) => format!("; the archive section ({path}) is left out"),
        _ => String::new(),
    };
    out.push(format!("{picked}, by section{archive}."));
    if overview.sections.is_empty() {
        out.push(String::new());
        out.push("No notes.".to_owned());
    }
    for group in &overview.sections {
        out.push(String::new());
        let name = group.path.as_deref().unwrap_or("No section");
        out.push(if group.note.is_empty() {
            format!("## {name}")
        } else {
            format!("## {name} — {}", group.note)
        });
        for note in &group.notes {
            push_item(&mut out, note, &overview.tags);
        }
    }
    out.push(String::new());
    let scope = if overview.question_tags.is_empty() {
        "on the board".to_owned()
    } else {
        format!("tagged {}", overview.question_tags.join(" and "))
    };
    out.push(format!("## Open questions {scope}"));
    if overview.questions.is_empty() {
        out.push("None.".to_owned());
    }
    for note in &overview.questions {
        push_item(&mut out, note, &overview.question_tags);
    }
    out.join("\n")
}

fn is_fence(line: &str) -> bool {
    FENCES
        .iter()
        .any(|fence| line.trim_start().starts_with(fence))
}

fn is_heading(line: &str) -> bool {
    line.starts_with('#')
        && line.trim_start_matches('#').starts_with([' ', '\t'])
        && line
            .chars()
            .take_while(|character| *character == '#')
            .count()
            < DEEPEST_HEADING
}

fn demote_headings(text: &str) -> String {
    let mut fenced = false;
    text.lines()
        .map(|line| {
            if is_fence(line) {
                fenced = !fenced;
            }
            if !fenced && is_heading(line) {
                format!("#{line}")
            } else {
                line.to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn push_item(out: &mut Vec<String>, note: &Item, implied: &[String]) {
    let tags: Vec<&str> = note
        .tags
        .iter()
        .filter(|tag| !implied.contains(tag))
        .map(String::as_str)
        .collect();
    let title = if note.title.is_empty() {
        "(no title)"
    } else {
        &note.title
    };
    let mut line = format!("- [{}] {title}", note.id);
    if let Some(stack) = &note.stack {
        let _ = write!(line, " [stack: {stack}]");
    }
    if !tags.is_empty() {
        let _ = write!(line, " ({})", tags.join(", "));
    }
    if !note.summary.is_empty() {
        let _ = write!(line, " — {}", note.summary);
    }
    out.push(line);
    out.push(format!("  {}", note.path));
    if let Some(body) = note.body.as_deref().filter(|body| !body.trim().is_empty()) {
        out.push(String::new());
        out.extend(body.lines().map(|line| {
            if line.is_empty() {
                String::new()
            } else {
                format!("  {line}")
            }
        }));
        out.push(String::new());
    }
}
