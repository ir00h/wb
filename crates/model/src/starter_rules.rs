use alloc::borrow::ToOwned;
use alloc::format;
use alloc::string::String;
use alloc::vec;
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};

use crate::config::BoardConfig;
use crate::id::SectionId;
use crate::sections::{SectionNode, SectionTree};
use crate::text;

pub const STARTER_RULES_TITLE: &str = "Rules for this board";
const BRANCH_TAG: &str = "branch";
const SECTION_INDENT: &str = "  ";
const SENTENCE_ENDS: [char; 4] = ['.', '?', '!', ':'];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct StarterRules {
    pub title: String,
    pub body: String,
}

#[must_use]
pub fn starter_rules(config: &BoardConfig) -> StarterRules {
    let tree = SectionTree::from_config(config);
    let known = |id: Option<&String>| {
        id.and_then(|id| SectionId::parse(id).ok())
            .filter(|id| tree.contains(id))
    };
    let roles = Roles {
        default: known(config.default_section.as_ref()),
        archive: known(config.archive_section.as_ref()),
    };
    let mut out = vec![
        "How to work on this board. Agents read these rules before they change anything here (`wb context` shows them first), and they come before the generic whiteboard skill wherever the two differ. Edit them to say how this board is used.".to_owned(),
        String::new(),
        "## Sections".to_owned(),
        String::new(),
    ];
    let nodes = tree.nodes();
    if nodes.is_empty() {
        out.push("The board has no sections yet.".to_owned());
    } else {
        out.push("In the order they are laid out:".to_owned());
        out.push(String::new());
        section_lines(&nodes, 0, &roles, &mut out);
    }
    out.extend([String::new(), "## Tags".to_owned(), String::new()]);
    let coloured: Vec<String> = config
        .tags
        .iter()
        .flatten()
        .map(|tag| format!("`{}`", tag.name))
        .collect();
    if coloured.is_empty() {
        out.push("- No tag has a colour on this board yet.".to_owned());
    } else {
        out.push(format!(
            "- The board's tags: {}. Give each note the one that says what kind of note it is.",
            coloured.join(", ")
        ));
    }
    let automatic: Vec<String> = config
        .auto_tags
        .iter()
        .flatten()
        .map(|tag| {
            if tag == BRANCH_TAG {
                "`branch/<name>` (the git branch the note was written on)".to_owned()
            } else {
                format!("`{tag}`")
            }
        })
        .collect();
    if !automatic.is_empty() {
        out.push(format!(
            "- Added to every note `wb note add` writes: {}. Never add or remove these by hand.",
            automatic.join(", ")
        ));
    }
    let landing = match roles.default.as_ref().and_then(|id| tree.path_of(id)) {
        Some(path) => format!("Put new notes in {path}"),
        None => "Put new notes in the section the owner names".to_owned(),
    };
    out.extend([
        String::new(),
        "## How agents should work here".to_owned(),
        String::new(),
        "- Read these rules and `wb context` before writing anything on this board.".to_owned(),
        format!("- {landing}. Move a note to another section only when the owner asks, or when a rule here says so, and say so in the reply."),
        "- Update the note on a subject instead of adding a second one; link related notes with `[[id]]`.".to_owned(),
        "- Questions for the owner are notes of their own, tagged `question`.".to_owned(),
        "- Never delete a note. Archive only when asked.".to_owned(),
        "- When the owner states a convention for this board, add it to these rules.".to_owned(),
    ]);
    StarterRules {
        title: STARTER_RULES_TITLE.to_owned(),
        body: out.join("\n"),
    }
}

#[must_use]
pub fn rules_heading(text: &str) -> (Option<String>, String) {
    let text = text.trim_start_matches(['\n', '\r']);
    let (first, rest) = text.split_once('\n').unwrap_or((text, ""));
    match first
        .strip_prefix("# ")
        .map(text::trim)
        .filter(|title| !title.is_empty())
    {
        Some(title) => (Some(title.to_owned()), rest.trim_matches('\n').to_owned()),
        None => (None, text.trim_end().to_owned()),
    }
}

struct Roles {
    default: Option<SectionId>,
    archive: Option<SectionId>,
}

fn section_lines(nodes: &[SectionNode], depth: usize, roles: &Roles, out: &mut Vec<String>) {
    for node in nodes {
        let purpose = if node.note.trim().is_empty() {
            "(what is this section for?)".to_owned()
        } else {
            sentence(&node.note)
        };
        let mut line = format!(
            "{}- **{}**: {purpose}",
            SECTION_INDENT.repeat(depth),
            node.name
        );
        if roles.default.as_ref() == Some(&node.id) {
            line.push_str(" The default section: a new note that names no section goes here.");
        }
        if roles.archive.as_ref() == Some(&node.id) {
            line.push_str(" The archive section: `wb archive` moves finished notes here.");
        }
        out.push(line);
        section_lines(&node.children, depth + 1, roles, out);
    }
}

fn sentence(text: &str) -> String {
    let text = text.trim();
    let mut letters = text.chars();
    let mut out: String = letters
        .next()
        .map(|first| first.to_uppercase().chain(letters).collect())
        .unwrap_or_default();
    if !out.ends_with(SENTENCE_ENDS) {
        out.push('.');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> BoardConfig {
        BoardConfig::parse(
            r#"{
                "version": 1,
                "sections": [
                    {"id": "s1", "name": "Inbox", "note": "new notes land here"},
                    {"id": "s2", "name": "In review", "parent": "s1"},
                    {"id": "s3", "name": "Archive", "note": "Out of the way."}
                ],
                "defaultSection": "s1",
                "archiveSection": "s3",
                "tags": [{"name": "plan", "hue": 210}, {"name": "session"}],
                "autoTags": ["branch", "agent"]
            }"#,
        )
        .expect("a config")
    }

    #[test]
    fn the_starter_says_what_the_config_says() {
        let rules = starter_rules(&config());
        assert_eq!(rules.title, STARTER_RULES_TITLE);
        for line in [
            "- **Inbox**: New notes land here. The default section: a new note that names no section goes here.",
            "  - **In review**: (what is this section for?)",
            "- **Archive**: Out of the way. The archive section: `wb archive` moves finished notes here.",
            "- The board's tags: `plan`, `session`. Give each note the one that says what kind of note it is.",
            "- Added to every note `wb note add` writes: `branch/<name>` (the git branch the note was written on), `agent`. Never add or remove these by hand.",
            "- Put new notes in Inbox. Move a note to another section only when the owner asks, or when a rule here says so, and say so in the reply.",
        ] {
            assert!(
                rules.body.lines().any(|written| written == line),
                "missing {line:?} in\n{}",
                rules.body
            );
        }
        let inbox = rules.body.find("**Inbox**").expect("inbox");
        let review = rules.body.find("**In review**").expect("review");
        let archive = rules.body.find("**Archive**").expect("archive");
        assert!(inbox < review && review < archive);
    }

    #[test]
    fn a_heading_on_the_first_line_is_the_title_of_the_rules() {
        assert_eq!(
            rules_heading("# How we work\n\n- one\n"),
            (Some("How we work".to_owned()), "- one".to_owned())
        );
        assert_eq!(
            rules_heading("- one\n- two\n"),
            (None, "- one\n- two".to_owned())
        );
        assert_eq!(
            rules_heading("## Not a title\n"),
            (None, "## Not a title".to_owned())
        );
    }

    #[test]
    fn an_empty_board_gets_rules_that_say_so() {
        let rules = starter_rules(&BoardConfig::default());
        assert!(rules.body.contains("The board has no sections yet."));
        assert!(
            rules
                .body
                .contains("- No tag has a colour on this board yet.")
        );
        assert!(
            rules
                .body
                .contains("- Put new notes in the section the owner names.")
        );
        assert!(!rules.body.contains("Added to every note"));
    }
}
