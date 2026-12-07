use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec;
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};

const OURS: &str = "<<<<<<< ";
const SEPARATOR: &str = "=======";
const THEIRS: &str = ">>>>>>> ";
const MAX_LINE_PAIRS: usize = 4_000_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct MergeDraft {
    pub a: String,
    pub b: String,
    pub base: Option<String>,
    pub ours: String,
    pub theirs: String,
    pub text: String,
    pub conflicts: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Merged {
    pub text: String,
    pub conflicts: u32,
}

#[must_use]
pub fn merge_lines(
    base: &str,
    ours: &str,
    theirs: &str,
    ours_name: &str,
    theirs_name: &str,
) -> Merged {
    let (base_lines, our_lines, their_lines) = (lines(base), lines(ours), lines(theirs));
    let to_ours = matching(&base_lines, &our_lines);
    let to_theirs = matching(&base_lines, &their_lines);
    let mut out: Vec<String> = Vec::new();
    let mut conflicts = 0;
    let (mut at_base, mut at_ours, mut at_theirs) = (0, 0, 0);
    loop {
        let stable =
            (at_base..base_lines.len()).find_map(|line| match (to_ours[line], to_theirs[line]) {
                (Some(mine), Some(other)) if mine >= at_ours && other >= at_theirs => {
                    Some((line, mine, other))
                }
                _ => None,
            });
        let (end_base, end_ours, end_theirs) =
            stable.unwrap_or((base_lines.len(), our_lines.len(), their_lines.len()));
        let base_part = &base_lines[at_base..end_base];
        let our_part = &our_lines[at_ours..end_ours];
        let their_part = &their_lines[at_theirs..end_theirs];
        if our_part == base_part || our_part == their_part {
            out.extend(their_part.iter().map(ToString::to_string));
        } else if their_part == base_part {
            out.extend(our_part.iter().map(ToString::to_string));
        } else {
            conflicts += 1;
            out.push(format!("{OURS}{ours_name}"));
            out.extend(our_part.iter().map(ToString::to_string));
            out.push(SEPARATOR.to_string());
            out.extend(their_part.iter().map(ToString::to_string));
            out.push(format!("{THEIRS}{theirs_name}"));
        }
        let Some((line, mine, other)) = stable else {
            break;
        };
        out.push(base_lines[line].to_string());
        (at_base, at_ours, at_theirs) = (line + 1, mine + 1, other + 1);
    }
    let mut text = out.join("\n");
    if [ours, theirs].iter().any(|side| side.ends_with('\n')) && !text.is_empty() {
        text.push('\n');
    }
    Merged { text, conflicts }
}

#[must_use]
pub fn has_conflicts(text: &str) -> bool {
    text.lines().any(|line| line.starts_with(OURS))
        && text.lines().any(|line| line.starts_with(THEIRS))
}

fn lines(text: &str) -> Vec<&str> {
    if text.is_empty() {
        return Vec::new();
    }
    text.strip_suffix('\n')
        .unwrap_or(text)
        .split('\n')
        .collect()
}

fn matching(from: &[&str], to: &[&str]) -> Vec<Option<usize>> {
    let mut matched = vec![None; from.len()];
    if from.len().saturating_mul(to.len()) > MAX_LINE_PAIRS {
        return matched;
    }
    let width = to.len() + 1;
    let mut longest = vec![0_u32; (from.len() + 1) * width];
    for x in (0..from.len()).rev() {
        for y in (0..to.len()).rev() {
            longest[x * width + y] = if from[x] == to[y] {
                longest[(x + 1) * width + y + 1] + 1
            } else {
                longest[(x + 1) * width + y].max(longest[x * width + y + 1])
            };
        }
    }
    let (mut x, mut y) = (0, 0);
    while x < from.len() && y < to.len() {
        if from[x] == to[y] {
            matched[x] = Some(y);
            (x, y) = (x + 1, y + 1);
        } else if longest[(x + 1) * width + y] >= longest[x * width + y + 1] {
            x += 1;
        } else {
            y += 1;
        }
    }
    matched
}

#[cfg(test)]
mod tests {
    use super::*;

    fn merge(base: &str, ours: &str, theirs: &str) -> Merged {
        merge_lines(base, ours, theirs, "v2", "v3")
    }

    fn clean(text: &str) -> Merged {
        Merged {
            text: text.to_string(),
            conflicts: 0,
        }
    }

    #[test]
    fn changes_on_one_side_each_are_both_taken() {
        let base = "# Plan\n\none\ntwo\nthree\n";
        let ours = "# Plan\n\nONE\ntwo\nthree\n";
        let theirs = "# Plan\n\none\ntwo\nthree\nfour\n";
        assert_eq!(
            merge(base, ours, theirs),
            clean("# Plan\n\nONE\ntwo\nthree\nfour\n")
        );
    }

    #[test]
    fn the_same_change_on_both_sides_is_taken_once() {
        assert_eq!(merge("a\nb\n", "a\nB\n", "a\nB\n"), clean("a\nB\n"));
        assert_eq!(merge("a\nb\nc\n", "a\nc\n", "a\nb\nc\n"), clean("a\nc\n"));
    }

    #[test]
    fn different_changes_to_one_part_are_a_conflict() {
        let merged = merge("a\nb\nc\n", "a\nmine\nc\n", "a\ntheirs\nc\n");
        assert_eq!(merged.conflicts, 1);
        assert_eq!(
            merged.text,
            "a\n<<<<<<< v2\nmine\n=======\ntheirs\n>>>>>>> v3\nc\n"
        );
        assert!(has_conflicts(&merged.text));
        assert!(!has_conflicts("a\n=======\nc\n"));
    }

    #[test]
    fn without_a_common_version_what_differs_conflicts() {
        assert_eq!(merge("", "same\n", "same\n").text, "same\n");
        assert_eq!(merge("", "one\n", "two\n").conflicts, 1);
        assert_eq!(merge("", "", "added\n").text, "added\n");
    }

    #[test]
    fn two_separate_conflicts_are_counted_apart() {
        let merged = merge("a\nb\nc\nd\ne\n", "a\nB1\nc\nD1\ne\n", "a\nB2\nc\nD2\ne\n");
        assert_eq!(merged.conflicts, 2);
        assert!(
            merged
                .text
                .starts_with("a\n<<<<<<< v2\nB1\n=======\nB2\n>>>>>>> v3\nc\n<<<<<<< v2\nD1\n")
        );
    }

    #[test]
    fn a_draft_reads_as_the_window_names_it() {
        let draft = MergeDraft {
            a: "v2".to_string(),
            b: "v3".to_string(),
            base: None,
            ours: "o".to_string(),
            theirs: "t".to_string(),
            text: "x".to_string(),
            conflicts: 0,
        };
        assert_eq!(
            serde_json::to_value(&draft).expect("json"),
            serde_json::json!({"a":"v2","b":"v3","base":null,"ours":"o","theirs":"t","text":"x","conflicts":0})
        );
    }
}
