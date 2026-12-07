use std::time::Duration;

use serde::Serialize;
use wb_model::{Change, Error, Op};

use crate::context::Context;
use crate::error::{Failure, Result, fail};
use crate::notes::label;
use crate::output::{count, list_or_dash, table};

use super::{live, not_found, note_ref};

const MINUTES_PER_DAY: i64 = 1440;
const MILLISECONDS_PER_SECOND: f64 = 1000.0;
const SECONDS_PER_MINUTE: u64 = 60;
const DAYS_FROM_YEAR_ZERO_TO_1970: i64 = 719_468;
const DAYS_PER_ERA: i64 = 146_097;
const HEAD_MARK: &str = " *";

pub const MERGE_ABOUT: &str = "Merge two versions of a note (`wb note history` lists them; often two branch tips) into a new version with both as parents, which becomes the head. The note stays where it sits.\n\nThe merged text is a note's content as a version keeps it: an optional front matter with tags and source, a `# Title` line, then the body; `--draft` prints it. It comes from --body, --file (`-` for stdin) or stdin when it is not a terminal. Without text the two are merged line by line from the version both were made from: a part only one side changed takes that change; when both changed one part differently the merge is refused, and `--draft` prints the text with each conflict between `<<<<<<< a`, `=======` and `>>>>>>> b` lines to settle by hand and pass back. Text that still has a conflict marked is refused.\n\nJSON: {id, board, head, a, b, path, title}; with --draft: {id, board, a, b, base, conflicts, text}.";

pub const MERGE_EXAMPLES: &str = "\
Examples:
  wb --workspace boards --board garden note merge n3 v4 v5
  wb --workspace boards --board garden note merge n3 v4 v5 --draft > merged.md
  wb --workspace boards --board garden note merge n3 v4 v5 --file merged.md";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionRow {
    pub v: String,
    pub id: String,
    pub parents: Vec<String>,
    pub at: f64,
    pub author: String,
    pub sealed: bool,
    pub copied_from: Option<String>,
    pub title: String,
    pub head: bool,
}

#[derive(Debug, Serialize)]
pub struct HistoryShown {
    pub id: String,
    pub board: String,
    pub head: Option<String>,
    pub created: Option<f64>,
    pub versions: Vec<VersionRow>,
}

#[derive(Debug, Serialize)]
pub struct HeadSet {
    pub id: String,
    pub board: String,
    pub head: String,
    pub path: String,
    pub title: String,
}

pub fn no_version(id: &str, version: &str) -> Failure {
    Failure(format!(
        "the note {id} has no version {version}; `wb note history {id}` lists them"
    ))
}

pub fn history(cx: &Context, text: &str) -> Result<HistoryShown> {
    let (board, id) = note_ref(cx, text)?;
    let file = live(&board, &id)?;
    let history = board.board.history(&file.note.id)?;
    let head = history.head().map(|head| head.id.clone());
    let versions = history
        .versions()
        .iter()
        .map(|version| VersionRow {
            v: history.label(&version.id),
            id: version.id.to_string(),
            parents: version
                .parents
                .iter()
                .map(|parent| history.label(parent))
                .collect(),
            at: version.at,
            author: version.author.to_string(),
            sealed: version.sealed,
            copied_from: version.copied_from.clone(),
            title: board
                .board
                .version_of(&file, version)
                .map(|note| label(&note))
                .unwrap_or_default(),
            head: head.as_ref() == Some(&version.id),
        })
        .collect();
    Ok(HistoryShown {
        created: board.board.created(&file)?,
        head: history.head_label(),
        versions,
        id,
        board: board.id.to_string(),
    })
}

pub fn render_history(shown: &HistoryShown) -> String {
    if shown.versions.is_empty() {
        return format!(
            "{} has no history yet: it is made with the note's next change",
            shown.id
        );
    }
    let rows: Vec<Vec<String>> = shown
        .versions
        .iter()
        .map(|version| {
            let from = version.copied_from.as_ref().map_or_else(
                || list_or_dash(&version.parents),
                |copied| format!("copy of {copied}"),
            );
            vec![
                format!("{}{}", version.v, if version.head { HEAD_MARK } else { "" }),
                date_time(version.at),
                version.author.clone(),
                from,
                version.title.clone(),
            ]
        })
        .collect();
    format!(
        "{}\n\n* the head: what the note says now",
        table(&["VERSION", "WHEN (UTC)", "BY", "FROM", "TITLE"], &rows)
    )
}

pub fn head(cx: &Context, text: &str, version: &str) -> Result<HeadSet> {
    let (board, id) = note_ref(cx, text)?;
    let file = live(&board, &id)?;
    let op = Op::SetHead {
        note: file.note.id.clone(),
        head: Change {
            base: None,
            to: version.to_owned(),
        },
    };
    board.board.apply(op).map_err(|error| match error {
        Error::NoteNotFound { .. } => not_found(&board, &id),
        Error::VersionNotFound { version, .. } => no_version(&id, &version),
        other => Failure::from(other),
    })?;
    let file = live(&board, &id)?;
    Ok(HeadSet {
        title: label(&file.note),
        path: file.path.display().to_string(),
        head: version.to_owned(),
        id,
        board: board.id.to_string(),
    })
}

pub fn render_head(set: &HeadSet) -> String {
    format!(
        "{} now says what {} says: {}\n{}",
        set.id, set.head, set.title, set.path
    )
}

#[derive(Debug, Serialize)]
pub struct MergeDraftShown {
    pub id: String,
    pub board: String,
    pub a: String,
    pub b: String,
    pub base: Option<String>,
    pub conflicts: u32,
    pub text: String,
}

#[derive(Debug, Serialize)]
pub struct Merged {
    pub id: String,
    pub board: String,
    pub head: String,
    pub a: String,
    pub b: String,
    pub path: String,
    pub title: String,
}

fn merge_refused(id: &str, error: Error) -> Failure {
    match error {
        Error::VersionNotFound { version, .. } => no_version(id, &version),
        Error::BadCall { message, .. } => Failure(message),
        Error::ConflictLeft { .. } => Failure(
            "the merged text still has a conflict marked (<<<<<<< … >>>>>>>); settle it first"
                .to_owned(),
        ),
        other => Failure::from(other),
    }
}

pub fn merge_draft(cx: &Context, text: &str, a: &str, b: &str) -> Result<MergeDraftShown> {
    let (board, id) = note_ref(cx, text)?;
    let file = live(&board, &id)?;
    let draft = board
        .board
        .merge_draft(&file.note.id, a, b)
        .map_err(|error| merge_refused(&id, error))?;
    Ok(MergeDraftShown {
        a: draft.a,
        b: draft.b,
        base: draft.base,
        conflicts: draft.conflicts,
        text: draft.text,
        id,
        board: board.id.to_string(),
    })
}

pub fn render_merge_draft(draft: &MergeDraftShown) -> String {
    draft
        .text
        .strip_suffix('\n')
        .unwrap_or(&draft.text)
        .to_owned()
}

pub fn merge(cx: &Context, text: &str, a: &str, b: &str, merged: Option<String>) -> Result<Merged> {
    let (board, id) = note_ref(cx, text)?;
    let file = live(&board, &id)?;
    let note = &file.note.id;
    let draft = board
        .board
        .merge_draft(note, a, b)
        .map_err(|error| merge_refused(&id, error))?;
    let merged = match merged {
        Some(merged) => merged,
        None if draft.conflicts == 0 => draft.text.clone(),
        None => fail!(
            "{} and {} conflict in {}; settle them by hand: `wb note merge {id} {a} {b} --draft > merged.md`, edit it, then `wb note merge {id} {a} {b} --file merged.md`",
            draft.a,
            draft.b,
            count(draft.conflicts as usize, "place", "places")
        ),
    };
    board
        .board
        .merge_versions(note, &draft.a, &draft.b, &merged)
        .map_err(|error| merge_refused(&id, error))?;
    let head = board.board.history(note)?.head_label().unwrap_or_default();
    let file = live(&board, &id)?;
    Ok(Merged {
        title: label(&file.note),
        path: file.path.display().to_string(),
        head,
        a: draft.a,
        b: draft.b,
        id,
        board: board.id.to_string(),
    })
}

pub fn render_merged(merged: &Merged) -> String {
    format!(
        "{} merged {} and {} into {}, its head now: {}\n{}",
        merged.id, merged.a, merged.b, merged.head, merged.title, merged.path
    )
}

fn date_time(at: f64) -> String {
    let minutes = minutes_since_1970(at);
    let (days, minute) = (
        minutes.div_euclid(MINUTES_PER_DAY),
        minutes.rem_euclid(MINUTES_PER_DAY),
    );
    let shifted = days + DAYS_FROM_YEAR_ZERO_TO_1970;
    let era = shifted.div_euclid(DAYS_PER_ERA);
    let day_of_era = shifted - era * DAYS_PER_ERA;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_from_march = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_from_march + 2) / 5 + 1;
    let month = if month_from_march < 10 {
        month_from_march + 3
    } else {
        month_from_march - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}",
        minute / 60,
        minute % 60
    )
}

fn minutes_since_1970(at: f64) -> i64 {
    Duration::try_from_secs_f64(at / MILLISECONDS_PER_SECOND).map_or(0, |since| {
        i64::try_from(since.as_secs() / SECONDS_PER_MINUTE).unwrap_or(i64::MAX)
    })
}

#[cfg(test)]
mod tests {
    use super::date_time;

    #[test]
    fn moments_read_as_dates_in_utc() {
        assert_eq!(date_time(0.0), "1970-01-01 00:00");
        assert_eq!(date_time(1_763_574_060_000.0), "2025-11-19 17:41");
        assert_eq!(date_time(951_782_400_000.0), "2000-02-29 00:00");
        assert_eq!(date_time(1_795_273_931_975.0), "2026-11-21 15:12");
    }
}
