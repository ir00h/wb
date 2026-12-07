mod common;

use std::fs;

use common::{Scratch, text_of};
use serde_json::json;

#[test]
fn the_rules_are_shown_set_edited_and_started_from_the_board() {
    let scratch = Scratch::new("rules");
    scratch.wb(&["board", "add", "Kitchen"]).ok();
    let kitchen = |args: &[&str]| {
        let mut all = vec!["--board", "kitchen"];
        all.extend_from_slice(args);
        scratch.wb(&all)
    };
    let none = kitchen(&["rules"]).ok();
    assert_eq!(
        (none.stdout.as_str(), none.stderr.as_str()),
        (
            "",
            "Board kitchen has no rules yet; `wb rules init` writes a first version from its sections and tags.\n"
        )
    );
    kitchen(&["section", "add", "Shelf", "--note", "jars and tins"]).ok();
    let started = kitchen(&["rules", "init", "--json"]).ok().json();
    assert_eq!(started["created"], json!(true));
    assert!(
        kitchen(&["rules"])
            .ok()
            .stdout
            .contains("- **Shelf**: Jars and tins.\n")
    );
    let again = kitchen(&["rules", "init"]);
    assert_eq!(again.code, 1);
    kitchen(&[
        "rules",
        "set",
        "--body",
        "# How we cook\n\n- Wash the pans.\n",
    ])
    .ok();
    kitchen(&[
        "rules",
        "edit",
        "--append",
        "--body",
        "  Close the fridge.  ",
    ])
    .ok();
    assert_eq!(
        kitchen(&["rules"]).ok().stdout,
        "# How we cook\n\n- Wash the pans.\n\nClose the fridge.\n"
    );
    let broken = kitchen(&["rules", "set", "--body", "See [[nzzzzzz]]."]);
    assert_eq!(
        (broken.code, broken.stderr.as_str()),
        (
            1,
            "This link reaches no note: [[nzzzzzz]]; link to an existing id, write [[board#id]] for a note on another board, or pass --allow-broken-links.\n"
        )
    );
    let rules_id = text_of(&started, "id");
    let listed = kitchen(&["note", "list", "--json"]).ok().json();
    assert_eq!(listed, json!([]));
    let file = scratch
        .workspace()
        .join(format!("kitchen/rules-{rules_id}.md"));
    fs::copy(&file, scratch.workspace().join("kitchen/rules-nsecond.md")).expect("a copy");
    let text =
        fs::read_to_string(scratch.workspace().join("kitchen/rules-nsecond.md")).expect("the copy");
    fs::write(
        scratch.workspace().join("kitchen/rules-nsecond.md"),
        text.replace(&format!("id: {rules_id}"), "id: nsecond"),
    )
    .expect("the copy");
    let two = kitchen(&["rules", "edit", "--title", "Which one?"]);
    assert_eq!(two.code, 1);
    assert!(two.stderr.starts_with("Board kitchen has 2 rules notes ("));
}
