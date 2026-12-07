mod common;

use std::fs;
use std::process::Command;

use common::Garden;
use serde_json::Value;

const CONFIG: &str = "garden/board.config.json";
const BRANCH: &str = "Feature/Retry_Queue";

fn look_alike(tag: &str, known: &str) -> String {
    format!(
        "The tag \"{tag}\" is close to the existing tag \"{known}\"; use \"{known}\", or pass --new-tag if \"{tag}\" is meant to be a different tag.\n"
    )
}

fn tags_of(run: &common::Run) -> Vec<String> {
    run.json()["tags"]
        .as_array()
        .expect("tags")
        .iter()
        .map(|tag| tag.as_str().expect("a tag").to_owned())
        .collect()
}

#[test]
fn note_add_refuses_a_tag_that_looks_like_a_known_one_unless_it_is_new() {
    let garden = Garden::new("look-alike-add");
    garden.add_note(&["--title", "Plant list", "--tag", "plan"]);
    let before = garden.scratch.tree();
    let run = garden.wb(&[
        "note", "add", "--title", "Plans", "--tag", "Plans", "--body", "x",
    ]);
    assert_eq!(
        (run.code, run.stdout.as_str(), run.stderr.as_str()),
        (1, "", look_alike("plans", "plan").as_str())
    );
    assert_eq!(garden.scratch.tree(), before);
    let run = garden.wb(&[
        "note", "add", "--title", "Two", "--tag", "crops", "--tag", "crop", "--body", "x",
    ]);
    assert_eq!(run.stderr, look_alike("crop", "crops"));
    let run = garden
        .wb(&[
            "note",
            "add",
            "--title",
            "Plans",
            "--tag",
            "plans",
            "--new-tag",
            "--json",
        ])
        .ok();
    assert_eq!(tags_of(&run), ["plans"]);
}

#[test]
fn a_tag_the_board_colours_counts_as_known() {
    let garden = Garden::new("look-alike-colour");
    let run = garden.wb(&["note", "add", "--title", "Ideas", "--tag", "ideas"]);
    assert_eq!(run.stderr, look_alike("ideas", "idea"));
}

#[test]
fn note_set_refuses_a_look_alike_before_it_looks_for_the_note() {
    let garden = Garden::new("look-alike-set");
    let id = garden.add_note(&["--title", "Seeds", "--tag", "seeds"]);
    let run = garden.wb(&["note", "set", "nmissing", "--add-tag", "seed"]);
    assert_eq!(
        (run.code, run.stderr.as_str()),
        (1, look_alike("seed", "seeds").as_str())
    );
    let run = garden
        .wb(&[
            "note",
            "set",
            &id,
            "--add-tag",
            "seed",
            "--new-tag",
            "--json",
        ])
        .ok();
    assert_eq!(tags_of(&run), ["seeds", "seed"]);
}

fn with_automatic_tags(garden: &Garden) {
    let path = garden.scratch.path().join("ws").join(CONFIG);
    let mut config: Value =
        serde_json::from_str(&fs::read_to_string(&path).expect("config")).expect("JSON");
    config["autoTags"] = serde_json::json!(["review", "branch", "Open question"]);
    fs::write(path, serde_json::to_string_pretty(&config).expect("JSON")).expect("config");
}

#[test]
fn note_add_adds_the_automatic_tags_after_the_check_and_the_branch_only_in_a_repository() {
    let garden = Garden::new("automatic-tags");
    with_automatic_tags(&garden);
    let run = garden
        .wb(&[
            "note", "add", "--title", "Outside", "--tag", "plan", "--json",
        ])
        .ok();
    assert_eq!(tags_of(&run), ["plan", "review", "open-question"]);
    let made = Command::new("git")
        .args(["init", "-q", "-b", BRANCH])
        .arg(garden.scratch.path())
        .status()
        .expect("git runs");
    assert!(made.success());
    let run = garden
        .wb(&[
            "note", "add", "--title", "Inside", "--tag", "review", "--json",
        ])
        .ok();
    assert_eq!(
        tags_of(&run),
        ["review", "branch/feature/retry_queue", "open-question"]
    );
    let run = garden.wb(&["note", "add", "--title", "Reviews", "--tag", "reviews"]);
    assert_eq!(run.stderr, look_alike("reviews", "review"));
}
