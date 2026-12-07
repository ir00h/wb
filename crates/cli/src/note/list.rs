use std::cmp::Ordering;
use std::collections::BTreeMap;

use clap::Args;
use serde::Serialize;
use wb_core::NoteFile;
use wb_model::{NoteId, SectionPath, Tag, same_section_name};

use crate::context::{BoardRef, Context};
use crate::error::{Result, fail};
use crate::git;
use crate::notes::{self, branch_tag, label, malformed_tag, section_of, tag_names};
use crate::output::{list_or_dash, or_dash, table};
use crate::section::missing_section;

#[derive(Args)]
pub struct FilterArgs {
    #[arg(
        long,
        value_name = "SECTION",
        help = "Only notes in this section (a path like `Beds / Spring`, or an id) and the sections inside it"
    )]
    pub section: Option<String>,
    #[arg(
        long,
        requires = "section",
        help = "With --section: leave out the sections inside it"
    )]
    pub exact: bool,
    #[arg(
        long = "tag",
        value_name = "TAG",
        help = "Only notes with this tag. Repeat it for notes that carry every one"
    )]
    pub tags: Vec<String>,
    #[arg(
        long,
        help = "Only notes tagged with the current git branch (`branch/<name>`)"
    )]
    pub here: bool,
    #[command(flatten)]
    pub from: NotesFrom,
    #[arg(
        long,
        value_name = "NAME",
        help = "Only the notes of the stack of this name, top first"
    )]
    pub stack: Option<String>,
}

#[derive(Args, Default)]
pub struct NotesFrom {
    #[arg(
        long,
        help = "Notes in the board's trash instead of those on the board"
    )]
    pub deleted: bool,
    #[arg(
        long,
        help = "Also the board's rules note, which is left out otherwise"
    )]
    pub rules: bool,
}

#[derive(Debug, Serialize)]
pub struct NoteSummary {
    pub id: String,
    pub title: String,
    pub section: Option<String>,
    pub stack: Option<String>,
    pub order: Option<f64>,
    pub tags: Vec<String>,
    pub path: String,
}

fn within(note: Option<&SectionPath>, wanted: &SectionPath, exact: bool) -> bool {
    let names = note.map(SectionPath::names).unwrap_or_default();
    let wanted = wanted.names();
    names.len() >= wanted.len()
        && names
            .iter()
            .zip(wanted)
            .all(|(name, wanted)| same_section_name(name, wanted))
        && (!exact || names.len() == wanted.len())
}

pub fn here_tag(cx: &Context) -> Result<String> {
    if git::repository(cx.cwd()).is_none() {
        fail!(
            "--here needs a git repository, and {} is not inside one",
            cx.cwd().display()
        )
    }
    match git::current_branch(cx.cwd()).and_then(|branch| branch_tag(&branch)) {
        Some(tag) => Ok(tag),
        None => fail!("--here needs a branch, and the repository is on a detached HEAD"),
    }
}

fn in_stack(file: &NoteFile, name: Option<&str>) -> bool {
    name.is_none_or(|name| {
        file.note
            .placement
            .stack
            .as_deref()
            .is_some_and(|stack| same_section_name(stack, name))
    })
}

pub fn filtered(cx: &Context, board: &BoardRef, filter: &FilterArgs) -> Result<Vec<NoteFile>> {
    let wanted = match &filter.section {
        Some(text) => {
            let sections = board.sections()?;
            let Some(path) = sections.current(text).and_then(|id| sections.path_of(id)) else {
                return Err(missing_section(text, &sections));
            };
            Some(path)
        }
        None => None,
    };
    let mut tags = Tag::list(&filter.tags);
    if let Some(tag) = tags.iter().find(|tag| !tag.is_well_formed()) {
        return Err(malformed_tag(&filter.tags, tag.as_str()));
    }
    if filter.here {
        tags.extend(Tag::new(&here_tag(cx)?));
    }
    let notes = if filter.from.deleted {
        board.board.trashed()?
    } else {
        board.board.notes()?
    };
    let mut files: Vec<NoteFile> = notes
        .into_iter()
        .filter(|file| filter.from.rules || !notes::is_rules(file))
        .filter(|file| tags.iter().all(|tag| file.note.shown_tags().contains(tag)))
        .filter(|file| in_stack(file, filter.stack.as_deref()))
        .filter(|file| {
            wanted.as_ref().is_none_or(|wanted| {
                within(file.note.placement.section.as_ref(), wanted, filter.exact)
            })
        })
        .collect();
    let created = created_in_stacks(board, &files)?;
    files.sort_by(|a, b| {
        let place = |file: &NoteFile| {
            (
                section_of(&file.note).unwrap_or_default().to_lowercase(),
                file.note
                    .placement
                    .stack
                    .as_deref()
                    .unwrap_or_default()
                    .to_lowercase(),
            )
        };
        place(a).cmp(&place(b)).then_with(|| {
            if a.note.placement.stack.is_some() {
                top_first(a, b, &created)
            } else {
                let title =
                    |file: &NoteFile| (label(&file.note).to_lowercase(), file.note.id.clone());
                title(a).cmp(&title(b))
            }
        })
    });
    Ok(files)
}

fn created_in_stacks(board: &BoardRef, files: &[NoteFile]) -> Result<BTreeMap<NoteId, f64>> {
    let mut created = BTreeMap::new();
    for file in files
        .iter()
        .filter(|file| file.note.placement.stack.is_some())
    {
        created.insert(
            file.note.id.clone(),
            board.board.created(file)?.unwrap_or_default(),
        );
    }
    Ok(created)
}

pub(super) fn sort_top_first(board: &BoardRef, stack: &mut [NoteFile]) -> Result<()> {
    let created = created_in_stacks(board, stack)?;
    stack.sort_by(|a, b| top_first(a, b, &created));
    Ok(())
}

impl NoteSummary {
    pub(super) fn of(file: &NoteFile) -> NoteSummary {
        NoteSummary {
            id: file.note.id.to_string(),
            title: label(&file.note),
            section: section_of(&file.note),
            stack: file.note.placement.stack.clone(),
            order: file.note.placement.order,
            tags: tag_names(&file.note),
            path: file.path.display().to_string(),
        }
    }
}

pub fn list(cx: &Context, filter: &FilterArgs) -> Result<Vec<NoteSummary>> {
    Ok(filtered(cx, &cx.board()?, filter)?
        .iter()
        .map(NoteSummary::of)
        .collect())
}

fn top_first(a: &NoteFile, b: &NoteFile, created: &BTreeMap<NoteId, f64>) -> Ordering {
    let by_order = match (a.note.placement.order, b.note.placement.order) {
        (Some(x), Some(y)) => x.total_cmp(&y),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    };
    let made = |file: &NoteFile| created.get(&file.note.id).copied().unwrap_or_default();
    by_order
        .then_with(|| made(b).total_cmp(&made(a)))
        .then_with(|| a.note.id.cmp(&b.note.id))
}

pub fn render(notes: &[NoteSummary]) -> String {
    if notes.is_empty() {
        return "No notes.".to_owned();
    }
    let stacked = notes.iter().any(|note| note.stack.is_some());
    let rows: Vec<Vec<String>> = notes
        .iter()
        .map(|note| {
            let mut row = vec![
                note.id.clone(),
                note.title.clone(),
                or_dash(note.section.as_deref()),
            ];
            if stacked {
                row.push(or_dash(note.stack.as_deref()));
            }
            row.push(list_or_dash(&note.tags));
            row
        })
        .collect();
    if stacked {
        table(&["ID", "TITLE", "SECTION", "STACK", "TAGS"], &rows)
    } else {
        table(&["ID", "TITLE", "SECTION", "TAGS"], &rows)
    }
}
