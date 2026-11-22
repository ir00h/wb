use std::time::Duration;

use serde::Serialize;
use wb_model::{Error, Outcome};

use crate::context::Context;
use crate::error::{Failure, Result, fail};
use crate::notes::label;
use crate::output::{list_or_dash, table};

use super::{live, not_found, note_ref};

const MINUTES_PER_DAY: i64 = 1440;
const MILLISECONDS_PER_SECOND: f64 = 1000.0;
const SECONDS_PER_MINUTE: u64 = 60;
const DAYS_FROM_YEAR_ZERO_TO_1970: i64 = 719_468;
const DAYS_PER_ERA: i64 = 146_097;
const HEAD_MARK: &str = " *";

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
    let outcome = board
        .board
        .set_head(&file.note.id, version)
        .map_err(|error| match error {
            Error::NoteNotFound { .. } => not_found(&board, &id),
            Error::VersionNotFound { version, .. } => no_version(&id, &version),
            other => Failure::from(other),
        })?;
    if !matches!(outcome, Outcome::Applied { .. }) {
        fail!("the note {id} changed while its head was being set; nothing was written")
    }
    let file = live(&board, &id)?;
    let head = board
        .board
        .history(&file.note.id)?
        .head_label()
        .unwrap_or_else(|| version.trim().to_owned());
    Ok(HeadSet {
        title: label(&file.note),
        path: file.path.display().to_string(),
        head,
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
