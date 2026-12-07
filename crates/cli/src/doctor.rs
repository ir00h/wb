use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;
use std::process::ExitCode;

use clap::Args;
use serde::Serialize;
use serde_json::Value;
use wb_core::{AttachmentFault, NoteFile};
use wb_model::{
    ATTACHMENTS_FOLDER, BoardConfig, BoardId, Error, NoteKind, SectionId, SectionPath, Tag,
    links_in, same_section_name, unreadable,
};

use crate::context::{BoardRef, Context};
use crate::error::Result;
use crate::git;
use crate::notes::{branch_of, is_rules};
use crate::output::{count, emit};
use crate::places::Places;

pub const LONG_ABOUT: &str = "Check a board for problems. Errors: broken links, notes naming a section the config lacks, sibling sections sharing a name, two files with one id, a default or archive section that does not exist, a board.config.json that is not valid JSON, more than one rules note (duplicate-rules). Warnings: a board linked to a repository without rules (missing-rules; `wb rules init`), tags used by one note only (not counting branch tags and coloured tags), files without a usable id, branch/ tags whose branch is gone from the linked repository (not counting notes in the archive section), board cards whose board is missing, links to attachments that are not there (missing-attachment), attachment folders whose note is gone (orphan-attachments), a stack whose notes are in several sections (stack-across-sections), a stack of one note (stack-of-one), two notes of a stack with the same order (duplicate-order).\n\nExits with 1 when it finds an error.\n\nJSON: {boards: [{board, problems: [{level, kind, note, file, message}]}], errors, warnings}";

#[derive(Args)]
pub struct DoctorArgs {
    #[arg(long, help = "Check every board of the workspace")]
    all_boards: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Level {
    Error,
    Warning,
}

#[derive(Debug, Serialize)]
struct Problem {
    level: Level,
    kind: &'static str,
    note: Option<String>,
    file: Option<String>,
    message: String,
}

#[derive(Debug, Serialize)]
struct BoardReport {
    board: String,
    problems: Vec<Problem>,
}

#[derive(Debug, Serialize)]
struct Report {
    boards: Vec<BoardReport>,
    errors: usize,
    warnings: usize,
}

pub fn run(cx: &Context, args: &DoctorArgs) -> Result<ExitCode> {
    let boards = if args.all_boards {
        cx.workspace()?
            .boards()?
            .into_iter()
            .map(|info| cx.board_named(info.id.as_str()))
            .collect::<Result<Vec<_>>>()?
    } else {
        vec![cx.board()?]
    };
    let mut notes_of = NotesOf::new(cx);
    let mut reports = Vec::new();
    for board in &boards {
        reports.push(BoardReport {
            board: board.id.to_string(),
            problems: check_board(cx, board, &mut notes_of)?,
        });
    }
    let tally = |level| {
        reports
            .iter()
            .flat_map(|report| &report.problems)
            .filter(|problem| problem.level == level)
            .count()
    };
    let report = Report {
        errors: tally(Level::Error),
        warnings: tally(Level::Warning),
        boards: reports,
    };
    emit(cx.json, &report, render)?;
    Ok(if report.errors > 0 {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    })
}

struct NotesOf<'a> {
    cx: &'a Context,
    boards: HashMap<String, Option<BTreeSet<String>>>,
}

impl NotesOf<'_> {
    fn new(cx: &Context) -> NotesOf<'_> {
        NotesOf {
            cx,
            boards: HashMap::new(),
        }
    }

    fn reaches(&mut self, board: &str, id: &str) -> bool {
        let cx = self.cx;
        self.boards
            .entry(board.to_owned())
            .or_insert_with(|| {
                let id = BoardId::parse(board).ok()?;
                let notes = cx.workspace().ok()?.board(&id).ok()?.notes().ok()?;
                Some(notes.iter().map(|file| file.note.id.to_string()).collect())
            })
            .as_ref()
            .is_some_and(|ids| ids.contains(id))
    }
}

struct Findings {
    problems: Vec<Problem>,
    config_file: String,
}

impl Findings {
    fn about_the_config(&mut self, level: Level, kind: &'static str, message: String) {
        let file = self.config_file.clone();
        self.add(level, kind, None, Some(&file), message);
    }

    fn add(
        &mut self,
        level: Level,
        kind: &'static str,
        note: Option<&str>,
        file: Option<&str>,
        message: String,
    ) {
        self.problems.push(Problem {
            level,
            kind,
            note: note.map(str::to_owned),
            file: file.map(str::to_owned),
            message,
        });
    }
}

fn check_board(cx: &Context, board: &BoardRef, notes_of: &mut NotesOf) -> Result<Vec<Problem>> {
    let mut found = Findings {
        problems: Vec::new(),
        config_file: board
            .board
            .config_path()
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
    };
    let notes = board.board.notes()?;
    let config = match board.board.config() {
        Ok(config) => Some(config),
        Err(error) => {
            let why = match error {
                Error::Malformed { path, message } => format!("{path} is not valid: {message}"),
                other => other.to_string(),
            };
            found.about_the_config(
                Level::Error,
                "invalid-config",
                format!("{why}; nothing writes it until it is fixed"),
            );
            None
        }
    };
    let repositories = if config.is_some() {
        cx.linked_repositories(board)?
    } else {
        Vec::new()
    };
    if let Some(config) = &config {
        let places = Places::new(config);
        check_sections(config, &places, &notes, &mut found);
        check_tags(config, &places, &repositories, &notes, &mut found);
        check_stacks(&notes, &mut found);
        check_layouts(config, &mut found);
    }
    check_rules(&repositories, &notes, &mut found);
    check_files(board, &mut found)?;
    for file in &notes {
        check_links(board, file, notes_of, &mut found);
    }
    check_board_cards(cx, board, &notes, &mut found);
    check_attachments(board, &notes, &mut found)?;
    Ok(found.problems)
}

fn check_sections(config: &BoardConfig, places: &Places, notes: &[NoteFile], found: &mut Findings) {
    let sections = &places.sections;
    let mut groups: Vec<Vec<SectionId>> = Vec::new();
    for entry in config.section_entries() {
        let Some(id) = SectionId::parse(&entry.id)
            .ok()
            .filter(|id| sections.contains(id))
        else {
            continue;
        };
        let parent = sections.parent_of(&id);
        let sibling = groups.iter_mut().find(|group| {
            sections.parent_of(&group[0]) == parent
                && config
                    .section_entries()
                    .iter()
                    .find(|other| other.id == group[0].as_str())
                    .is_some_and(|other| same_section_name(&other.name, &entry.name))
        });
        match sibling {
            Some(group) if !group.contains(&id) => group.push(id),
            Some(_) => {}
            None => groups.push(vec![id]),
        }
    }
    for group in groups.iter().filter(|group| group.len() > 1) {
        let path = sections
            .path_of(&group[0])
            .map(|path| path.to_string())
            .unwrap_or_default();
        let ids: Vec<&str> = group.iter().map(SectionId::as_str).collect();
        found.add(
            Level::Error,
            "duplicate-sections",
            None,
            None,
            format!(
                "{} sections are called \"{path}\" ({}); a note naming that path reaches only the first",
                group.len(),
                ids.join(", ")
            ),
        );
    }
    for (key, id) in [
        ("defaultSection", &config.default_section),
        ("archiveSection", &config.archive_section),
    ] {
        let missing = id.as_deref().filter(|id| {
            SectionId::parse(id)
                .ok()
                .is_none_or(|id| !sections.contains(&id))
        });
        if let Some(id) = missing {
            found.about_the_config(
                Level::Error,
                "missing-section",
                format!("{key} is {id}, a section the board does not have"),
            );
        }
    }
    for file in notes {
        let Some(path) = file.note.placement.section.as_ref() else {
            continue;
        };
        if sections.of_note_line(path).is_none() {
            found.add(
                Level::Error,
                "unknown-section",
                Some(file.note.id.as_str()),
                Some(&file.name),
                format!(
                    "{} names the section \"{path}\", which the board's config does not have",
                    file.note.id
                ),
            );
        }
    }
}

fn tag_counts<'a>(notes: impl Iterator<Item = &'a NoteFile>) -> BTreeMap<String, usize> {
    let mut counts = BTreeMap::new();
    for tag in notes.flat_map(|file| &file.note.tags) {
        *counts.entry(tag.to_string()).or_insert(0) += 1;
    }
    counts
}

fn check_tags(
    config: &BoardConfig,
    places: &Places,
    repositories: &[String],
    notes: &[NoteFile],
    found: &mut Findings,
) {
    let coloured: BTreeSet<String> = config
        .tag_colours()
        .into_iter()
        .map(|colour| colour.name)
        .collect();
    for (tag, carried) in tag_counts(notes.iter()) {
        if carried == 1 && branch_of(&tag).is_none() && !coloured.contains(&tag) {
            let holder = notes
                .iter()
                .find(|file| file.note.tags.iter().any(|other| other.as_str() == tag))
                .map(|file| file.note.id.to_string())
                .unwrap_or_default();
            found.add(
                Level::Warning,
                "single-use-tag",
                Some(&holder),
                None,
                format!("the tag \"{tag}\" is used by {holder} only; is it a misspelling?"),
            );
        }
    }
    let readable: Vec<Vec<git::Branch>> = repositories
        .iter()
        .filter_map(|repository| git::branches(Path::new(repository)))
        .collect();
    if readable.is_empty() {
        return;
    }
    let existing: BTreeSet<String> = readable
        .into_iter()
        .flatten()
        .filter_map(|branch| Tag::new(&branch.name))
        .map(|tag| tag.to_string())
        .collect();
    let live = notes.iter().filter(|file| !places.in_archive(file));
    for (tag, carried) in tag_counts(live) {
        if let Some(branch) = branch_of(&tag).filter(|branch| !existing.contains(*branch)) {
            found.add(
                Level::Warning,
                "stale-branch-tag",
                None,
                None,
                format!(
                    "{} tagged \"{tag}\", but the linked repository has no branch {branch}",
                    count(carried, "note is", "notes are")
                ),
            );
        }
    }
}

fn same_section(one: Option<&SectionPath>, other: Option<&SectionPath>) -> bool {
    let (one, other) = (
        one.map(SectionPath::names).unwrap_or_default(),
        other.map(SectionPath::names).unwrap_or_default(),
    );
    one.len() == other.len()
        && one
            .iter()
            .zip(other)
            .all(|(one, other)| same_section_name(one, other))
}

fn check_stacks(notes: &[NoteFile], found: &mut Findings) {
    let mut stacks: Vec<(&str, Vec<&NoteFile>)> = Vec::new();
    for file in notes {
        let Some(name) = file.note.placement.stack.as_deref() else {
            continue;
        };
        match stacks
            .iter_mut()
            .find(|(other, _)| same_section_name(other, name))
        {
            Some((_, files)) => files.push(file),
            None => stacks.push((name, vec![file])),
        }
    }
    for (name, files) in &stacks {
        let mut piles: Vec<Vec<&NoteFile>> = Vec::new();
        for file in files {
            let section = file.note.placement.section.as_ref();
            match piles
                .iter_mut()
                .find(|pile| same_section(pile[0].note.placement.section.as_ref(), section))
            {
                Some(pile) => pile.push(file),
                None => piles.push(vec![file]),
            }
        }
        if piles.len() > 1 {
            let places: Vec<String> = piles
                .iter()
                .map(|pile| {
                    let ids: Vec<&str> = pile.iter().map(|file| file.note.id.as_str()).collect();
                    let section = pile[0]
                        .note
                        .placement
                        .section
                        .as_ref()
                        .map_or_else(|| "no section".to_owned(), ToString::to_string);
                    format!("{section} ({})", ids.join(", "))
                })
                .collect();
            found.add(
                Level::Warning,
                "stack-across-sections",
                None,
                None,
                format!(
                    "the stack \"{name}\" has notes in {} sections: {}; a stack lies in one, so these are separate piles. `wb note stack <ids> --name \"{name}\" --section <path>` gathers them",
                    piles.len(),
                    places.join("; ")
                ),
            );
        }
        for pile in &piles {
            check_pile(name, pile, found);
        }
    }
}

fn check_pile(name: &str, pile: &[&NoteFile], found: &mut Findings) {
    if let [only] = pile {
        let id = only.note.id.as_str();
        found.add(
            Level::Warning,
            "stack-of-one",
            Some(id),
            Some(&only.name),
            format!(
                "{id} is the only note in the stack \"{name}\"; `wb note unstack {id}` makes it a card of its own"
            ),
        );
    }
    let mut seen: Vec<(f64, &str)> = Vec::new();
    for file in pile {
        let Some(order) = file.note.placement.order else {
            continue;
        };
        let id = file.note.id.as_str();
        match seen.iter().find(|(other, _)| other.total_cmp(&order).is_eq()) {
            Some((_, first)) => found.add(
                Level::Warning,
                "duplicate-order",
                Some(id),
                Some(&file.name),
                format!(
                    "{id} and {first} have the same order ({order}) in the stack \"{name}\", so their places are not decided; `wb note stack {id} --top` or `--bottom` gives it one"
                ),
            ),
            None => seen.push((order, id)),
        }
    }
}

fn check_layouts(config: &BoardConfig, found: &mut Findings) {
    let entries = config.section_entries();
    let mut unreadable_in = |whose: String, layout: Option<&Value>| {
        let keys = layout.map(unreadable).unwrap_or_default();
        if keys.is_empty() {
            return;
        }
        found.about_the_config(Level::Warning, "unreadable-layout",
            format!(
                "the layout of {whose} has {} the app ignores: {}; set it again with `wb section set` or `wb board set`",
                if keys.len() == 1 { "a value" } else { "values" },
                keys.join(", ")
            ),
        );
    };
    unreadable_in("the board".to_owned(), config.layout.as_ref());
    for entry in entries {
        unreadable_in(format!("section \"{}\"", entry.name), entry.layout.as_ref());
    }
    for entry in entries {
        let next = entry
            .next
            .as_ref()
            .and_then(Value::as_str)
            .filter(|next| !entries.iter().any(|other| other.id == *next));
        if let Some(next) = next {
            found.about_the_config(Level::Warning, "missing-next-section",
                format!(
                    "section \"{}\" moves its notes on to {next}, which the board does not have; `wb section set \"{}\" --no-next` takes it away",
                    entry.name, entry.name
                ),
            );
        }
    }
}

fn check_rules(repositories: &[String], notes: &[NoteFile], found: &mut Findings) {
    let rules: Vec<&NoteFile> = notes.iter().filter(|file| is_rules(file)).collect();
    if let [_, second, ..] = rules.as_slice() {
        let files: Vec<&str> = rules.iter().map(|file| file.name.as_str()).collect();
        found.add(
            Level::Error,
            "duplicate-rules",
            Some(second.note.id.as_str()),
            Some(&second.name),
            format!(
                "{} notes hold the board's rules ({}); keep one and delete the others with `wb note rm <id> --force`",
                rules.len(),
                files.join(", ")
            ),
        );
    }
    if rules.is_empty() && !repositories.is_empty() {
        found.add(
            Level::Warning,
            "missing-rules",
            None,
            None,
            "the board is linked to a repository but has no rules for the agents working on it; `wb rules init` writes a first version".to_owned(),
        );
    }
}

fn check_files(board: &BoardRef, found: &mut Findings) -> Result<()> {
    let faults = board.board.file_faults()?;
    for (id, files) in &faults.duplicates {
        found.add(
            Level::Error,
            "duplicate-id",
            Some(id.as_str()),
            files.first().map(String::as_str),
            format!(
                "{} files hold the id {id}: {}; give all but one another id",
                files.len(),
                files.join(", ")
            ),
        );
    }
    for file in &faults.strays {
        found.add(
            Level::Warning,
            "no-id",
            None,
            Some(file),
            format!("{file} has no usable id; the app gives it one when it next opens the board"),
        );
    }
    Ok(())
}

fn check_links(board: &BoardRef, file: &NoteFile, notes_of: &mut NotesOf, found: &mut Findings) {
    for link in links_in(&file.note.body) {
        let reached =
            link.is_well_formed() && notes_of.reaches(link.board_or(board.id.as_str()), &link.id);
        if reached {
            continue;
        }
        let why = if link.is_well_formed() {
            "which does not exist"
        } else {
            "which is not an id"
        };
        found.add(
            Level::Error,
            "broken-link",
            Some(file.note.id.as_str()),
            Some(&file.name),
            format!("{} links to {}, {why}", file.note.id, link.written()),
        );
    }
}

fn check_board_cards(cx: &Context, board: &BoardRef, notes: &[NoteFile], found: &mut Findings) {
    for file in notes
        .iter()
        .filter(|file| file.note.kind == NoteKind::Board)
    {
        let Some(folder) = file.note.board.as_deref() else {
            continue;
        };
        let opened = format!("{}/{folder}", board.id);
        let exists = BoardId::parse(&opened).ok().is_some_and(|id| {
            cx.workspace()
                .is_ok_and(|workspace| workspace.board(&id).is_ok())
        });
        if !exists {
            found.add(
                Level::Warning,
                "missing-board",
                Some(file.note.id.as_str()),
                Some(&file.name),
                format!(
                    "{} opens the board {opened}, which does not exist",
                    file.note.id
                ),
            );
        }
    }
}

fn why_not(fault: AttachmentFault, link: &str) -> String {
    match fault {
        AttachmentFault::NotAPath => {
            format!("\"{link}\" is not a path inside the board's {ATTACHMENTS_FOLDER} folder")
        }
        AttachmentFault::NotPlain => {
            format!("\"{link}\" is not a plain path: it may not hold empty, . or .. parts")
        }
        AttachmentFault::OutsideTheFiles => {
            format!("\"{link}\" is not inside the board's {ATTACHMENTS_FOLDER} folder")
        }
        AttachmentFault::NoFilesFolder => {
            format!("the board has no {ATTACHMENTS_FOLDER} folder, so \"{link}\" does not exist")
        }
        AttachmentFault::Missing => format!("\"{link}\" does not exist"),
        AttachmentFault::LeadsOutside => {
            format!("\"{link}\" leads outside the board's {ATTACHMENTS_FOLDER} folder")
        }
    }
}

fn check_attachments(board: &BoardRef, notes: &[NoteFile], found: &mut Findings) -> Result<()> {
    for file in notes {
        for link in wb_model::attachment_links(&file.note.body) {
            if let Some(fault) = board.board.attachment_fault(&link) {
                found.add(
                    Level::Warning,
                    "missing-attachment",
                    Some(file.note.id.as_str()),
                    Some(&file.name),
                    format!(
                        "{} links to an attachment that cannot be opened: {}",
                        file.note.id,
                        why_not(fault, &link)
                    ),
                );
            }
        }
    }
    let trashed: BTreeSet<String> = board
        .board
        .trashed()?
        .into_iter()
        .map(|file| file.note.id.to_string())
        .collect();
    for id in board.board.attachment_folders() {
        if notes.iter().any(|file| file.note.id.as_str() == id) {
            continue;
        }
        let folder = format!("{ATTACHMENTS_FOLDER}/{id}");
        let message = if trashed.contains(&id) {
            format!(
                "{folder} belongs to {id}, which is in the trash; `wb note restore {id}` brings the note back to it, or delete the folder"
            )
        } else {
            format!(
                "{folder} belongs to no note on the board; delete it, or move it to the note it belongs to"
            )
        };
        found.add(
            Level::Warning,
            "orphan-attachments",
            Some(&id),
            Some(&folder),
            message,
        );
    }
    Ok(())
}

fn render(report: &Report) -> String {
    let mut out = Vec::new();
    for board in &report.boards {
        if board.problems.is_empty() {
            out.push(format!("{}: no problems", board.board));
            continue;
        }
        let errors = board
            .problems
            .iter()
            .filter(|problem| problem.level == Level::Error)
            .count();
        out.push(format!(
            "{}: {}, {}",
            board.board,
            count(errors, "error", "errors"),
            count(board.problems.len() - errors, "warning", "warnings")
        ));
        for problem in &board.problems {
            let level = match problem.level {
                Level::Error => "error  ",
                Level::Warning => "warning",
            };
            out.push(format!("  {level}  {}", problem.message));
        }
    }
    out.join("\n")
}
