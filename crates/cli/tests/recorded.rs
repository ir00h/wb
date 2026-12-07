mod common;

use std::fs;
use std::path::Path;

use common::{Run, Scratch, text_of};
use serde_json::Value;

const BOARD: &str = "garden";
const LOCKS: &str = ".locks";
const HISTORY: &str = ".history";
const LOG: &str = "log.jsonl";
const NOTE_EXTENSION: &str = "md";
const STEPS: &str = include_str!("recorded.json");
const SECTION_STEPS: &str = include_str!("recorded_sections.json");
const BOARD_STEPS: &str = include_str!("recorded_boards.json");
const MOVE_STEPS: &str = include_str!("recorded_moves.json");
const TAG_STEPS: &str = include_str!("recorded_tags.json");
const BRANCH: &str = "Feature/Retry_Queue";
const CONFIG: &str = "board.config.json";

struct Recorded {
    scratch: Scratch,
    names: Vec<(String, String)>,
}

impl Recorded {
    fn new(name: &str) -> Recorded {
        let mut recorded = Recorded {
            scratch: Scratch::new(name),
            names: Vec::new(),
        };
        recorded.scratch.wb(&["board", "add", "Garden"]).ok();
        for (name, args) in [
            ("BEDS", vec!["Beds"]),
            ("TRAYS", vec!["Seed trays"]),
            ("SPRING", vec!["Spring", "--parent", "Beds"]),
        ] {
            let mut all = vec!["--board", BOARD, "section", "add", "--json"];
            all.extend(args);
            let id = text_of(&recorded.scratch.wb(&all).ok().json(), "id");
            recorded.names.push((name.to_owned(), id));
        }
        let (beds, trays) = (recorded.id("BEDS"), recorded.id("TRAYS"));
        recorded.change_config(|config| {
            for section in config["sections"].as_array_mut().expect("sections") {
                if section["id"] == beds.as_str() {
                    section["next"] = Value::from(trays.as_str());
                } else if section["name"] == "Spring" {
                    section["next"] = Value::from("sgone00");
                }
            }
        });
        recorded.add(
            "PLANT",
            &[
                "--title",
                "Plant list",
                "--section",
                "Beds",
                "--tag",
                "plan",
                "--body",
                "Beans and peas.",
            ],
        );
        recorded.add(
            "SEED",
            &[
                "--title",
                "Seed order",
                "--section",
                "none",
                "--body",
                "Order early.",
            ],
        );
        recorded.add(
            "COMPOST",
            &[
                "--title",
                "Compost",
                "--section",
                "Seed trays",
                "--body",
                "Turn it.",
            ],
        );
        recorded.add(
            "HERBS",
            &[
                "--title",
                "Herbs",
                "--section",
                "Beds / Spring",
                "--body",
                "Basil.",
            ],
        );
        recorded.write(
            "rules-nrules01.md",
            "---\nid: nrules01\nkind: rules\n---\n\n# Rules\n\nBe kind.\n",
        );
        let compost = recorded.id("COMPOST");
        recorded.write(&format!("files/{compost}/bed map.txt"), "map\n");
        recorded
    }

    fn board(&self) -> std::path::PathBuf {
        self.scratch.workspace().join(BOARD)
    }

    fn id(&self, name: &str) -> String {
        self.names
            .iter()
            .find(|(known, _)| known == name)
            .map_or_else(
                || panic!("no note or section named {name} yet"),
                |(_, id)| id.clone(),
            )
    }

    fn write(&self, relative: &str, text: &str) {
        let path = self.board().join(relative);
        fs::create_dir_all(path.parent().expect("a folder")).expect("folder");
        fs::write(path, text).expect("written");
    }

    fn write_in(&self, board: &str, relative: &str, text: &str) {
        let path = self.scratch.workspace().join(board).join(relative);
        fs::create_dir_all(path.parent().expect("a folder")).expect("folder");
        fs::write(path, text).expect("written");
    }

    fn change_config(&self, change: impl FnOnce(&mut Value)) {
        let path = self.board().join("board.config.json");
        let mut config: Value =
            serde_json::from_str(&fs::read_to_string(&path).expect("config")).expect("JSON");
        change(&mut config);
        fs::write(
            &path,
            serde_json::to_string_pretty(&config).expect("JSON") + "\n",
        )
        .expect("config written");
    }

    fn wb<S: AsRef<str>>(&self, args: &[S]) -> Run {
        let args: Vec<String> = args
            .iter()
            .map(|arg| {
                let arg = arg.as_ref();
                let (board, note) = arg
                    .rsplit_once('#')
                    .map_or(("", arg), |(board, note)| (board, note));
                let hash = if arg.contains('#') { "#" } else { "" };
                self.names
                    .iter()
                    .find(|(name, _)| name == note)
                    .map_or_else(|| arg.to_owned(), |(_, id)| format!("{board}{hash}{id}"))
            })
            .collect();
        let mut all = vec!["--board", BOARD];
        all.extend(args.iter().map(String::as_str));
        self.scratch.wb(&all)
    }

    fn add(&mut self, name: &str, args: &[&str]) {
        let mut all = vec!["note", "add", "--json"];
        all.extend_from_slice(args);
        let id = text_of(&self.wb(&all).ok().json(), "id");
        self.names.push((name.to_owned(), id));
    }

    fn clean(&self, text: &str) -> String {
        let mut text = self
            .scratch
            .normalise(text, &[])
            .trim_end_matches('\n')
            .to_owned();
        for (name, id) in &self.names {
            let mut capital = id.clone();
            capital[..1].make_ascii_uppercase();
            text = text.replace(id.as_str(), name).replace(&capital, name);
        }
        without_moments(&text)
    }

    fn named_path(&self, path: &str) -> String {
        let mut names = self.names.clone();
        names.sort_by_key(|(name, _)| std::cmp::Reverse(name.len()));
        names
            .iter()
            .fold(path.to_owned(), |path, (name, id)| path.replace(name, id))
    }

    fn card_from(&mut self, step: &Value, run: &Run) {
        if let Some(name) = step["card"].as_str() {
            let id = text_of(&run.json()["card"], "id");
            self.names.push((name.to_owned(), id));
        }
        if let Some(name) = step["card_text"].as_str() {
            let id = run.stdout.split_whitespace().last().expect("a card id");
            self.names.push((name.to_owned(), id.to_owned()));
        }
    }

    fn name_from(&mut self, name: Option<&str>, run: &Run) {
        let Some(name) = name else { return };
        let id = match serde_json::from_str::<Value>(&run.stdout) {
            Ok(json) => text_of(&json, "id"),
            Err(_) => run.stdout.lines().next().expect("an id").to_owned(),
        };
        self.names.push((name.to_owned(), id));
    }

    fn then(&self, change: &str) {
        match change {
            "remove the section Spring" => self.change_config(|config| {
                config["sections"]
                    .as_array_mut()
                    .expect("sections")
                    .retain(|section| section["name"] != "Spring");
            }),
            "write another file where Herbs goes back" => {
                let herbs = self.id("HERBS");
                self.write(
                    &format!("herbs-{herbs}.md"),
                    "---\nid: nother1\n---\n\n# Herbs\n",
                );
            }
            "write a second rules note" => self.write(
                "rules-nrules02.md",
                "---\nid: nrules02\nkind: rules\n---\n\n# Rules\n\nBe brief.\n",
            ),
            "put the herbs id on kitchen" => {
                let herbs = self.id("HERBS");
                self.write_in(
                    "kitchen",
                    &format!("herbs-{herbs}.md"),
                    &format!("---\nid: {herbs}\n---\n\n# Herbs\n"),
                );
            }
            "give kitchen a history for the seed order" => {
                let seed = self.id("SEED");
                fs::create_dir_all(self.scratch.workspace().join("kitchen/.history").join(seed))
                    .expect("a history folder");
            }
            "give kitchen attachments for the plant list" => {
                let plant = self.id("PLANT");
                fs::create_dir_all(self.scratch.workspace().join("kitchen/files").join(&plant))
                    .expect("an attachment folder");
                self.write(&format!("files/{plant}/list.txt"), "beans\n");
            }
            "give the board automatic tags" => self.change_config(|config| {
                config["autoTags"] = serde_json::json!(["review", "branch", "Open question"]);
            }),
            "make the scratch folder a repository on a branch" => {
                let made = std::process::Command::new("git")
                    .args(["init", "-q", "-b", BRANCH])
                    .arg(self.scratch.path())
                    .status()
                    .expect("git runs");
                assert!(made.success(), "git init failed");
            }
            other => panic!("no step called {other}"),
        }
    }

    fn compare(&self, step: &Value, run: &Run) {
        let expected = step["answer"].as_str().expect("the recorded answer");
        let answered = format!(
            "--- stdout\n{}\n--- stderr\n{}\n--- exit {}\n",
            self.clean(&run.stdout),
            self.clean(&run.stderr),
            run.code
        );
        assert_eq!(answered, expected, "wb {}", step["run"]);
    }

    fn disk(&self, expected: &str) {
        let (mut files, mut notes, mut versions) = (Vec::new(), Vec::new(), Vec::new());
        self.walk(&self.board(), ".", &mut files, &mut notes, &mut versions);
        files.sort();
        notes.sort();
        versions.sort();
        let mut out = files;
        out.push(String::new());
        for (path, text) in notes {
            out.push(format!("## {path}"));
            out.push(text);
        }
        out.push("## versions".to_owned());
        out.extend(versions);
        assert_eq!(out.join("\n") + "\n", expected);
    }

    fn walk(
        &self,
        folder: &Path,
        relative: &str,
        files: &mut Vec<String>,
        notes: &mut Vec<(String, String)>,
        versions: &mut Vec<String>,
    ) {
        for entry in fs::read_dir(folder)
            .expect("a folder of the board")
            .flatten()
        {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            if relative == "." && name == LOCKS {
                continue;
            }
            if relative == "." && name == HISTORY {
                for note in fs::read_dir(&path).expect("history").flatten() {
                    let log = fs::read_to_string(note.path().join(LOG)).unwrap_or_default();
                    let id = note.file_name().to_string_lossy().into_owned();
                    versions.push(format!("{} {}", self.clean(&id), log.lines().count()));
                }
                continue;
            }
            let shown = format!("{relative}/{name}");
            if path.is_dir() {
                self.walk(&path, &shown, files, notes, versions);
                continue;
            }
            files.push(self.clean(&shown));
            if path
                .extension()
                .is_some_and(|extension| extension == NOTE_EXTENSION)
            {
                let text = fs::read_to_string(&path).expect("a note");
                notes.push((self.clean(&shown), self.clean(&text) + "\n"));
            }
        }
    }
}

const MOMENT_DIGITS: usize = 13;
const MOMENT: &str = "-<ms>";

fn without_moments(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('-') {
        out.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        let digits = after.bytes().take_while(u8::is_ascii_digit).count();
        if digits == MOMENT_DIGITS {
            out.push_str(MOMENT);
            rest = &after[digits..];
        } else {
            out.push('-');
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

fn words(args: &[Value]) -> Vec<&str> {
    args.iter()
        .map(|arg| arg.as_str().expect("a word"))
        .collect()
}

fn replay(name: &str, steps: &str) {
    let mut recorded = Recorded::new(name);
    let steps: Vec<Value> = serde_json::from_str(steps).expect("the recorded steps");
    for step in &steps {
        let names = step["names"].as_str();
        if let Some(expected) = step["disk"].as_str() {
            recorded.disk(expected);
        } else if let Some(expected) = step["config"].as_str() {
            let config = fs::read_to_string(recorded.board().join(CONFIG)).expect("the config");
            assert_eq!(recorded.clean(&config) + "\n", expected);
        } else if let Some(file) = step["file"].as_str() {
            let text =
                fs::read_to_string(recorded.scratch.workspace().join(recorded.named_path(file)))
                    .unwrap_or_else(|error| panic!("{file}: {error}"));
            assert_eq!(
                recorded.clean(&text) + "\n",
                step["text"].as_str().expect("its text"),
                "{file}"
            );
        } else if let Some(change) = step["then"].as_str() {
            recorded.then(change);
        } else if let Some(args) = step["quietly"].as_array() {
            let run = recorded.wb(&words(args)).ok();
            recorded.name_from(names, &run);
        } else {
            let run = recorded.wb(&words(step["run"].as_array().expect("a command")));
            recorded.name_from(names, &run);
            recorded.card_from(step, &run);
            recorded.compare(step, &run);
        }
    }
}

#[test]
fn the_note_commands_answer_and_write_as_recorded() {
    replay("recorded", STEPS);
}

#[test]
fn the_section_commands_answer_and_write_as_recorded() {
    replay("recorded-sections", SECTION_STEPS);
}

#[test]
fn the_board_commands_answer_and_write_as_recorded() {
    replay("recorded-boards", BOARD_STEPS);
}

#[test]
fn the_moves_to_another_board_answer_and_write_as_recorded() {
    replay("recorded-moves", MOVE_STEPS);
}

#[test]
fn the_tag_commands_answer_and_write_as_recorded() {
    replay("recorded-tags", TAG_STEPS);
}
