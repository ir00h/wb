mod common;

use std::fs;
use std::path::Path;

use common::{Scratch, git};
use serde_json::{Value, json};

const REPOSITORY: &str = "repo";

const GARDEN: &str = r#"garden: 7 errors, 13 warnings
  error    2 sections are called "Beds" (sbeds01, sbeds02); a note naming that path reaches only the first
  error    defaultSection is smiss01, a section the board does not have
  error    n100003 names the section "Nowhere", which the board's config does not have
  warning  the tag "tomatos" is used by n100001 only; is it a misspelling?
  warning  2 notes are tagged "branch/old-work", but the linked repository has no branch old-work
  warning  the stack "pile" has notes in 2 sections: Beds / Spring (n100006); Beds (n100005, n100007); a stack lies in one, so these are separate piles. `wb note stack <ids> --name "pile" --section <path>` gathers them
  warning  n100006 is the only note in the stack "pile"; `wb note unstack n100006` makes it a card of its own
  warning  n100007 and n100005 have the same order (1) in the stack "pile", so their places are not decided; `wb note stack n100007 --top` or `--bottom` gives it one
  warning  the layout of the board has values the app ignores: arrange, view; set it again with `wb section set` or `wb board set`
  warning  the layout of section "Beds" has a value the app ignores: arrange; set it again with `wb section set` or `wb board set`
  warning  section "Beds" moves its notes on to sgone99, which the board does not have; `wb section set "Beds" --no-next` takes it away
  error    2 notes hold the board's rules (rules-n100009.md, rules-n100010.md); keep one and delete the others with `wb note rm <id> --force`
  error    2 files hold the id n100002: copy-of-seed-order.md, seed-order-n100002.md; give all but one another id
  warning  loose-thoughts.md has no usable id; the app gives it one when it next opens the board
  error    n100001 links to [[n999999]], which does not exist
  error    n100001 links to [[not an id!]], which is not an id
  warning  n100008 opens the board garden/seedlings, which does not exist
  warning  n100001 links to an attachment that cannot be opened: "files/n100001/report.pdf" does not exist
  warning  files/n100011 belongs to n100011, which is in the trash; `wb note restore n100011` brings the note back to it, or delete the folder
  warning  files/n555555 belongs to no note on the board; delete it, or move it to the note it belongs to
"#;

const KITCHEN: &str = r#"kitchen: 0 errors, 4 warnings
  warning  the board is linked to a repository but has no rules for the agents working on it; `wb rules init` writes a first version
  warning  n200001 links to an attachment that cannot be opened: the board has no files folder, so "files/n200001/recipe.pdf" does not exist
  warning  n200001 links to an attachment that cannot be opened: "files/../board.json" is not a plain path: it may not hold empty, . or .. parts
  warning  n200001 links to an attachment that cannot be opened: the board has no files folder, so "files/n200001" does not exist
"#;

const SHED: &str = "shed: 1 error, 0 warnings\n  error    <tmp>/ws/shed/board.config.json is not valid: key must be a string at line 1 column 3; nothing writes it until it is fixed\n";

const POND: &str = "pond: no problems\n";

struct Seeded {
    scratch: Scratch,
}

impl Seeded {
    fn new(name: &str) -> Seeded {
        let scratch = Scratch::new(name);
        git(
            &scratch,
            &["init", "--quiet", "--initial-branch=main", REPOSITORY],
        );
        git(
            &scratch,
            &[
                "-C",
                REPOSITORY,
                "commit",
                "--quiet",
                "--allow-empty",
                "-m",
                "start",
            ],
        );
        for branch in ["merged-work", "open-work"] {
            git(&scratch, &["-C", REPOSITORY, "branch", branch]);
        }
        let seeded = Seeded { scratch };
        seeded.seed();
        seeded
    }

    fn write(&self, relative: &str, text: &str) {
        let path = self.scratch.workspace().join(relative);
        fs::create_dir_all(path.parent().expect("a folder")).expect("the folder made");
        fs::write(path, text).expect("a file written");
    }

    fn note(&self, relative: &str, front: &str, text: &str) {
        self.write(relative, &format!("---\n{front}\n---\n\n{text}\n"));
    }

    fn board(&self, id: &str, name: &str) {
        self.write(
            &format!("{id}/board.json"),
            &json!({"version": 2, "name": name, "cards": {}, "sections": {}}).to_string(),
        );
    }

    fn seed(&self) {
        let repository = self.scratch.path().join(REPOSITORY).display().to_string();
        self.board("garden", "Garden");
        self.write(
            "garden/board.config.json",
            &json!({
                "version": 1,
                "tags": [{"name": "watering", "hue": 200}],
                "sections": [
                    {"id": "sbeds01", "name": "Beds", "layout": {"arrange": "diagonal", "columns": 3}, "next": "sgone99"},
                    {"id": "sbeds02", "name": "beds"},
                    {"id": "sdone01", "name": "Done"},
                    {"id": "sspr001", "name": "Spring", "parent": "sbeds01"}
                ],
                "defaultSection": "smiss01",
                "archiveSection": "sdone01",
                "layout": {"view": "tiles", "arrange": "spiral"},
                "repos": [repository]
            })
            .to_string(),
        );
        let seed_order = "id: n100002\nsection: Beds\ntags: [plan, watering, branch/old-work, branch/merged-work]";
        for (file, front, text) in [
            (
                "plant-list-n100001.md",
                "id: n100001\nsection: Beds\ntags: [plan, tomatos]",
                "# Plant list\n\nSee [[n100002]], [[n999999]] and [[not an id!]].\n\n[report](files/n100001/report.pdf)",
            ),
            (
                "seed-order-n100002.md",
                seed_order,
                "# Seed order\n\nBeans.",
            ),
            ("copy-of-seed-order.md", seed_order, "# Seed order again"),
            (
                "shed-n100003.md",
                "id: n100003\nsection: Nowhere\ntags: [branch/old-work]",
                "# Shed",
            ),
            (
                "archived-n100004.md",
                "id: n100004\nsection: Done\ntags: [branch/gone-long-ago]",
                "# Archived",
            ),
            (
                "pile-top-n100005.md",
                "id: n100005\nsection: Beds\nstack: Pile\norder: 1\ntags: [plan]",
                "# Pile top",
            ),
            (
                "pile-twin-n100007.md",
                "id: n100007\nsection: Beds\nstack: Pile\norder: 1\ntags: [watering]",
                "# Pile twin",
            ),
            (
                "pile-spring-n100006.md",
                "id: n100006\nsection: Beds / Spring\nstack: pile",
                "# Pile in spring",
            ),
            (
                "seedlings-n100008.md",
                "id: n100008\nkind: board\nboard: seedlings",
                "# Seedlings",
            ),
            (
                "rules-n100009.md",
                "id: n100009\nkind: rules",
                "# How we work in the garden",
            ),
            (
                "rules-n100010.md",
                "id: n100010\nkind: rules",
                "# Rules again",
            ),
            (".trash/gone-n100011.md", "id: n100011", "# Gone"),
        ] {
            self.note(&format!("garden/{file}"), front, text);
        }
        self.write("garden/loose-thoughts.md", "No front matter here.\n");
        self.write("garden/files/n555555/a.txt", "a");
        self.write("garden/files/n100011/b.txt", "b");

        self.seed_the_others(&repository);
    }

    fn seed_the_others(&self, repository: &str) {
        self.board("kitchen", "Kitchen");
        self.write(
            "kitchen/board.config.json",
            &json!({"version": 1, "repos": [repository]}).to_string(),
        );
        self.note(
            "kitchen/soup-n200001.md",
            "id: n200001\ntags: [branch/open-work, branch/merged-work, branch/main]",
            "# Soup\n\n[recipe](files/n200001/recipe.pdf) [up](files/../board.json) [odd](<./files/n200001>)",
        );

        self.board("shed", "Shed");
        self.write("shed/board.config.json", "{ not json\n");
        self.note(
            "shed/rake-n300001.md",
            "id: n300001\nsection: Tools",
            "# Rake",
        );

        self.board("pond", "Pond");
        self.note("pond/fish-n400001.md", "id: n400001\ntags: [koi]", "# Fish");
        self.note(
            "pond/frogs-n400002.md",
            "id: n400002\ntags: [koi]",
            "# Frogs\n\nSee [[n400001]] and [[garden#n100001]].",
        );
    }

    fn doctor(&self, args: &[&str]) -> (String, String, i32) {
        let mut all = vec!["doctor"];
        all.extend_from_slice(args);
        let run = self.scratch.wb(&all);
        (
            self.scratch.normalise(&run.stdout, &[]),
            run.stderr,
            run.code,
        )
    }
}

#[test]
fn doctor_reports_every_seeded_fault_of_a_board_and_nothing_else() {
    let seeded = Seeded::new("doctor-faults");
    for (board, text, code) in [
        ("garden", GARDEN, 1),
        ("kitchen", KITCHEN, 0),
        ("shed", SHED, 1),
        ("pond", POND, 0),
    ] {
        assert_eq!(
            seeded.doctor(&["--board", board]),
            (text.to_owned(), String::new(), code),
            "wb doctor on {board}"
        );
    }
}

#[test]
fn doctor_checks_every_board_and_prints_each_problem_as_json() {
    let seeded = Seeded::new("doctor-all");
    let (text, _, code) = seeded.doctor(&["--all-boards"]);
    assert_eq!((text, code), (format!("{GARDEN}{KITCHEN}{POND}{SHED}"), 1));
    let (json, _, code) = seeded.doctor(&["--all-boards", "--json"]);
    let report: Value = serde_json::from_str(&json).expect("JSON");
    assert_eq!(
        (&report["errors"], &report["warnings"], code),
        (&json!(8), &json!(17), 1)
    );
    let boards: Vec<&str> = report["boards"]
        .as_array()
        .expect("boards")
        .iter()
        .map(|board| board["board"].as_str().expect("an id"))
        .collect();
    assert_eq!(boards, ["garden", "kitchen", "pond", "shed"]);
    let garden = &report["boards"][0]["problems"];
    let kinds: Vec<&str> = garden
        .as_array()
        .expect("problems")
        .iter()
        .map(|problem| problem["kind"].as_str().expect("a kind"))
        .collect();
    assert_eq!(
        kinds,
        [
            "duplicate-sections",
            "missing-section",
            "unknown-section",
            "single-use-tag",
            "stale-branch-tag",
            "stack-across-sections",
            "stack-of-one",
            "duplicate-order",
            "unreadable-layout",
            "unreadable-layout",
            "missing-next-section",
            "duplicate-rules",
            "duplicate-id",
            "no-id",
            "broken-link",
            "broken-link",
            "missing-board",
            "missing-attachment",
            "orphan-attachments",
            "orphan-attachments"
        ]
    );
    assert_eq!(
        garden[12],
        json!({
            "level": "error",
            "kind": "duplicate-id",
            "note": "n100002",
            "file": "copy-of-seed-order.md",
            "message": "2 files hold the id n100002: copy-of-seed-order.md, seed-order-n100002.md; give all but one another id"
        })
    );
    assert_eq!(
        garden[18],
        json!({
            "level": "warning",
            "kind": "orphan-attachments",
            "note": "n100011",
            "file": "files/n100011",
            "message": "files/n100011 belongs to n100011, which is in the trash; `wb note restore n100011` brings the note back to it, or delete the folder"
        })
    );
}

#[test]
fn doctor_reads_and_never_writes() {
    let seeded = Seeded::new("doctor-reads");
    let before = seeded.scratch.fingerprint("garden");
    seeded.doctor(&["--board", "garden"]);
    assert_eq!(seeded.scratch.fingerprint("garden"), before);
    assert!(!Path::new(&seeded.scratch.workspace().join("garden/.history")).exists());
}

#[test]
fn doctor_needs_a_board() {
    let seeded = Seeded::new("doctor-no-board");
    assert_eq!(
        seeded.doctor(&[]),
        (
            String::new(),
            "No board given: pass --board <id> or set WB_BOARD, or run inside a git repository linked to a board; boards: garden, kitchen, pond, shed.\n".to_owned(),
            1
        )
    );
}
