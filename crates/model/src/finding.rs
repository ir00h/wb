use alloc::borrow::ToOwned;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};

use crate::links::links_in;
use crate::note::Note;

const LABEL_LENGTH: usize = 60;
const EXCERPT_LENGTH: usize = 120;
const ELLIPSIS: &str = "…";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Backlink {
    pub board: String,
    pub id: String,
    pub title: String,
    pub section: Option<String>,
    pub label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct WorkspaceHit {
    pub board: String,
    pub board_name: String,
    pub id: String,
    pub title: String,
    pub section: Option<String>,
    pub tags: Vec<String>,
    pub excerpt: String,
}

#[must_use]
pub fn label(note: &Note) -> String {
    if !note.title.is_empty() {
        return note.title.clone();
    }
    let first = note
        .body
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or_default()
        .trim();
    if first.chars().count() <= LABEL_LENGTH {
        return first.to_owned();
    }
    let cut: String = first.chars().take(LABEL_LENGTH - 1).collect();
    format!("{}{ELLIPSIS}", cut.trim_end())
}

fn section_of(note: &Note) -> Option<String> {
    note.placement.section.as_ref().map(ToString::to_string)
}

fn tag_names(note: &Note) -> Vec<String> {
    note.shown_tags()
        .iter()
        .map(|tag| tag.as_str().to_owned())
        .collect()
}

#[must_use]
pub fn backlink_from(note: &Note, written_on: &str, board: &str, id: &str) -> Option<Backlink> {
    let first = links_in(&note.body)
        .into_iter()
        .find(|link| link.reaches(written_on, board, id))?;
    Some(Backlink {
        board: written_on.to_owned(),
        id: note.id.as_str().to_owned(),
        title: label(note),
        section: section_of(note),
        label: first.label,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Query {
    text: String,
    words: Vec<String>,
}

impl Query {
    #[must_use]
    pub fn new(text: &str) -> Query {
        let text = text.to_lowercase();
        let words = text.split_whitespace().map(str::to_owned).collect();
        Query { text, words }
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.words.is_empty()
    }

    #[must_use]
    pub fn holds(&self, note: &Note) -> bool {
        let haystack = format!(
            "{}\n{}\n{}",
            note.title,
            note.body,
            tag_names(note).join(" ")
        )
        .to_lowercase();
        self.words
            .iter()
            .all(|word| haystack.contains(word.as_str()))
    }

    #[must_use]
    pub fn hit(&self, note: &Note, board: &str, board_name: &str) -> Option<WorkspaceHit> {
        if self.is_empty() || note.is_rules() || !self.holds(note) {
            return None;
        }
        let title = note.title.to_lowercase();
        let line = find_text(note, &self.text)
            .or_else(|| {
                self.words
                    .iter()
                    .find(|word| !title.contains(word.as_str()))
                    .and_then(|word| find_text(note, word))
            })
            .unwrap_or_else(|| note.title.clone());
        Some(WorkspaceHit {
            board: board.to_owned(),
            board_name: board_name.to_owned(),
            id: note.id.as_str().to_owned(),
            title: label(note),
            section: section_of(note),
            tags: tag_names(note),
            excerpt: around(&line, &self.words, EXCERPT_LENGTH),
        })
    }
}

#[must_use]
pub fn line_holding(note: &Note, text: &str) -> Option<String> {
    find_text(note, &text.to_lowercase())
}

fn find_text(note: &Note, wanted: &str) -> Option<String> {
    let holds = |line: &str| line.to_lowercase().contains(wanted);
    if holds(&note.title) {
        return Some(note.title.clone());
    }
    if let Some(line) = note.body.lines().find(|line| holds(line)) {
        return Some(line.trim().to_owned());
    }
    let tags = tag_names(note);
    tags.iter()
        .any(|tag| holds(tag))
        .then(|| format!("tags: {}", tags.join(", ")))
}

fn around(line: &str, words: &[String], length: usize) -> String {
    let letters: Vec<char> = line.chars().collect();
    if letters.len() <= length {
        return line.to_owned();
    }
    let lower: Vec<char> = line.to_lowercase().chars().collect();
    let first = words
        .iter()
        .filter_map(|word| {
            let word: Vec<char> = word.chars().collect();
            (0..lower.len().saturating_sub(word.len().saturating_sub(1)))
                .find(|&at| lower[at..].starts_with(&word))
        })
        .min()
        .unwrap_or(0);
    let first = if lower.len() == letters.len() {
        first
    } else {
        0
    };
    let start = first.saturating_sub(length / 3);
    let end = (start + length).min(letters.len());
    let cut: String = letters[start..end].iter().collect();
    format!(
        "{}{}{}",
        if start > 0 { ELLIPSIS } else { "" },
        cut.trim(),
        if end < letters.len() { ELLIPSIS } else { "" }
    )
}

#[cfg(test)]
mod tests {
    use alloc::vec;

    use super::*;
    use crate::id::NoteId;
    use crate::note::NoteKind;
    use crate::section_path::SectionPath;
    use crate::tag::Tag;

    fn note(title: &str, body: &str, tags: &[&str]) -> Note {
        let mut note = Note::new(NoteId::parse("n1abc").expect("an id"));
        note.title = title.to_owned();
        note.body = body.to_owned();
        note.tags = Tag::list(tags);
        note
    }

    #[test]
    fn a_note_without_a_title_is_called_by_its_first_line() {
        assert_eq!(label(&note("Plant list", "x", &[])), "Plant list");
        assert_eq!(label(&note("", "\n  tomatoes \nbeans", &[])), "tomatoes");
        let long = "a".repeat(80);
        assert_eq!(label(&note("", &long, &[])).chars().count(), LABEL_LENGTH);
    }

    #[test]
    fn every_word_must_be_somewhere_in_the_note() {
        let query = Query::new("Tomato PLAN");
        assert!(query.holds(&note("Tomatoes", "", &["plan"])));
        assert!(!query.holds(&note("Tomatoes", "", &[])));
        assert!(Query::new("  ").is_empty());
    }

    #[test]
    fn a_hit_shows_the_line_that_holds_the_words() {
        let mut found = note("Garden", "first line\nwater the tomatoes daily", &["plan"]);
        found.placement.section = SectionPath::parse("Beds/North");
        let hit = Query::new("tomatoes")
            .hit(&found, "garden", "Garden")
            .expect("a hit");
        assert_eq!(hit.excerpt, "water the tomatoes daily");
        assert_eq!(hit.section.as_deref(), Some("Beds/North"));
        assert_eq!(hit.tags, vec!["plan".to_owned()]);
        let by_tag = Query::new("plan")
            .hit(&found, "garden", "Garden")
            .expect("a hit");
        assert_eq!(by_tag.excerpt, "tags: plan");
        let in_title = Query::new("garden")
            .hit(&found, "garden", "Garden")
            .expect("a hit");
        assert_eq!(in_title.excerpt, "Garden");
    }

    #[test]
    fn the_whole_text_is_found_in_the_title_a_line_or_the_tags() {
        let found = note("Retry queue", "first\nThe Load test\n", &["perf"]);
        assert_eq!(
            line_holding(&found, "QUEUE").as_deref(),
            Some("Retry queue")
        );
        assert_eq!(
            line_holding(&found, "load TEST").as_deref(),
            Some("The Load test")
        );
        assert_eq!(line_holding(&found, "perf").as_deref(), Some("tags: perf"));
        assert_eq!(line_holding(&found, "queue load"), None);
    }

    #[test]
    fn a_long_line_is_cut_around_the_first_word() {
        let line = format!("{} needle {}", "x".repeat(200), "y".repeat(200));
        let cut = around(&line, &["needle".to_owned()], EXCERPT_LENGTH);
        assert!(cut.starts_with(ELLIPSIS) && cut.ends_with(ELLIPSIS));
        assert!(cut.contains("needle"));
    }

    #[test]
    fn rules_are_never_a_hit() {
        let mut rules = note("Rules for this board", "tomatoes", &[]);
        rules.kind = NoteKind::Rules;
        assert_eq!(Query::new("tomatoes").hit(&rules, "garden", "Garden"), None);
    }

    #[test]
    fn a_backlink_names_the_first_link_that_reaches_the_note() {
        let linking = note("", "see [[n9abc]] and [[garden#n2abc|the beds]]", &[]);
        let back = backlink_from(&linking, "kitchen", "garden", "n2abc").expect("a backlink");
        assert_eq!(back.board, "kitchen");
        assert_eq!(back.label.as_deref(), Some("the beds"));
        assert_eq!(backlink_from(&linking, "kitchen", "garden", "n7abc"), None);
        let written = serde_json::to_value(&back).expect("json");
        assert_eq!(
            written,
            serde_json::json!({"board":"kitchen","id":"n1abc","title":"see [[n9abc]] and [[garden#n2abc|the beds]]","section":null,"label":"the beds"})
        );
    }
}
