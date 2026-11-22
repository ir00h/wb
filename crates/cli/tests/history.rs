mod common;

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

use common::Garden;
use serde_json::{Value, json};

const PLANT: &str = "nPLANT0";

fn plant_list_edited_three_times(garden: &Garden) -> String {
    let id = garden.add_note(&[
        "--title",
        "Plant list",
        "--section",
        "Beds",
        "--tag",
        "plan",
        "--body",
        "Tomatoes, basil and beans.",
    ]);
    garden
        .wb(&["note", "edit", &id, "--title", "Plant list, spring"])
        .ok();
    garden
        .wb(&["note", "edit", &id, "--body", "Tomatoes and beans."])
        .ok();
    garden
        .wb(&["note", "edit", &id, "--append", "--body", "Add peas."])
        .ok();
    id
}

fn without_times(text: &str) -> String {
    text.lines()
        .map(|line| match line.get(9..25) {
            Some(when) if when.as_bytes().get(4) == Some(&b'-') => {
                format!("{}YYYY-MM-DD hh:mm{}", &line[..9], &line[25..])
            }
            _ => line.to_owned(),
        })
        .collect::<Vec<_>>()
        .join("\n")
        + "\n"
}

#[test]
fn note_history_lists_every_version_oldest_first_with_the_head_marked() {
    let garden = Garden::new("note-history");
    let id = plant_list_edited_three_times(&garden);
    let run = garden.wb(&["note", "history", &id]).ok();
    assert_eq!(
        without_times(&run.stdout),
        "VERSION  WHEN (UTC)        BY  FROM  TITLE
v1       YYYY-MM-DD hh:mm  wb  -     Plant list
v2       YYYY-MM-DD hh:mm  wb  v1    Plant list, spring
v3       YYYY-MM-DD hh:mm  wb  v2    Plant list, spring
v4 *     YYYY-MM-DD hh:mm  wb  v3    Plant list, spring

* the head: what the note says now
"
    );

    let json = garden.wb(&["--json", "note", "history", &id]).ok().json();
    assert_eq!(
        (&json["id"], &json["board"], &json["head"]),
        (&json!(id), &json!("garden"), &json!("v4"))
    );
    let versions = json["versions"].as_array().expect("versions");
    assert_eq!(versions.len(), 4);
    let keys: Vec<&str> = versions[1]
        .as_object()
        .expect("a version")
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        keys,
        [
            "v",
            "id",
            "parents",
            "at",
            "author",
            "sealed",
            "copiedFrom",
            "title",
            "head"
        ]
    );
    assert_eq!(
        (
            &versions[1]["v"],
            &versions[1]["parents"],
            &versions[1]["author"],
            &versions[1]["sealed"],
            &versions[1]["copiedFrom"],
            &versions[1]["head"],
        ),
        (
            &json!("v2"),
            &json!(["v1"]),
            &json!("wb"),
            &json!(true),
            &Value::Null,
            &json!(false)
        )
    );
    assert_eq!(json["created"], versions[0]["at"]);
    assert!(versions[0]["at"].is_f64());
}

#[test]
fn note_head_makes_an_earlier_version_what_the_file_says() {
    let garden = Garden::new("note-head");
    let id = plant_list_edited_three_times(&garden);
    let run = garden.wb(&["note", "head", &id, "v1"]).ok();
    assert_eq!(
        garden.normalise(&run.stdout, &[(PLANT, &id)]),
        "nPLANT0 now says what v1 says: Plant list\n<tmp>/ws/garden/plant-list-nPLANT0.md\n"
    );
    assert_eq!(
        garden.scratch.read(&format!("garden/plant-list-{id}.md")),
        format!(
            "---\nid: {id}\nsection: Beds\ntags: [plan]\n---\n\n# Plant list\n\nTomatoes, basil and beans.\n"
        )
    );
    let history = garden.wb(&["note", "history", &id]).ok();
    assert!(
        history.stdout.contains("\nv1 *  ") && history.stdout.contains("\nv4    "),
        "{}",
        history.stdout
    );

    let json = garden.wb(&["--json", "note", "head", &id, "v4"]).ok();
    assert_eq!(
        garden.normalise(&json.stdout, &[(PLANT, &id)]),
        "{
  \"id\": \"nPLANT0\",
  \"board\": \"garden\",
  \"head\": \"v4\",
  \"path\": \"<tmp>/ws/garden/plant-list-spring-nPLANT0.md\",
  \"title\": \"Plant list, spring\"
}
"
    );
}

#[test]
fn note_show_with_a_version_shows_what_it_says_where_the_note_sits_now() {
    let garden = Garden::new("note-show-version");
    let id = plant_list_edited_three_times(&garden);
    let run = garden.wb(&["note", "show", &id, "--version", "v1"]).ok();
    assert_eq!(
        garden.normalise(&run.stdout, &[(PLANT, &id)]),
        "nPLANT0  Plant list
board:    garden
file:     <tmp>/ws/garden/plant-list-spring-nPLANT0.md
section:  Beds
version:  v1, not the head (v4)
tags:     plan

Tomatoes, basil and beans.

Backlinks: none
"
    );
    let json = garden
        .wb(&["--json", "note", "show", &id, "--version", "v2"])
        .ok()
        .json();
    assert_eq!(
        (&json["version"], &json["head"], &json["body"]),
        (
            &json!("v2"),
            &json!("v4"),
            &json!("Tomatoes, basil and beans.")
        )
    );
}

#[test]
fn a_version_the_note_lacks_is_refused_by_show_and_head() {
    let garden = Garden::new("note-version-missing");
    let id = plant_list_edited_three_times(&garden);
    let file = format!("garden/plant-list-spring-{id}.md");
    let before = garden.scratch.read(&file);
    for args in [
        vec!["note", "show", &id, "--version", "v9"],
        vec!["note", "head", &id, "v9"],
    ] {
        let run = garden.wb(&args);
        assert_eq!(
            (run.code, run.stderr),
            (
                1,
                format!("The note {id} has no version v9; `wb note history {id}` lists them.\n")
            ),
            "{args:?}"
        );
    }
    assert_eq!(garden.scratch.read(&file), before);
}

#[test]
fn a_label_not_written_as_the_history_prints_it_is_refused_by_show_and_head() {
    let garden = Garden::new("note-version-written-otherwise");
    let id = plant_list_edited_three_times(&garden);
    let file = format!("garden/plant-list-spring-{id}.md");
    let before = garden.scratch.read(&file);
    for key in ["v02", "v+2", " v2 "] {
        for args in [
            vec!["note", "show", &id, "--version", key],
            vec!["note", "head", &id, key],
        ] {
            let run = garden.wb(&args);
            assert_eq!(
                (run.code, run.stderr),
                (
                    1,
                    format!(
                        "The note {id} has no version {key}; `wb note history {id}` lists them.\n"
                    )
                ),
                "{args:?}"
            );
        }
    }
    assert_eq!(garden.scratch.read(&file), before);
}

#[test]
fn note_head_names_the_version_as_it_was_given_and_logs_every_move() {
    let garden = Garden::new("note-head-as-given");
    let id = plant_list_edited_three_times(&garden);
    let log = format!("garden/.history/{id}/log.jsonl");
    let second = garden
        .scratch
        .read(&log)
        .lines()
        .nth(1)
        .and_then(|line| serde_json::from_str::<Value>(line).ok())
        .and_then(|line| line["id"].as_str().map(str::to_owned))
        .expect("the second version's id");

    let run = garden.wb(&["note", "head", &id, &second]).ok();
    assert_eq!(
        run.stdout.lines().next(),
        Some(format!("{id} now says what {second} says: Plant list, spring").as_str())
    );
    for key in [second.as_str(), "v2"] {
        let lines_before = garden.scratch.read(&log).lines().count();
        garden.wb(&["note", "head", &id, key]).ok();
        let written = garden.scratch.read(&log);
        assert_eq!(written.lines().count(), lines_before + 1, "{key}");
        assert!(
            written
                .lines()
                .last()
                .is_some_and(|line| line.starts_with(&format!("{{\"head\":\"{second}\""))),
            "{written}"
        );
    }
}

fn set_mode(folder: &Path, mode: u32) {
    for path in [folder.to_path_buf(), folder.join("objects")] {
        fs::set_permissions(&path, fs::Permissions::from_mode(mode)).expect("permissions");
    }
}

#[test]
fn a_version_that_cannot_be_recorded_is_named_and_the_next_head_keeps_the_text_first() {
    let garden = Garden::new("note-not-recorded");
    let id = garden.add_note(&["--title", "Plant list", "--body", "Tomatoes."]);
    let history = garden
        .scratch
        .workspace()
        .join(format!("garden/.history/{id}"));
    set_mode(&history, 0o555);
    let run = garden.wb(&["note", "edit", &id, "--body", "Tomatoes and basil."]);
    set_mode(&history, 0o755);

    let said = garden.normalise(&run.stderr, &[(PLANT, &id)]);
    assert_eq!(run.code, 1, "{said}");
    assert!(
        said.starts_with(
            "The note `nPLANT0` was written, but its version was not recorded: `<tmp>/ws/garden/.history/nPLANT0/objects/"
        ) && said.ends_with(".md`: Permission denied (os error 13); its next change records it.\n"),
        "{said}"
    );
    let file = format!("garden/plant-list-{id}.md");
    assert!(
        garden
            .scratch
            .read(&file)
            .ends_with("Tomatoes and basil.\n")
    );

    garden.wb(&["note", "head", &id, "v1"]).ok();
    let run = garden.wb(&["note", "history", &id]).ok();
    assert_eq!(
        without_times(&run.stdout),
        "VERSION  WHEN (UTC)        BY       FROM  TITLE
v1 *     YYYY-MM-DD hh:mm  wb       -     Plant list
v2       YYYY-MM-DD hh:mm  outside  v1    Plant list

* the head: what the note says now
"
    );
    assert!(garden.scratch.read(&file).ends_with("\n\nTomatoes.\n"));
    let json = garden
        .wb(&["--json", "note", "show", &id, "--version", "v2"])
        .ok()
        .json();
    assert_eq!(json["body"], json!("Tomatoes and basil."));
}

#[test]
fn a_note_written_by_another_program_has_no_history_until_its_next_change() {
    let garden = Garden::new("note-no-history");
    fs::write(
        garden.scratch.workspace().join("garden/shed-nshed01.md"),
        "---\nid: nshed01\n---\n\n# Shed\n",
    )
    .expect("note written");
    let run = garden.wb(&["note", "history", "nshed01"]).ok();
    assert_eq!(
        run.stdout,
        "nshed01 has no history yet: it is made with the note's next change\n"
    );
    let json = garden
        .wb(&["--json", "note", "show", "nshed01"])
        .ok()
        .json();
    assert_eq!(
        (&json["version"], &json["head"]),
        (&Value::Null, &Value::Null)
    );
    assert!(json["created"].is_f64());

    garden
        .wb(&["note", "edit", "nshed01", "--append", "--body", "Rakes."])
        .ok();
    let run = garden.wb(&["note", "history", "nshed01"]).ok();
    assert_eq!(
        without_times(&run.stdout),
        "VERSION  WHEN (UTC)        BY       FROM  TITLE
v1       YYYY-MM-DD hh:mm  outside  -     Shed
v2 *     YYYY-MM-DD hh:mm  wb       v1    Shed

* the head: what the note says now
"
    );
}
