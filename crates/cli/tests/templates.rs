mod common;

use std::collections::BTreeMap;
use std::fs;

use common::{Scratch, text_of};
use serde_json::{Value, json};

const PINNED: [(&str, &str); 2] = [
    ("dev-project", include_str!("pinned/dev-project.json")),
    ("kanban", include_str!("pinned/kanban.json")),
];
const HEAD_FILE: &str = "HEAD";
const LOCKS: &str = ".locks/";
const MOMENT_KEY: &str = "\"at\":";

fn pinned_form(scratch: &Scratch, board: &str) -> BTreeMap<String, String> {
    let files: Vec<(String, String)> = scratch
        .tree()
        .into_iter()
        .filter_map(|(path, text)| {
            let inside = path.strip_prefix(&format!("{board}/"))?.to_owned();
            (!inside.starts_with(LOCKS)).then_some((inside, text))
        })
        .collect();
    let config: Value = serde_json::from_str(
        &files
            .iter()
            .find(|(path, _)| path == "board.config.json")
            .expect("a config")
            .1,
    )
    .expect("JSON");
    let mut names: Vec<(String, String)> = config["sections"]
        .as_array()
        .expect("sections")
        .iter()
        .enumerate()
        .map(|(at, section)| (text_of(section, "id"), format!("<S{}>", at + 1)))
        .collect();
    for (path, text) in &files {
        if let Some(id) = path
            .strip_prefix("rules-")
            .and_then(|rest| rest.strip_suffix(".md"))
        {
            names.push((id.to_owned(), "<rules>".to_owned()));
        }
        if path.ends_with(HEAD_FILE) {
            names.push((text.trim().to_owned(), "<version>".to_owned()));
        }
    }
    let rename = |text: &str| {
        let mut text = text.to_owned();
        for (id, name) in &names {
            text = text.replace(id, name);
        }
        without_moments(&text)
    };
    files
        .iter()
        .map(|(path, text)| (rename(path), rename(text)))
        .collect()
}

fn without_moments(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(MOMENT_KEY) {
        let after = &rest[at + MOMENT_KEY.len()..];
        let number = after
            .find(|character: char| !character.is_ascii_digit() && character != '.')
            .unwrap_or(after.len());
        out.push_str(&rest[..at]);
        out.push_str(MOMENT_KEY);
        out.push_str("<time>");
        rest = &after[number..];
    }
    out.push_str(rest);
    out
}

#[test]
fn a_board_from_each_built_in_template_equals_its_pinned_tree() {
    for (template, pinned) in PINNED {
        let scratch = Scratch::new(&format!("template-{template}"));
        let name = format!("Fresh {template}");
        scratch
            .wb(&[
                "board",
                "init",
                "--template",
                template,
                "--name",
                &name,
                "--no-link",
            ])
            .ok();
        let pinned: BTreeMap<String, String> = serde_json::from_str(pinned).expect("JSON");
        assert_eq!(
            pinned_form(&scratch, &format!("fresh-{template}")),
            pinned,
            "{template}"
        );
    }
}

#[test]
fn a_template_is_applied_once_and_a_board_keeps_its_own_rules() {
    let scratch = Scratch::new("template-again");
    scratch.wb(&["board", "add", "Pond"]).ok();
    let first = scratch
        .wb(&[
            "--board",
            "pond",
            "board",
            "init",
            "--template",
            "kanban",
            "--json",
        ])
        .ok()
        .json();
    assert_eq!(
        first["added"]["sections"],
        json!(["To do", "Doing", "Done"])
    );
    assert_eq!(first["rules"]["written"], json!(true));
    let again = scratch
        .wb(&[
            "--board",
            "pond",
            "board",
            "init",
            "--template",
            "kanban",
            "--force",
        ])
        .ok();
    assert_eq!(
        again.stdout,
        "Pond (pond) has everything the template kanban gives it already, its own rules included, which are never replaced; nothing changed\n"
    );
    let taken = scratch.wb(&["board", "init", "--template", "kanban", "--name", "pond"]);
    assert_eq!(
        (taken.code, taken.stderr.as_str()),
        (
            1,
            "There is a board called Pond already (pond); apply the template to it with `wb board init --template kanban --board pond`.\n"
        )
    );
}

#[test]
fn a_workspace_template_wins_over_the_built_in_one_and_a_broken_one_says_why() {
    let scratch = Scratch::new("template-own");
    let own = scratch.workspace().join(".templates");
    fs::create_dir_all(&own).expect("a folder");
    fs::write(
        own.join("kanban.json"),
        r#"{ "description": "Our own columns.", "sections": [{ "name": "Later" }] }"#,
    )
    .expect("a template");
    fs::write(own.join("broken.json"), r#"{ "sectons": [] }"#).expect("a template");
    let listed = scratch.wb(&["template", "list", "--json"]).ok().json();
    let names: Vec<String> = listed
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| text_of(row, "name"))
        .collect();
    assert_eq!(names, ["broken", "dev-project", "kanban"]);
    assert_eq!(listed[2]["overrides"], json!(true));
    assert!(text_of(&listed[0], "problem").contains("unknown field `sectons`"));
    let refused = scratch.wb(&["board", "init", "--template", "broken", "--name", "Pond"]);
    assert_eq!(refused.code, 1);
    assert!(
        refused.stderr.starts_with("The template broken (")
            && refused
                .stderr
                .contains("cannot be used: it is not a valid template: unknown field `sectons`"),
        "{}",
        refused.stderr
    );
}
