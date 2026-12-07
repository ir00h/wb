mod common;

use std::fs;
use std::path::Path;
use std::thread;
use std::time::Instant;

use common::Scratch;

const BOARD: &str = "garden";
const CONFIG: &str = "board.config.json";
const RECORD: &str = "retags";
const KILLS: u32 = 24;
const EDITED: &str = "Watered today.";

fn board_with_tagged_notes(scratch: &Scratch, notes: usize) {
    scratch.wb(&["board", "add", "Garden"]).ok();
    let folder = scratch.workspace().join(BOARD);
    for number in 0..notes {
        let id = format!("nplant{number:03}");
        fs::write(
            folder.join(format!("plant-{number}-{id}.md")),
            format!("---\nid: {id}\ntags: [plan, pots]\n---\n\n# Plant {number}\n"),
        )
        .expect("a note");
    }
}

fn copy(from: &Path, to: &Path) {
    fs::create_dir_all(to).expect("a folder");
    for entry in fs::read_dir(from).expect("a folder").flatten() {
        let target = to.join(entry.file_name());
        if entry.path().is_dir() {
            copy(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).expect("a file");
        }
    }
}

fn config_text(workspace: &Path) -> String {
    fs::read_to_string(workspace.join(BOARD).join(CONFIG)).unwrap_or_default()
}

fn notes(workspace: &Path) -> Vec<(String, String)> {
    let mut notes: Vec<(String, String)> = fs::read_dir(workspace.join(BOARD))
        .expect("the board")
        .flatten()
        .filter(|entry| {
            entry
                .path()
                .extension()
                .is_some_and(|extension| extension == "md")
        })
        .map(|entry| {
            let text = fs::read_to_string(entry.path()).expect("a note");
            (entry.file_name().to_string_lossy().into_owned(), text)
        })
        .collect();
    notes.sort();
    notes
}

fn tag_line(text: &str) -> &str {
    text.lines()
        .find(|line| line.starts_with("tags: "))
        .unwrap_or_default()
}

fn rename(scratch: &Scratch) -> std::process::Command {
    let mut rename = scratch.command();
    rename
        .arg("--workspace")
        .arg(scratch.workspace())
        .args(["--board", BOARD, "tag", "rename", "plan", "crop"]);
    rename
}

#[test]
fn a_tag_rename_killed_in_the_middle_is_finished_by_the_next_writing_command() {
    const NOTES: usize = 40;
    let template = Scratch::new("tag-killed-template");
    board_with_tagged_notes(&template, NOTES);
    let timed = Scratch::new("tag-killed-timed");
    copy(&template.workspace(), &timed.workspace());
    let started = Instant::now();
    let whole = rename(&timed).output().expect("wb runs");
    assert!(whole.status.success());
    let whole = started.elapsed();
    let mut unfinished = 0;
    for kill in 0..KILLS {
        let scratch = Scratch::new(&format!("tag-killed-{kill}"));
        copy(&template.workspace(), &scratch.workspace());
        let mut child = rename(&scratch)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("wb starts");
        thread::sleep(whole * kill / KILLS);
        let _ = child.kill();
        let _ = child.wait();
        let started_renaming = config_text(&scratch.workspace()).contains(RECORD);
        let reached_a_note = notes(&scratch.workspace())
            .iter()
            .any(|(_, text)| tag_line(text) == "tags: [crop, pots]");
        if started_renaming {
            unfinished += 1;
        }
        scratch
            .wb(&[
                "--board",
                BOARD,
                "note",
                "add",
                "--title",
                "After",
                "--section",
                "none",
            ])
            .ok();
        assert!(
            !config_text(&scratch.workspace()).contains(RECORD),
            "kill {kill}: the record of the rename was left"
        );
        let after = notes(&scratch.workspace());
        assert_eq!(after.len(), NOTES + 1, "kill {kill}: a note was lost");
        let renamed = started_renaming || reached_a_note;
        for (name, text) in after.iter().filter(|(name, _)| name.starts_with("plant-")) {
            let expected = if renamed {
                "tags: [crop, pots]"
            } else {
                "tags: [plan, pots]"
            };
            assert_eq!(tag_line(text), expected, "kill {kill}: {name}");
        }
    }
    assert!(
        unfinished > 0,
        "no kill came between the config and the last note (a whole rename took {whole:?})"
    );
}

#[test]
fn a_tag_rename_racing_twenty_edits_of_its_notes_loses_none() {
    const NOTES: usize = 50;
    const EDITS: usize = 20;
    for round in 0..3 {
        let scratch = Scratch::new(&format!("tag-race-{round}"));
        board_with_tagged_notes(&scratch, NOTES);
        let mut calls: Vec<Vec<String>> = (0..EDITS)
            .map(|number| {
                let id = format!("nplant{:03}", number * 2);
                if number % 2 == 0 {
                    vec!["--board", BOARD, "note", "set", &id, "--add-tag", "watered"]
                        .into_iter()
                        .map(ToString::to_string)
                        .collect()
                } else {
                    vec![
                        "--board", BOARD, "note", "edit", &id, "--append", "--body", EDITED,
                    ]
                    .into_iter()
                    .map(ToString::to_string)
                    .collect()
                }
            })
            .collect();
        calls.insert(
            EDITS / 2,
            ["--board", BOARD, "tag", "rename", "plan", "crop"]
                .iter()
                .map(ToString::to_string)
                .collect(),
        );
        let runs = scratch.start_together(&calls);
        for run in &runs {
            assert_eq!(run.code, 0, "{}", run.stderr);
        }
        assert!(!config_text(&scratch.workspace()).contains(RECORD));
        let after = notes(&scratch.workspace());
        assert_eq!(after.len(), NOTES);
        for (name, text) in &after {
            let line = tag_line(text);
            assert!(
                line.contains("crop") && !line.contains("plan"),
                "{name}: {line}"
            );
            let id = name.rsplit_once('-').map(|(_, id)| id).unwrap_or_default();
            let edit = (0..EDITS).find(|edit| format!("nplant{:03}.md", edit * 2) == id);
            match edit {
                Some(edit) if edit % 2 == 0 => {
                    assert!(line.contains("watered"), "{name} lost its tag: {line}");
                }
                Some(_) => assert!(text.contains(EDITED), "{name} lost its text:\n{text}"),
                None => {}
            }
        }
    }
}
