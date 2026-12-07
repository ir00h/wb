mod common;

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use common::{Run, Scratch, WORKSPACE_ENV, run};
use serde_json::Value;

const STEPS: &str = include_str!("recorded_repositories.json");
const TMP: &str = "<tmp>";
const HOME: &str = "house";
const REPOSITORY: &str = "garden-repo";
const WORKTREE: &str = "garden-wt";
const PLAIN: &str = "plain";
const MOMENT_DIGITS: usize = 13;

struct Project {
    scratch: Scratch,
    names: Vec<(String, String)>,
}

impl Project {
    fn new(name: &str) -> Project {
        let project = Project {
            scratch: Scratch::new(name),
            names: Vec::new(),
        };
        for folder in [HOME, PLAIN] {
            fs::create_dir_all(project.at(folder)).expect("a folder");
        }
        project.git(&["init", "--quiet", "--initial-branch=main", REPOSITORY]);
        project.git(&[
            "-C",
            REPOSITORY,
            "-c",
            "user.name=Gardener",
            "-c",
            "user.email=",
            "commit",
            "--quiet",
            "--allow-empty",
            "--message=start",
        ]);
        fs::create_dir_all(project.at(REPOSITORY).join("sub")).expect("a folder");
        project.git(&[
            "-C",
            REPOSITORY,
            "worktree",
            "add",
            "--quiet",
            "-b",
            "feature-x",
            &project.at(WORKTREE).display().to_string(),
        ]);
        project
    }

    fn at(&self, relative: &str) -> PathBuf {
        self.scratch.path().join(relative)
    }

    fn git(&self, args: &[&str]) {
        let status = Command::new("git")
            .current_dir(self.scratch.path())
            .env("HOME", self.at(HOME))
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", self.at(HOME).join(".gitconfig"))
            .args(args)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .expect("git runs");
        assert!(status.success(), "git {args:?}");
    }

    fn expand(&self, text: &str) -> String {
        text.replace(TMP, &self.scratch.path().display().to_string())
    }

    fn wb(&self, step: &Value) -> Run {
        let mut command = self.scratch.command();
        command
            .current_dir(self.at(step["in"].as_str().expect("a folder")))
            .env("HOME", self.at(HOME));
        if step["workspace"].as_str() != Some("none") {
            command.arg("--workspace").arg(self.scratch.workspace());
        }
        for (key, value) in step["env"].as_object().into_iter().flatten() {
            command.env(key, self.expand(value.as_str().expect("a value")));
        }
        for arg in step["run"].as_array().expect("a command") {
            command.arg(arg.as_str().expect("a word"));
        }
        run(command, None)
    }

    fn then(&self, change: &str) {
        let board = self.scratch.workspace().join("garden");
        match change {
            "write the rules note and a note in a section the board lacks" => {
                fs::write(
                    board.join("rules-nrules01.md"),
                    "---\nid: nrules01\nkind: rules\ntags:\n  - branch/main\n---\n\n# Rules\n\n## Beds\n\nWater daily.\n\n```\n# kept\n```\n",
                )
                .expect("the rules note");
                fs::write(
                    board.join("lost-nlost001.md"),
                    "---\nid: nlost001\nsection: Gone\ntags:\n  - branch/main\n---\n\n# Lost\n\nIn a section the board lacks.\n",
                )
                .expect("a lost note");
            }
            "detach the repository" => {
                self.git(&["-C", REPOSITORY, "checkout", "--quiet", "--detach"]);
            }
            "check out main again" => self.git(&["-C", REPOSITORY, "checkout", "--quiet", "main"]),
            "make the documents workspace" => {
                fs::create_dir_all(self.at(HOME).join("Documents/Whiteboard"))
                    .expect("the documents workspace");
            }
            other => panic!("no step called {other}"),
        }
    }

    fn clean(&self, text: &str) -> String {
        let mut text = self
            .scratch
            .normalise(text, &[])
            .trim_end_matches('\n')
            .to_owned();
        for (name, id) in &self.names {
            text = text.replace(id.as_str(), name);
        }
        without_moments(&text)
    }

    fn answer(&self, run: &Run) -> String {
        format!(
            "--- stdout\n{}\n--- stderr\n{}\n--- exit {}\n",
            self.clean(&run.stdout),
            self.clean(&run.stderr),
            run.code
        )
    }
}

fn without_moments(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('-') {
        out.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        let digits = after.bytes().take_while(u8::is_ascii_digit).count();
        if digits == MOMENT_DIGITS {
            out.push_str("-<ms>");
            rest = &after[digits..];
        } else {
            out.push('-');
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

#[test]
fn linking_a_repository_and_its_context_answer_as_recorded() {
    let mut project = Project::new("repositories");
    let steps: Vec<Value> = serde_json::from_str(STEPS).expect("the recorded steps");
    for step in &steps {
        if let Some(change) = step["then"].as_str() {
            project.then(change);
            continue;
        }
        let run = project.wb(step);
        if let Some(name) = step["names"].as_str() {
            let id = run.stdout.lines().next().expect("an id").to_owned();
            project.names.push((name.to_owned(), id));
        }
        assert_eq!(
            project.answer(&run),
            step["answer"].as_str().expect("the recorded answer"),
            "wb {} in {}",
            step["run"],
            step["in"]
        );
    }
}

#[test]
fn a_link_is_kept_in_the_home_settings_and_never_in_the_board() {
    let project = Project::new("repository-link-home");
    let workspace = project.scratch.workspace();
    let step = |folder: &str, args: &[&str]| {
        let step = serde_json::json!({"in": folder, "run": args});
        project.wb(&step).ok()
    };
    step(PLAIN, &["board", "add", "Garden"]);
    let before = fs::read_to_string(workspace.join("garden/board.json")).expect("board file");
    step(WORKTREE, &["--board", "garden", "board", "link"]);
    assert!(!workspace.join("garden/board.config.json").exists());
    assert_eq!(
        fs::read_to_string(workspace.join("garden/board.json")).expect("board file"),
        before
    );
    let links = settings_file(&project.at(HOME), "links.json");
    let written: Value =
        serde_json::from_str(&fs::read_to_string(&links).expect("links")).expect("JSON");
    assert_eq!(
        written,
        serde_json::json!({"links": [{
            "workspace": workspace.canonicalize().expect("canonical").display().to_string(),
            "repository": project.at(REPOSITORY).canonicalize().expect("canonical").display().to_string(),
            "board": "garden",
        }]})
    );

    let shown = step(REPOSITORY, &["--json", "board", "show"]).json();
    assert_eq!(shown["id"], "garden");

    let mut other = project.scratch.command();
    other
        .current_dir(project.at(REPOSITORY))
        .env("HOME", project.at(HOME))
        .env(WORKSPACE_ENV, project.at("elsewhere"));
    fs::create_dir_all(project.at("elsewhere/kitchen")).expect("another workspace");
    fs::write(
        project.at("elsewhere/kitchen/board.json"),
        "{\"name\": \"Kitchen\"}",
    )
    .expect("another board");
    other.args(["note", "list"]);
    let elsewhere = run(other, None);
    assert_eq!(
        project.clean(&elsewhere.stderr),
        "No board is linked to the repository at <tmp>/garden-repo: pass --board <id>, set WB_BOARD, or link it with `wb board link --board <id>`; boards: kitchen.",
        "a link belongs to the workspace it was made in"
    );
}

#[test]
fn a_repository_the_board_config_lists_is_linked_and_unlinking_takes_it_out() {
    let project = Project::new("repository-in-config");
    let workspace = project.scratch.workspace();
    let step = |folder: &str, args: &[&str]| {
        let step = serde_json::json!({"in": folder, "run": args});
        project.wb(&step)
    };
    step(PLAIN, &["board", "add", "Garden"]).ok();
    let repository = project.at(REPOSITORY).join("sub").join("..");
    fs::write(
        workspace.join("garden/board.config.json"),
        format!(
            "{{\n  \"hue\": 30,\n  \"repos\": [\n    \"{}\",\n    \"/srv/git/kitchen\"\n  ]\n}}\n",
            repository.display()
        ),
    )
    .expect("config");
    let listed = step(WORKTREE, &["note", "list"]).ok();
    assert_eq!(listed.stdout, "No notes.\n");
    let unlinked = step(WORKTREE, &["--json", "board", "unlink"]).ok().json();
    assert_eq!(unlinked["repos"], serde_json::json!(["/srv/git/kitchen"]));
    assert_eq!(
        fs::read_to_string(workspace.join("garden/board.config.json")).expect("config"),
        "{\n  \"version\": 1,\n  \"repos\": [\n    \"/srv/git/kitchen\"\n  ],\n  \"hue\": 30\n}\n"
    );
    assert_eq!(step(WORKTREE, &["note", "list"]).code, 1);
}

fn settings_file(home: &Path, name: &str) -> PathBuf {
    let base = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        home.join(".config")
    };
    base.join("dev.whiteboard.app").join(name)
}
