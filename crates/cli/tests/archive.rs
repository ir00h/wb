mod common;

use std::fs;
use std::path::{Path, PathBuf};

use common::{Run, Scratch, git, wb_at};
use serde_json::json;

const ORIGIN: &str = "origin.git";
const REPOSITORY: &str = "repo";
const WORKTREE: &str = "busy";

struct Archive {
    scratch: Scratch,
}

impl Archive {
    fn new(name: &str) -> Archive {
        let scratch = Scratch::new(name);
        scratch.wb(&["board", "add", "Garden"]).ok();
        scratch.wb(&["board", "add", "Kitchen"]).ok();
        let archive = Archive { scratch };
        archive.write(
            "kitchen/board.config.json",
            r#"{"version": 1, "sections": [{"id": "sinb001", "name": "Inbox"}]}"#,
        );
        archive.write(
            "kitchen/soup-n200001.md",
            "---\nid: n200001\nsection: Inbox\ntags: [plan]\n---\n\n# Soup\n",
        );
        archive.config(&[archive.repository().display().to_string()]);
        for (file, front, title) in [
            (
                "plant-list-n100001.md",
                "id: n100001\nsection: Beds\ntags: [plan, branch/merged-work]",
                "# Plant list",
            ),
            (
                "seed-order-n100002.md",
                "id: n100002\nsection: Beds / Spring\ntags: [plan, branch/open-work]",
                "# Seed order",
            ),
            (
                "n100003.md",
                "id: n100003\ntags: [branch/old-work]",
                "Old notes from the shed, no title.",
            ),
            (
                "kept-n100004.md",
                "id: n100004\nsection: Done / 2025\ntags: [plan, branch/merged-work]",
                "# Kept from last year",
            ),
            (
                "fresh-n100005.md",
                "id: n100005\nsection: Beds\nstack: Pile\norder: 2\ntags: [branch/fresh-work, branch/busy-work]",
                "# Fresh",
            ),
            (
                "remote-n100006.md",
                "id: n100006\nsection: Beds\ntags: [branch/remote-work]",
                "# Remote",
            ),
            (
                "main-n100007.md",
                "id: n100007\nsection: Beds\ntags: [branch/main, plan]",
                "# Main",
            ),
            (
                "rules-n100009.md",
                "id: n100009\nkind: rules\ntags: [plan, branch/merged-work]",
                "# How we work in the garden",
            ),
        ] {
            archive.write(
                &format!("garden/{file}"),
                &format!("---\n{front}\n---\n\n{title}\n"),
            );
        }
        archive
    }

    fn write(&self, relative: &str, text: &str) {
        fs::write(self.scratch.workspace().join(relative), text).expect("a file written");
    }

    fn config(&self, repos: &[String]) {
        let config = json!({
            "version": 1,
            "sections": [
                {"id": "sbeds01", "name": "Beds"},
                {"id": "sspr001", "name": "Spring", "parent": "sbeds01"},
                {"id": "sdone01", "name": "Done"},
                {"id": "sold001", "name": "2025", "parent": "sdone01"}
            ],
            "archiveSection": "sdone01",
            "repos": repos
        });
        self.write("garden/board.config.json", &config.to_string());
    }

    fn repository(&self) -> PathBuf {
        self.scratch.path().join(REPOSITORY)
    }

    fn with_branches(&self) {
        let scratch = &self.scratch;
        let commit = |message: &str| {
            git(
                scratch,
                &[
                    "-C",
                    REPOSITORY,
                    "commit",
                    "--quiet",
                    "--allow-empty",
                    "-m",
                    message,
                ],
            );
        };
        git(
            scratch,
            &["init", "--quiet", "--bare", "-b", "main", ORIGIN],
        );
        git(scratch, &["clone", "--quiet", ORIGIN, REPOSITORY]);
        commit("start");
        git(
            scratch,
            &["-C", REPOSITORY, "push", "--quiet", "origin", "main"],
        );
        git(
            scratch,
            &["-C", REPOSITORY, "remote", "set-head", "origin", "main"],
        );
        for branch in ["merged-work", "busy-work", "remote-work"] {
            git(
                scratch,
                &["-C", REPOSITORY, "switch", "--quiet", "-c", branch, "main"],
            );
            commit(branch);
            git(scratch, &["-C", REPOSITORY, "switch", "--quiet", "main"]);
            git(
                scratch,
                &[
                    "-C", REPOSITORY, "merge", "--quiet", "--no-ff", "-m", branch, branch,
                ],
            );
        }
        git(
            scratch,
            &[
                "-C",
                REPOSITORY,
                "push",
                "--quiet",
                "origin",
                "main",
                "remote-work",
            ],
        );
        git(
            scratch,
            &["-C", REPOSITORY, "branch", "--quiet", "-D", "remote-work"],
        );
        git(
            scratch,
            &[
                "-C",
                REPOSITORY,
                "switch",
                "--quiet",
                "-c",
                "open-work",
                "main",
            ],
        );
        commit("open");
        git(scratch, &["-C", REPOSITORY, "switch", "--quiet", "main"]);
        git(
            scratch,
            &["-C", REPOSITORY, "branch", "--quiet", "fresh-work", "main"],
        );
        git(
            scratch,
            &[
                "-C",
                REPOSITORY,
                "worktree",
                "add",
                "--quiet",
                "../busy",
                "busy-work",
            ],
        );
    }

    fn wb(&self, args: &[&str]) -> Run {
        self.scratch.wb(args)
    }

    fn garden(&self, args: &[&str]) -> Run {
        let mut all = vec!["--board", "garden", "archive"];
        all.extend_from_slice(args);
        self.scratch.wb(&all)
    }

    fn sections(&self) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(self.scratch.workspace().join("garden"))
            .expect("the board folder")
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| {
                Path::new(name)
                    .extension()
                    .is_some_and(|extension| extension == "md")
            })
            .collect();
        names.sort();
        names
            .into_iter()
            .map(|name| {
                let text = self.scratch.read(&format!("garden/{name}"));
                let section = text
                    .lines()
                    .find_map(|line| line.strip_prefix("section: "))
                    .unwrap_or("-")
                    .to_owned();
                format!("{name}: {section}")
            })
            .collect()
    }
}

fn said(run: &Run) -> (&str, &str, i32) {
    (run.stdout.as_str(), run.stderr.as_str(), run.code)
}

#[test]
fn archive_is_refused_without_a_choice_of_notes_or_without_an_archive_section() {
    let archive = Archive::new("archive-refused");
    let refused = [
        (
            archive.garden(&["--dry-run"]),
            "Say which notes to archive: --tag <tag>, --here, --section <section> or --merged.\n",
        ),
        (
            archive.wb(&["--board", "kitchen", "archive", "--tag", "plan"]),
            "Board kitchen has no archive section; choose one with `wb section set-archive <section>`.\n",
        ),
        (
            archive.garden(&["--tag", "Plan!"]),
            "\"Plan!\" is not a well-formed tag: use lowercase words joined by -, with / for a namespace, like plan or ticket/abc-12.\n",
        ),
        (
            archive.garden(&["--section", "Nowhere"]),
            "There is no section \"Nowhere\" on this board; sections: Beds; Beds / Spring; Done; Done / 2025.\n",
        ),
        (
            archive.garden(&["--merged"]),
            "The linked repository cannot be read (<tmp>/repo), so nothing was archived.\n",
        ),
    ];
    for (run, stderr) in refused {
        assert_eq!(
            (archive.scratch.normalise(&run.stderr, &[]), run.code),
            (stderr.to_owned(), 1)
        );
    }
    archive.config(&[]);
    let unlinked = archive.garden(&["--merged"]);
    assert_eq!(
        said(&unlinked),
        (
            "",
            "--merged needs to know the project's branches, and no repository is linked to the board; link one with `wb board link`.\n",
            1
        )
    );
}

#[test]
fn archive_moves_the_picked_notes_but_never_the_rules_and_skips_those_there_already() {
    let archive = Archive::new("archive-tags");
    let before = archive.sections();
    let dry = archive.garden(&["--tag", "plan", "--dry-run"]);
    assert_eq!(
        said(&dry),
        (
            "Would move 3 notes to Done:\n  n100007  Main  (from Beds)\n  n100001  Plant list  (from Beds)\n  n100002  Seed order  (from Beds / Spring)\nAlready there: n100004\n",
            "",
            0
        )
    );
    assert_eq!(archive.sections(), before, "a dry run moves nothing");
    let moved = archive.garden(&["--section", "Beds", "--json"]).ok().json();
    let path = |file: &str| {
        archive
            .scratch
            .workspace()
            .join("garden")
            .join(file)
            .display()
            .to_string()
    };
    assert_eq!(
        moved,
        json!({
            "board": "garden",
            "archiveSection": "Done",
            "dryRun": false,
            "moved": [
                {"id": "n100005", "title": "Fresh", "from": "Beds", "path": path("fresh-n100005.md")},
                {"id": "n100007", "title": "Main", "from": "Beds", "path": path("main-n100007.md")},
                {"id": "n100001", "title": "Plant list", "from": "Beds", "path": path("plant-list-n100001.md")},
                {"id": "n100006", "title": "Remote", "from": "Beds", "path": path("remote-n100006.md")},
                {"id": "n100002", "title": "Seed order", "from": "Beds / Spring", "path": path("seed-order-n100002.md")}
            ],
            "skipped": [],
            "branches": []
        })
    );
    assert_eq!(
        archive.sections(),
        [
            "fresh-n100005.md: Done",
            "kept-n100004.md: Done / 2025",
            "main-n100007.md: Done",
            "n100003.md: -",
            "plant-list-n100001.md: Done",
            "remote-n100006.md: Done",
            "rules-n100009.md: -",
            "seed-order-n100002.md: Done",
        ]
    );
    assert!(
        archive
            .scratch
            .read("garden/fresh-n100005.md")
            .contains("stack: Pile\norder: 2\n"),
        "an archived note keeps its stack"
    );
    let again = archive.garden(&["--tag", "plan"]);
    assert_eq!(
        said(&again),
        (
            "Nothing to move to Done\nAlready there: n100004, n100007, n100001, n100002\n",
            "",
            0
        )
    );
}

#[test]
fn merged_archives_the_notes_of_branches_merged_into_the_default_branch_or_gone() {
    let archive = Archive::new("archive-merged");
    archive.with_branches();
    let states = "Branches gone: branch/old-work; merged: branch/merged-work, branch/remote-work; open: branch/busy-work, branch/fresh-work, branch/main, branch/open-work\n";
    let dry = archive.garden(&["--merged", "--tag", "plan", "--dry-run"]);
    assert_eq!(
        said(&dry),
        (
            format!("{states}Would move 1 note to Done:\n  n100001  Plant list  (from Beds)\nAlready there: n100004\n").as_str(),
            "",
            0
        )
    );
    let moved = archive.garden(&["--merged"]);
    assert_eq!(
        said(&moved),
        (
            format!("{states}Moved 3 notes to Done:\n  n100003  Old notes from the shed, no title.  (from no section)\n  n100001  Plant list  (from Beds)\n  n100006  Remote  (from Beds)\nAlready there: n100004\n").as_str(),
            "",
            0
        )
    );
    let again = archive.garden(&["--merged", "--json"]).ok().json();
    assert_eq!(again["moved"], json!([]));
    assert_eq!(
        again["skipped"],
        json!(["n100004", "n100003", "n100001", "n100006"])
    );
    assert_eq!(
        again["branches"],
        json!([
            {"tag": "branch/busy-work", "state": "open"},
            {"tag": "branch/fresh-work", "state": "open"},
            {"tag": "branch/main", "state": "open"},
            {"tag": "branch/merged-work", "state": "merged"},
            {"tag": "branch/old-work", "state": "gone"},
            {"tag": "branch/open-work", "state": "open"},
            {"tag": "branch/remote-work", "state": "merged"}
        ])
    );
}

#[test]
fn here_archives_the_notes_of_the_branch_checked_out() {
    let archive = Archive::new("archive-here");
    archive.with_branches();
    git(
        &archive.scratch,
        &["-C", REPOSITORY, "switch", "--quiet", "open-work"],
    );
    let here = wb_at(
        &archive.scratch,
        &archive.repository(),
        &["--board", "garden", "archive", "--here", "--tag", "plan"],
    );
    assert_eq!(
        said(&here),
        (
            "Moved 1 note to Done:\n  n100002  Seed order  (from Beds / Spring)\n",
            "",
            0
        )
    );
    let busy = archive.scratch.path().join(WORKTREE);
    let there = wb_at(
        &archive.scratch,
        &busy,
        &["--board", "garden", "archive", "--here", "--dry-run"],
    );
    assert_eq!(
        said(&there),
        (
            "Would move 1 note to Done:\n  n100005  Fresh  (from Beds)\n",
            "",
            0
        )
    );
}
