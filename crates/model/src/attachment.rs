use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use core::fmt::Write;

use crate::id::NoteId;

pub const ATTACHMENTS_HEADING: &str = "## Attachments";
pub const ATTACHMENTS_FOLDER: &str = "files";
const UNENCODED: &[u8] = b"-._~";
const LABEL_BRACKETS: [char; 2] = ['[', ']'];
const LINK_OPENING: &str = "](";
const LINK_CLOSING: char = ')';
const ANGLE_OPENING: char = '<';
const ANGLE_CLOSING: char = '>';
const HERE: &str = "./";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotAnAttachment {
    NotAPath,
    NotPlain,
    OutsideTheFiles,
}

pub fn attachment_parts(relative: &str) -> Result<Vec<&str>, NotAnAttachment> {
    let text = relative.trim();
    let text = text.strip_prefix("./").unwrap_or(text);
    if text.is_empty() || text.contains(['\\', '\0']) || text.starts_with('/') || text.contains(':')
    {
        return Err(NotAnAttachment::NotAPath);
    }
    let parts: Vec<&str> = text.trim_end_matches('/').split('/').collect();
    if parts
        .iter()
        .any(|part| part.is_empty() || *part == "." || *part == "..")
    {
        return Err(NotAnAttachment::NotPlain);
    }
    if parts.len() < 3 || parts[0] != ATTACHMENTS_FOLDER {
        return Err(NotAnAttachment::OutsideTheFiles);
    }
    Ok(parts)
}

#[must_use]
pub fn attachment_link(note: &NoteId, name: &str) -> String {
    let mut link = format!("{ATTACHMENTS_FOLDER}/{note}/");
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || UNENCODED.contains(&byte) {
            link.push(char::from(byte));
        } else {
            let _ = write!(link, "%{byte:02X}");
        }
    }
    link
}

#[must_use]
pub fn attachment_entry(name: &str, link: &str, picture: Option<&str>) -> String {
    let label = name.replace(LABEL_BRACKETS, "");
    match picture {
        Some(picture) => format!("- [{label}]({link})\n  ![{label}]({picture})"),
        None => format!("- [{label}]({link})"),
    }
}

#[must_use]
pub fn with_attachments_listed(body: &str, entries: &[String]) -> String {
    let new_lines: Vec<String> = entries
        .iter()
        .filter(|entry| !body.contains(entry.as_str()))
        .flat_map(|entry| entry.lines().map(ToString::to_string))
        .collect();
    if new_lines.is_empty() {
        return body.to_string();
    }
    let mut lines: Vec<String> = body.trim_end().lines().map(ToString::to_string).collect();
    let heading = lines
        .iter()
        .position(|line| line.trim_end() == ATTACHMENTS_HEADING);
    if let Some(heading) = heading {
        list_under(&mut lines, heading, new_lines);
    } else {
        if lines.iter().any(|line| !line.trim().is_empty()) {
            lines.push(String::new());
        }
        lines.push(ATTACHMENTS_HEADING.to_string());
        lines.push(String::new());
        lines.extend(new_lines);
    }
    lines.join("\n")
}

fn list_under(lines: &mut Vec<String>, heading: usize, new_lines: Vec<String>) {
    let next_heading = lines[heading + 1..]
        .iter()
        .position(|line| line.starts_with('#'))
        .map_or(lines.len(), |at| heading + 1 + at);
    let mut at = next_heading;
    while at > heading + 1 && lines[at - 1].trim().is_empty() {
        at -= 1;
    }
    let mut inserted = Vec::new();
    if at == heading + 1 {
        inserted.push(String::new());
    }
    inserted.extend(new_lines);
    if at < lines.len() && at == next_heading {
        inserted.push(String::new());
    }
    lines.splice(at..at, inserted);
}

fn decoded(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'%' {
            out.push(u8::from_str_radix(text.get(at + 1..at + 3)?, 16).ok()?);
            at += 3;
        } else {
            out.push(bytes[at]);
            at += 1;
        }
    }
    String::from_utf8(out).ok()
}

#[must_use]
pub fn attachment_links(body: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    let mut rest = body;
    while let Some(at) = rest.find(LINK_OPENING) {
        rest = &rest[at + LINK_OPENING.len()..];
        let (target, closing) = match rest.strip_prefix(ANGLE_OPENING) {
            Some(inner) => (inner, ANGLE_CLOSING),
            None => (rest, LINK_CLOSING),
        };
        let end = target
            .find(|c: char| c == closing || (closing == LINK_CLOSING && c.is_whitespace()))
            .unwrap_or(target.len());
        let written = target[..end].trim_start_matches(HERE);
        let in_the_files = written
            .strip_prefix(ATTACHMENTS_FOLDER)
            .is_some_and(|after| after.starts_with('/'));
        if in_the_files
            && let Some(path) = decoded(written)
            && !found.contains(&path)
        {
            found.push(path);
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use alloc::vec;

    use super::*;

    fn note() -> NoteId {
        NoteId::parse("n1").expect("an id")
    }

    fn entries(texts: &[&str]) -> Vec<String> {
        texts.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn the_attachments_a_body_links_to_are_found_decoded_and_once_each() {
        let body = "See [report](files/n1/my%20report.pdf), ![plan](./files/n1/plan.png \"Plan\"),\n[again](<files/n1/my report.pdf>) and [site](garden/files/x) or [notes](files-old/a/b).\n[folder](files/n1/proto/)";
        assert_eq!(
            attachment_links(body),
            [
                "files/n1/my report.pdf",
                "files/n1/plan.png",
                "files/n1/proto/"
            ]
        );
        assert_eq!(
            attachment_links("[bad](files/n1/%zz)"),
            Vec::<String>::new()
        );
    }

    #[test]
    fn a_link_encodes_every_byte_that_could_end_it() {
        assert_eq!(
            attachment_link(&note(), "my report (v2) [draft].txt"),
            "files/n1/my%20report%20%28v2%29%20%5Bdraft%5D.txt"
        );
        assert_eq!(
            attachment_link(&note(), "über.pdf"),
            "files/n1/%C3%BCber.pdf"
        );
        assert_eq!(attachment_link(&note(), "a-b_c.d~e"), "files/n1/a-b_c.d~e");
    }

    #[test]
    fn an_entry_drops_brackets_from_its_label_and_can_show_a_picture() {
        assert_eq!(
            attachment_entry("a [b].png", "files/n1/a%20%5Bb%5D.png", None),
            "- [a b.png](files/n1/a%20%5Bb%5D.png)"
        );
        assert_eq!(
            attachment_entry("shot.png", "files/n1/shot.png", Some("assets/0a.png")),
            "- [shot.png](files/n1/shot.png)\n  ![shot.png](assets/0a.png)"
        );
    }

    #[test]
    fn entries_go_under_one_heading_made_at_the_end_once() {
        let first = with_attachments_listed("# Plan\n\nText.\n", &entries(&["- [a](files/n1/a)"]));
        assert_eq!(
            first,
            "# Plan\n\nText.\n\n## Attachments\n\n- [a](files/n1/a)"
        );
        let second = with_attachments_listed(
            &first,
            &entries(&["- [b](files/n1/b)", "- [a](files/n1/a)"]),
        );
        assert_eq!(
            second,
            "# Plan\n\nText.\n\n## Attachments\n\n- [a](files/n1/a)\n- [b](files/n1/b)"
        );
        assert_eq!(
            with_attachments_listed("", &entries(&["- [b](files/n1/b)"])),
            "## Attachments\n\n- [b](files/n1/b)"
        );
        assert_eq!(
            with_attachments_listed("## Attachments", &entries(&["- [b](files/n1/b)"])),
            "## Attachments\n\n- [b](files/n1/b)"
        );
    }

    #[test]
    fn entries_go_before_the_heading_that_follows_the_list() {
        let body = "Intro\n\n## Attachments\n\n- [a](files/n1/a)\n\n## Later\n\nMore";
        assert_eq!(
            with_attachments_listed(body, &entries(&["- [b](files/n1/b)"])),
            "Intro\n\n## Attachments\n\n- [a](files/n1/a)\n- [b](files/n1/b)\n\n## Later\n\nMore"
        );
    }

    #[test]
    fn a_body_that_lists_every_entry_already_is_left_as_it_is() {
        let body = "Text.\n\n## Attachments\n\n- [a](files/n1/a)\n";
        assert_eq!(
            with_attachments_listed(body, &entries(&["- [a](files/n1/a)"])),
            body
        );
    }

    #[test]
    fn only_a_plain_path_inside_a_notes_files_is_an_attachment() {
        assert_eq!(
            attachment_parts("./files/n1abc/report.html"),
            Ok(vec!["files", "n1abc", "report.html"])
        );
        for (written, refusal) in [
            ("", NotAnAttachment::NotAPath),
            ("/etc/passwd", NotAnAttachment::NotAPath),
            ("files\\n1abc\\x", NotAnAttachment::NotAPath),
            ("C:/files/x", NotAnAttachment::NotAPath),
            ("files/n1abc/../../board.json", NotAnAttachment::NotPlain),
            ("files//x", NotAnAttachment::NotPlain),
            ("files/n1abc", NotAnAttachment::OutsideTheFiles),
            ("assets/n1abc/x.png", NotAnAttachment::OutsideTheFiles),
        ] {
            assert_eq!(attachment_parts(written), Err(refusal), "{written}");
        }
    }
}
