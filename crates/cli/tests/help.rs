mod common;

use common::{Scratch, run};

const COMMANDS: [&[&str]; 30] = [
    &[],
    &["board"],
    &["board", "list"],
    &["board", "show"],
    &["board", "add"],
    &["board", "tidy"],
    &["section"],
    &["section", "list"],
    &["section", "add"],
    &["section", "tidy"],
    &["note"],
    &["note", "list"],
    &["note", "show"],
    &["note", "add"],
    &["note", "edit"],
    &["note", "stack"],
    &["tag"],
    &["tag", "list"],
    &["tag", "add"],
    &["tag", "rm"],
    &["tag", "rename"],
    &["attach"],
    &["template"],
    &["template", "list"],
    &["template", "show"],
    &["board", "init"],
    &["rules"],
    &["rules", "set"],
    &["rules", "edit"],
    &["rules", "init"],
];
const EXAMPLES: &str = "Examples:";
const COLUMNS_ENV: &str = "COLUMNS";
const NARROW: &str = "40";
const WIDE: &str = "400";

fn help(scratch: &Scratch, command: &[&str], columns: &str) -> String {
    let mut wb = scratch.command();
    wb.env(COLUMNS_ENV, columns)
        .arg("--workspace")
        .arg(scratch.workspace())
        .args(command)
        .arg("--help");
    run(wb, None).ok().stdout
}

#[test]
fn the_help_is_the_same_at_any_terminal_width() {
    let scratch = Scratch::new("help-width");
    for command in COMMANDS {
        assert_eq!(
            help(&scratch, command, NARROW),
            help(&scratch, command, WIDE),
            "`wb {}` --help follows the terminal's width",
            command.join(" ")
        );
    }
}

#[test]
fn every_example_in_the_help_is_one_whole_command_on_one_line() {
    let scratch = Scratch::new("help-examples");
    for command in COMMANDS {
        let page = help(&scratch, command, NARROW);
        let Some((_, examples)) = page.split_once(EXAMPLES) else {
            continue;
        };
        for line in examples.lines().filter(|line| !line.is_empty()) {
            assert!(
                line.starts_with("  ") && line.contains("wb --workspace "),
                "`wb {}` --help has an example cut in two at:\n{line}",
                command.join(" ")
            );
        }
    }
}

#[test]
fn note_add_help_says_which_tags_are_refused() {
    let scratch = Scratch::new("help-note-add");
    let page = help(&scratch, &["note", "add"], NARROW);
    let words = page.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(
        words.contains(
            "Refused: a section the config lacks (unless --create), a tag that is not well formed (lowercase words joined by -, with / for a namespace, like plan or ticket/abc-12), a tag close to an existing one such as `plans` beside `plan` (unless --new-tag), a [[link]] to a note that does not exist (unless --allow-broken-links)."
        ),
        "{page}"
    );
}

#[test]
fn note_edit_help_says_a_title_change_ignores_text_on_stdin() {
    let scratch = Scratch::new("help-note-edit");
    let page = help(&scratch, &["note", "edit"], NARROW);
    let words = page.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(
        words.contains(
            "With --title, text on stdin is ignored unless --file - or --append is given"
        ),
        "{page}"
    );
}

#[test]
fn note_edit_help_says_append_always_asks_for_text() {
    let scratch = Scratch::new("help-note-edit-append");
    let page = help(&scratch, &["note", "edit"], NARROW);
    let words = page.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(
        words.contains("--append always asks for text: from --body, --file or stdin, with or without --title; without any, nothing is changed."),
        "{page}"
    );
}

#[test]
fn the_top_level_help_lists_templates_and_rules_after_tags() {
    let scratch = Scratch::new("help-order");
    let page = help(&scratch, &[], WIDE);
    let listed: Vec<&str> = page
        .split_once("Commands:")
        .and_then(|(_, rest)| rest.split_once("Options:"))
        .map(|(commands, _)| commands)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| {
            line.strip_prefix("  ")
                .filter(|rest| !rest.starts_with(' '))
        })
        .filter_map(|rest| rest.split_whitespace().next())
        .collect();
    assert_eq!(
        listed,
        [
            "board",
            "section",
            "note",
            "tag",
            "template",
            "rules",
            "context",
            "archive",
            "attach",
            "links",
            "backlinks",
            "search",
            "doctor",
            "help"
        ]
    );
}
