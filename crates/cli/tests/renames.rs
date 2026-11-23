mod common;

use std::fs;
use std::path::Path;
use std::thread;
use std::time::Instant;

use common::{Scratch, text_of};
use serde_json::Value;

const BOARD: &str = "garden";
const CONFIG: &str = "board.config.json";
const FORMER_PATHS: &str = "formerPaths";
const KILLS: u32 = 24;

fn board_with_notes(scratch: &Scratch, beds: usize, raised: usize) {
    scratch.wb(&["board", "add", "Garden"]).ok();
    let section = |args: &[&str]| {
        let mut all = vec!["--board", BOARD, "section", "add", "--json"];
        all.extend_from_slice(args);
        text_of(&scratch.wb(&all).ok().json(), "id")
    };
    section(&["Beds"]);
    section(&["Raised", "--parent", "Beds"]);
    section(&["Shed"]);
    let folder = scratch.workspace().join(BOARD);
    for (count, path, stem) in [(beds, "Beds", "plant"), (raised, "Beds / Raised", "tall")] {
        for number in 0..count {
            let id = format!("n{stem}{number:03}");
            fs::write(
                folder.join(format!("{stem}-{number}-{id}.md")),
                format!("---\nid: {id}\nsection: {path}\n---\n\n# {stem} {number}\n"),
            )
            .expect("a note");
        }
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

fn config(workspace: &Path) -> Value {
    serde_json::from_str(&fs::read_to_string(workspace.join(BOARD).join(CONFIG)).expect("config"))
        .expect("JSON")
}

fn section_lines(workspace: &Path) -> Vec<(String, Option<String>)> {
    let mut lines = Vec::new();
    for entry in fs::read_dir(workspace.join(BOARD))
        .expect("the board")
        .flatten()
    {
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry
            .path()
            .extension()
            .is_none_or(|extension| extension != "md")
        {
            continue;
        }
        let text = fs::read_to_string(entry.path()).expect("a note");
        let section = text
            .lines()
            .find_map(|line| line.strip_prefix("section: "))
            .map(str::to_owned);
        lines.push((name, section));
    }
    lines.sort();
    lines
}

fn paths_of(config: &Value) -> Vec<String> {
    let sections = config["sections"].as_array().cloned().unwrap_or_default();
    let name_of = |id: &str| {
        sections
            .iter()
            .find(|section| section["id"] == id)
            .map(|section| {
                (
                    text_of(section, "name"),
                    section["parent"].as_str().map(str::to_owned),
                )
            })
    };
    sections
        .iter()
        .map(|section| {
            let mut names = vec![text_of(section, "name")];
            let mut parent = section["parent"].as_str().map(str::to_owned);
            while let Some((name, above)) = parent.as_deref().and_then(name_of) {
                names.insert(0, name);
                parent = above;
            }
            names.join(" / ")
        })
        .collect()
}

fn every_note_names_a_section_of_the_board(workspace: &Path, notes: usize) {
    let config = config(workspace);
    assert!(
        !config.to_string().contains(FORMER_PATHS),
        "former paths were left: {config}"
    );
    let paths = paths_of(&config);
    let lines = section_lines(workspace);
    assert_eq!(lines.len(), notes, "a note was lost: {lines:?}");
    for (name, section) in lines {
        if let Some(section) = section {
            assert!(
                paths.contains(&section),
                "{name} names {section}, which the board does not have: {paths:?}"
            );
        }
    }
}

#[test]
fn a_rename_killed_in_the_middle_is_finished_by_the_next_writing_command() {
    let template = Scratch::new("killed-template");
    board_with_notes(&template, 40, 10);
    let timed = Scratch::new("killed-timed");
    copy(&template.workspace(), &timed.workspace());
    let started = Instant::now();
    timed
        .wb(&["--board", BOARD, "section", "rename", "Beds", "Plots"])
        .ok();
    let whole = started.elapsed();
    let mut unfinished = 0;
    for kill in 0..KILLS {
        let scratch = Scratch::new(&format!("killed-{kill}"));
        copy(&template.workspace(), &scratch.workspace());
        let mut rename = scratch.command();
        rename
            .arg("--workspace")
            .arg(scratch.workspace())
            .args(["--board", BOARD, "section", "rename", "Beds", "Plots"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        let mut child = rename.spawn().expect("wb starts");
        thread::sleep(whole * kill / KILLS);
        let _ = child.kill();
        let _ = child.wait();
        if config(&scratch.workspace())
            .to_string()
            .contains(FORMER_PATHS)
        {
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
        every_note_names_a_section_of_the_board(&scratch.workspace(), 51);
    }
    assert!(
        unfinished > 0,
        "no kill came between the config and the last note (a whole rename took {whole:?})"
    );
}

fn count_added(runs: &[common::Run]) -> usize {
    runs.iter()
        .filter(|run| run.code == 0 && run.stdout.contains("\"id\""))
        .count()
}

#[test]
fn a_rename_racing_twenty_note_adds_loses_none_and_leaves_none_under_the_old_name() {
    for round in 0..3 {
        let scratch = Scratch::new(&format!("race-adds-{round}"));
        board_with_notes(&scratch, 50, 0);
        let mut calls: Vec<Vec<String>> = (0..20)
            .map(|number| {
                [
                    "--board",
                    BOARD,
                    "note",
                    "add",
                    "--json",
                    "--section",
                    "Beds",
                    "--title",
                ]
                .iter()
                .map(ToString::to_string)
                .chain([format!("Added {number}")])
                .collect()
            })
            .collect();
        calls.insert(
            10,
            ["--board", BOARD, "section", "rename", "Beds", "Plots"]
                .iter()
                .map(ToString::to_string)
                .collect(),
        );
        let runs = scratch.start_together(&calls);
        let rename = &runs[10];
        assert_eq!(rename.code, 0, "{}", rename.stderr);
        let added = count_added(&runs);
        for run in runs.iter().filter(|run| run.code != 0) {
            assert!(
                run.stderr
                    .starts_with("There is no section \"Beds\" on this board"),
                "{}",
                run.stderr
            );
        }
        every_note_names_a_section_of_the_board(&scratch.workspace(), 50 + added);
        let under_beds = section_lines(&scratch.workspace())
            .into_iter()
            .filter(|(_, section)| section.as_deref() == Some("Beds"))
            .count();
        assert_eq!(under_beds, 0);
    }
}

#[test]
fn renames_at_once_never_wait_on_each_other_for_good_and_keep_every_name() {
    for round in 0..3 {
        let scratch = Scratch::new(&format!("race-renames-{round}"));
        board_with_notes(&scratch, 30, 10);
        let call = |args: &[&str]| -> Vec<String> {
            ["--board", BOARD, "section"]
                .iter()
                .chain(args)
                .map(ToString::to_string)
                .collect()
        };
        let runs = scratch.start_together(&[
            call(&["rename", "Beds", "Plots"]),
            call(&["rename", "Beds / Raised", "High"]),
            call(&["rename", "Shed", "Barn"]),
        ]);
        for run in &runs {
            assert!(
                run.code == 0 || run.stderr.starts_with("There is no section"),
                "{}",
                run.stderr
            );
        }
        let paths = paths_of(&config(&scratch.workspace()));
        assert!(paths.contains(&"Plots".to_owned()), "{paths:?}");
        assert!(paths.contains(&"Barn".to_owned()), "{paths:?}");
        let inner = if runs[1].code == 0 {
            "Plots / High"
        } else {
            "Plots / Raised"
        };
        assert!(paths.contains(&inner.to_owned()), "{paths:?}");
        every_note_names_a_section_of_the_board(&scratch.workspace(), 40);
        let lines = section_lines(&scratch.workspace());
        assert_eq!(
            lines
                .iter()
                .filter(|(_, section)| section.as_deref() == Some(inner))
                .count(),
            10
        );
    }
}

fn as_an_unfinished_removal_leaves_it(workspace: &Path, swept: usize) {
    let folder = workspace.join(BOARD);
    let mut config = config(workspace);
    let sections = config["sections"].as_array_mut().expect("sections");
    sections.retain(|entry| entry["name"] != "Beds" && entry["name"] != "Raised");
    for entry in sections.iter_mut() {
        if entry["name"] == "Shed" {
            entry[FORMER_PATHS] = serde_json::json!(["Beds", "Beds / Raised"]);
        }
    }
    fs::write(folder.join(CONFIG), config.to_string()).expect("config");
    for (name, _) in section_lines(workspace).into_iter().take(swept) {
        let text = fs::read_to_string(folder.join(&name)).expect("a note");
        let moved: Vec<&str> = text
            .lines()
            .map(|line| {
                if line.starts_with("section: ") {
                    "section: Shed"
                } else {
                    line
                }
            })
            .collect();
        fs::write(folder.join(&name), moved.join("\n") + "\n").expect("a note");
    }
}

#[test]
fn a_section_command_never_reaches_a_section_through_a_path_it_had_before() {
    const NOTES: usize = 6;
    let commands: [&[&str]; 12] = [
        &["rm", "Beds", "--recursive", "--move-to", "Shed"],
        &["rm", "Beds", "--recursive"],
        &["rename", "Beds", "Plots"],
        &["rename", "Beds / Raised", "High"],
        &["set", "Beds", "--view", "list"],
        &["set-default", "Beds"],
        &["set-archive", "Beds"],
        &["move", "Beds", "--parent", "none"],
        &["move", "Tools", "--parent", "Beds"],
        &["rm", "Tools", "--move-to", "Beds"],
        &["set", "Shed", "--next", "Beds"],
        &["add", "Pots", "--parent", "Beds"],
    ];
    for swept in 0..=NOTES {
        let scratch = Scratch::new(&format!("unfinished-removal-{swept}"));
        board_with_notes(&scratch, 4, 2);
        scratch
            .wb(&["--board", BOARD, "section", "add", "Tools"])
            .ok();
        as_an_unfinished_removal_leaves_it(&scratch.workspace(), swept);
        let mut finished = None;
        for command in commands {
            let mut args = vec!["--board", BOARD, "section"];
            args.extend_from_slice(command);
            let run = scratch.wb(&args);
            let named = if command[1] == "Beds / Raised" {
                "Beds / Raised"
            } else {
                "Beds"
            };
            assert_eq!(
                (run.code, run.stderr.as_str()),
                (
                    1,
                    format!(
                        "There is no section \"{named}\" on this board; sections: Shed; Tools.\n"
                    )
                    .as_str()
                ),
                "{swept} notes swept, `wb section {}`: {}",
                command.join(" "),
                run.stdout
            );
            let lines = section_lines(&scratch.workspace());
            assert!(
                lines
                    .iter()
                    .all(|(_, section)| section.as_deref() == Some("Shed")),
                "{swept} notes swept, after the refused `wb section {}`: {lines:?}",
                command.join(" ")
            );
            assert!(
                !config(&scratch.workspace())
                    .to_string()
                    .contains(FORMER_PATHS),
                "`wb section {}` left former paths",
                command.join(" ")
            );
            let tree = scratch.tree();
            assert_eq!(
                finished.get_or_insert_with(|| tree.clone()),
                &tree,
                "`wb section {}`",
                command.join(" ")
            );
        }
    }
}

#[test]
fn a_note_command_names_a_section_only_by_what_the_config_calls_it_now() {
    const NOTES: usize = 6;
    let lines = [
        (
            &["note", "add", "--title", "Seeds", "--section", "Beds"][..],
            "There is no section \"Beds\" on this board (pass --create to add it); sections: Shed; Tools.\n",
        ),
        (
            &["note", "mv", "nplant000", "--section", "Beds"][..],
            "There is no section \"Beds\" on this board (pass --create to add it); sections: Shed; Tools.\n",
        ),
        (
            &["note", "mv", "nplant000", "--section", "Beds / Raised"][..],
            "There is no section \"Beds / Raised\" on this board (pass --create to add it); sections: Shed; Tools.\n",
        ),
        (
            &["note", "list", "--section", "Beds"][..],
            "There is no section \"Beds\" on this board; sections: Shed; Tools.\n",
        ),
    ];
    for swept in 0..=NOTES {
        let scratch = Scratch::new(&format!("note-former-path-{swept}"));
        board_with_notes(&scratch, 4, 2);
        scratch
            .wb(&["--board", BOARD, "section", "add", "Tools"])
            .ok();
        as_an_unfinished_removal_leaves_it(&scratch.workspace(), swept);
        let before = scratch.tree();
        for (command, answer) in lines {
            let mut args = vec!["--board", BOARD];
            args.extend_from_slice(command);
            let run = scratch.wb(&args);
            assert_eq!(
                (run.code, run.stderr.as_str()),
                (1, answer),
                "{swept} notes swept, `wb {}`: {}",
                command.join(" "),
                run.stdout
            );
            assert_eq!(scratch.tree(), before, "`wb {}`", command.join(" "));
        }
    }
}

#[test]
fn a_section_removed_while_a_command_waits_is_named_as_the_person_typed_it() {
    const LOOKED_UP: std::time::Duration = std::time::Duration::from_secs(1);
    let scratch = Scratch::new("removed-meanwhile");
    board_with_notes(&scratch, 0, 0);
    let folder = scratch.workspace().join(BOARD);
    let config_lock = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(folder.join(".locks").join("board.config.lock"))
        .expect("the config's lock");
    config_lock.lock().expect("the config held");
    let mut command = scratch.command();
    command
        .arg("--workspace")
        .arg(scratch.workspace())
        .args(["--board", BOARD, "section", "rename", "Beds", "Plots"]);
    let rename = thread::spawn(move || common::run(command, None));
    thread::sleep(LOOKED_UP);
    let mut written = config(&scratch.workspace());
    written["sections"]
        .as_array_mut()
        .expect("sections")
        .retain(|entry| entry["name"] == "Shed");
    fs::write(folder.join(CONFIG), written.to_string()).expect("config");
    config_lock.unlock().expect("the config let go");
    let run = rename.join().expect("the rename");
    assert_eq!(
        (run.code, run.stderr.as_str()),
        (
            1,
            "There is no section \"Beds\" on this board; sections: Shed.\n"
        )
    );
}
