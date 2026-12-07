use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;

use crate::id::{BoardId, NoteId};

const OPENING: &str = "[[";
const CLOSING: &str = "]]";
const LABEL_MARK: char = '|';
const BOARD_MARK: char = '#';
const FENCE_LENGTH: usize = 3;
const MOST_FENCE_INDENT: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub board: Option<String>,
    pub id: String,
    pub label: Option<String>,
}

impl Link {
    #[must_use]
    pub fn is_well_formed(&self) -> bool {
        NoteId::parse(&self.id).is_ok()
            && self
                .board
                .as_deref()
                .is_none_or(|board| BoardId::parse(board).is_ok())
    }

    #[must_use]
    pub fn board_or<'a>(&'a self, written_on: &'a str) -> &'a str {
        self.board.as_deref().unwrap_or(written_on)
    }

    #[must_use]
    pub fn reaches(&self, written_on: &str, board: &str, id: &str) -> bool {
        self.is_well_formed() && self.id == id && self.board_or(written_on) == board
    }

    #[must_use]
    pub fn target(&self) -> String {
        match &self.board {
            Some(board) => format!("{board}{BOARD_MARK}{}", self.id),
            None => self.id.clone(),
        }
    }

    #[must_use]
    pub fn written(&self) -> String {
        let label = self
            .label
            .as_deref()
            .map(|label| format!("{LABEL_MARK}{label}"))
            .unwrap_or_default();
        format!("{OPENING}{}{label}{CLOSING}", self.target())
    }
}

#[must_use]
pub fn links_in(body: &str) -> Vec<Link> {
    if !body.contains(OPENING) {
        return Vec::new();
    }
    let mut links = Vec::new();
    for (start, end) in prose_ranges(body) {
        find_links(&body[start..end], &mut links);
    }
    links
}

fn find_links(text: &str, out: &mut Vec<Link>) {
    let mut from = 0;
    while let Some(open) = text[from..].find(OPENING).map(|at| from + at) {
        let extra_brackets = text[open..]
            .bytes()
            .take_while(|byte| *byte == b'[')
            .count()
            - 2;
        let inner = open + extra_brackets + OPENING.len();
        let rest = &text[inner..];
        let Some(close) = rest.find(CLOSING) else {
            break;
        };
        let inside = &rest[..close];
        if inside.contains('\n') || inside.contains(OPENING) || inside.trim().is_empty() {
            from = inner;
            continue;
        }
        let (target, label) = match inside.split_once(LABEL_MARK) {
            Some((target, label)) => (
                target.trim(),
                Some(label.trim().to_string()).filter(|label| !label.is_empty()),
            ),
            None => (inside.trim(), None),
        };
        let (board, id) = match target.rsplit_once(BOARD_MARK) {
            Some((board, id)) => (Some(board.trim().to_string()), id.trim().to_string()),
            None => (None, target.to_string()),
        };
        out.push(Link { board, id, label });
        from = inner + close + CLOSING.len();
    }
}

fn prose_ranges(body: &str) -> Vec<(usize, usize)> {
    let mut ranges = Vec::new();
    for (start, end) in outside_fences(body) {
        let mut at = start;
        for (code_start, code_end) in code_spans(body, start, end) {
            ranges.push((at, code_start));
            at = code_end;
        }
        ranges.push((at, end));
    }
    ranges.retain(|(start, end)| start < end);
    ranges
}

fn outside_fences(body: &str) -> Vec<(usize, usize)> {
    let mut ranges = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    let (mut prose_start, mut offset) = (0, 0);
    for line in body.split_inclusive('\n') {
        let line_start = offset;
        offset += line.len();
        match (fence, fence_marker(line)) {
            (None, Some(opened)) => {
                ranges.push((prose_start, line_start));
                fence = Some(opened);
            }
            (Some((mark, length)), Some((closing, closing_length)))
                if mark == closing
                    && closing_length >= length
                    && line.trim_start().trim_start_matches(mark).trim().is_empty() =>
            {
                fence = None;
                prose_start = offset;
            }
            _ => {}
        }
    }
    if fence.is_none() {
        ranges.push((prose_start, body.len()));
    }
    ranges
}

fn fence_marker(line: &str) -> Option<(char, usize)> {
    let indent = line.len() - line.trim_start_matches(' ').len();
    if indent > MOST_FENCE_INDENT {
        return None;
    }
    let trimmed = &line[indent..];
    let mark = trimmed
        .chars()
        .next()
        .filter(|mark| *mark == '`' || *mark == '~')?;
    let length = trimmed.chars().take_while(|letter| *letter == mark).count();
    (length >= FENCE_LENGTH && !(mark == '`' && trimmed[length..].contains('`')))
        .then_some((mark, length))
}

fn code_spans(body: &str, start: usize, end: usize) -> Vec<(usize, usize)> {
    let bytes = body.as_bytes();
    let mut spans = Vec::new();
    let mut at = start;
    while at < end {
        if bytes[at] != b'`' {
            at += 1;
            continue;
        }
        let run = run_length(bytes, at, end);
        let paragraph_end = body[at..end].find("\n\n").map_or(end, |found| at + found);
        let mut search = at + run;
        let mut closed = None;
        while search < paragraph_end {
            if bytes[search] == b'`' {
                let other = run_length(bytes, search, paragraph_end);
                if other == run {
                    closed = Some(search + other);
                    break;
                }
                search += other;
            } else {
                search += 1;
            }
        }
        match closed {
            Some(close) => {
                spans.push((at, close));
                at = close;
            }
            None => at += run,
        }
    }
    spans
}

fn run_length(bytes: &[u8], at: usize, end: usize) -> usize {
    bytes[at..end]
        .iter()
        .take_while(|byte| **byte == b'`')
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(board: Option<&str>, id: &str, label: Option<&str>) -> Link {
        Link {
            board: board.map(str::to_string),
            id: id.to_string(),
            label: label.map(str::to_string),
        }
    }

    #[test]
    fn reads_links_with_and_without_a_board_and_a_label() {
        let body = "See [[n2abc]], [[kitchen/recipes#n3abc|the soup]] and [[n4abc|that]].";
        assert_eq!(
            links_in(body),
            [
                link(None, "n2abc", None),
                link(Some("kitchen/recipes"), "n3abc", Some("the soup")),
                link(None, "n4abc", Some("that")),
            ]
        );
    }

    #[test]
    fn a_link_is_written_back_as_it_was_read() {
        let body = "[[ n2abc | the beds ]] [[kitchen/recipes#n3abc]] [[Plant list|]]";
        let written: Vec<String> = links_in(body).iter().map(Link::written).collect();
        assert_eq!(
            written,
            [
                "[[n2abc|the beds]]",
                "[[kitchen/recipes#n3abc]]",
                "[[Plant list]]"
            ]
        );
        let targets: Vec<String> = links_in(body).iter().map(Link::target).collect();
        assert_eq!(targets, ["n2abc", "kitchen/recipes#n3abc", "Plant list"]);
    }

    #[test]
    fn odd_brackets_and_targets_that_name_no_note() {
        let found = links_in("[[[n1abc]]] [[ ]] [[a\nb]] [[Kitchen#n2abc]] [[kitchen#]] [[y2");
        let targets: Vec<String> = found.iter().map(Link::target).collect();
        assert_eq!(targets, ["n1abc", "Kitchen#n2abc", "kitchen#"]);
        assert!(found[0].is_well_formed());
        assert!(!found[1].is_well_formed() && !found[2].is_well_formed());
    }

    #[test]
    fn links_in_code_are_not_links() {
        let body = "`[[n2abc]]` and\n```\n[[n3abc]]\n```\nthen [[n4abc]]";
        assert_eq!(links_in(body), [link(None, "n4abc", None)]);
    }

    #[test]
    fn a_link_reaches_a_note_on_its_own_board_or_the_board_it_names() {
        let [plain, named] = [
            link(None, "n2abc", None),
            link(Some("garden"), "n2abc", None),
        ];
        assert!(plain.reaches("garden", "garden", "n2abc"));
        assert!(!plain.reaches("kitchen", "garden", "n2abc"));
        assert!(named.reaches("kitchen", "garden", "n2abc"));
        assert!(!link(Some("Not A Board"), "n2abc", None).reaches("x", "Not A Board", "n2abc"));
    }
}
