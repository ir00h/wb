use alloc::borrow::ToOwned;
use alloc::format;
use alloc::string::String;

use crate::note::Note;

const LABEL_LENGTH: usize = 60;
const ELLIPSIS: &str = "…";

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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::id::NoteId;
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
}
