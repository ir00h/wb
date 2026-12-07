mod common;

use std::fs;

use common::{Run, Scratch};
use serde_json::{Value, json};

fn seeded(name: &str) -> Scratch {
    let scratch = Scratch::new(name);
    scratch.wb(&["board", "add", "Garden"]).ok();
    scratch.wb(&["board", "add", "Kitchen"]).ok();
    let garden = scratch.workspace().join("garden");
    fs::write(
        garden.join("board.config.json"),
        json!({"version": 1, "sections": [{"id": "sbeds01", "name": "Beds"}, {"id": "sshed01", "name": "Shed"}]})
            .to_string(),
    )
    .expect("the config");
    for (file, front, title) in [
        (
            "pile-top-n100001.md",
            "id: n100001\nsection: Beds\nstack: Pile\norder: 10",
            "Pile top",
        ),
        (
            "pile-under-n100002.md",
            "id: n100002\nsection: Beds\nstack: Pile\norder: 20",
            "Pile under",
        ),
        ("loose-n100003.md", "id: n100003\nsection: Beds", "Loose"),
        ("shed-n100004.md", "id: n100004\nsection: Shed", "Shed"),
        ("nowhere-n100005.md", "id: n100005", "Nowhere"),
    ] {
        fs::write(
            garden.join(file),
            format!("---\n{front}\n---\n\n# {title}\n"),
        )
        .expect("a note");
    }
    scratch
}

fn stack(scratch: &Scratch, args: &[&str]) -> Run {
    let mut all = vec!["--board", "garden", "note", "stack"];
    all.extend_from_slice(args);
    scratch.wb(&all)
}

fn front(scratch: &Scratch, file: &str) -> String {
    let text = scratch.read(&format!("garden/{file}"));
    text.split("---\n").nth(1).unwrap_or_default().to_owned()
}

fn places(answer: &Value) -> Vec<(String, Value, Value)> {
    answer["notes"]
        .as_array()
        .expect("notes")
        .iter()
        .map(|note| {
            (
                note["id"].as_str().expect("an id").to_owned(),
                note["stack"].clone(),
                note["order"].clone(),
            )
        })
        .collect()
}

#[test]
fn notes_put_into_a_stack_not_ordered_by_hand_lie_newest_on_top() {
    let scratch = Scratch::new("stack-newest");
    scratch.wb(&["board", "add", "Garden"]).ok();
    let ids: Vec<String> = ["Plant list", "Seed order", "Compost"]
        .iter()
        .map(|title| {
            let added = scratch
                .wb(&[
                    "--board",
                    "garden",
                    "note",
                    "add",
                    "--title",
                    title,
                    "--section",
                    "none",
                    "--json",
                ])
                .ok()
                .json();
            added["id"].as_str().expect("an id").to_owned()
        })
        .collect();
    let stacked = stack(
        &scratch,
        &[&ids[0], &ids[1], &ids[2], "--name", " Old   pile "],
    )
    .ok();
    assert_eq!(
        stacked.stdout,
        format!(
            "Stack \"Old pile\" in no section, top first:\n  {}  Compost\n  {}  Seed order\n  {}  Plant list\n",
            ids[2], ids[1], ids[0]
        )
    );
}

#[test]
fn top_and_bottom_write_one_number_in_an_ordered_stack_and_number_it_afresh_otherwise() {
    let scratch = seeded("stack-top-bottom");
    let answer = stack(&scratch, &["n100003", "--name", "pile", "--top", "--json"])
        .ok()
        .json();
    assert_eq!(
        (
            answer["board"].clone(),
            answer["stack"].clone(),
            answer["section"].clone()
        ),
        (json!("garden"), json!("pile"), json!("Beds"))
    );
    assert_eq!(
        places(&answer),
        [
            ("n100003".to_owned(), json!("pile"), json!(-1014.0)),
            ("n100001".to_owned(), json!("Pile"), json!(10.0)),
            ("n100002".to_owned(), json!("Pile"), json!(20.0)),
        ]
    );
    assert_eq!(
        front(&scratch, "loose-n100003.md"),
        "id: n100003\nsection: Beds\nstack: pile\norder: -1014\n"
    );
    let moved = stack(&scratch, &["n100001", "--bottom", "--json"])
        .ok()
        .json();
    assert_eq!(moved["stack"], "Pile");
    assert_eq!(
        places(&moved),
        [
            ("n100003".to_owned(), json!("pile"), json!(-1014.0)),
            ("n100002".to_owned(), json!("Pile"), json!(20.0)),
            ("n100001".to_owned(), json!("Pile"), json!(1044.0)),
        ]
    );
    let by_hand = stack(&scratch, &["n100001", "--order", "15", "--json"])
        .ok()
        .json();
    assert_eq!(
        places(&by_hand)
            .into_iter()
            .map(|(id, _, order)| (id, order))
            .collect::<Vec<_>>(),
        [
            ("n100003".to_owned(), json!(-1014.0)),
            ("n100001".to_owned(), json!(15.0)),
            ("n100002".to_owned(), json!(20.0)),
        ]
    );
    let into_unordered = stack(
        &scratch,
        &[
            "n100005",
            "--name",
            "Pile",
            "--section",
            "Beds",
            "--bottom",
            "--json",
        ],
    )
    .ok()
    .json();
    assert_eq!(into_unordered["notes"][3]["id"], "n100005");
    assert_eq!(into_unordered["notes"][3]["order"], json!(1044.0));
    stack(&scratch, &["n100002", "--name", "PILE"]).ok();
    assert_eq!(
        front(&scratch, "pile-under-n100002.md"),
        "id: n100002\nsection: Beds\nstack: PILE\norder: 20\n"
    );
}

#[test]
fn section_moves_the_notes_there_first_and_create_adds_it() {
    let scratch = seeded("stack-section");
    let made = stack(
        &scratch,
        &[
            "n100003",
            "n100004",
            "--name",
            "Pots",
            "--section",
            "Shed / Corner",
            "--create",
            "--top",
        ],
    )
    .ok();
    assert_eq!(
        made.stdout,
        "Stack \"Pots\" in Shed / Corner, top first:\n  n100003  Loose\n  n100004  Shed\n"
    );
    assert_eq!(
        front(&scratch, "shed-n100004.md"),
        "id: n100004\nsection: Shed / Corner\nstack: Pots\norder: 1024\n"
    );
    let none = stack(
        &scratch,
        &["n100002", "--name", "Odd", "--section", "none", "--json"],
    )
    .ok()
    .json();
    assert_eq!(none["section"], Value::Null);
    assert_eq!(
        front(&scratch, "pile-under-n100002.md"),
        "id: n100002\nstack: Odd\n"
    );
}

#[test]
fn stack_refuses_what_it_cannot_place_and_changes_nothing() {
    let scratch = seeded("stack-refused");
    let before = scratch.fingerprint("garden");
    for (args, stderr) in [
        (&["n100003"][..], "Name the stack with --name.\n"),
        (&["n100001", "n100002"][..], "Name the stack with --name.\n"),
        (&["n100003", "--name", "  "][..], "A stack needs a name.\n"),
        (
            &["n100001", "n100002", "--name", "Pile", "--order", "3"][..],
            "--order places one note; give --top or --bottom for several.\n",
        ),
        (
            &["n100003", "n100004", "--name", "Mixed"][..],
            "N100003 and n100004 are in different sections, and a stack lies in one; pass --section to move them there first.\n",
        ),
        (
            &["n100003", "--name", "Pile", "--section", "Attic"][..],
            "There is no section \"Attic\" on this board (pass --create to add it); sections: Beds; Shed.\n",
        ),
        (
            &["n100009", "--name", "Pile"][..],
            "There is no note n100009 on board garden; `wb note list` shows the notes there are.\n",
        ),
    ] {
        let run = stack(&scratch, args);
        assert_eq!((run.stderr.as_str(), run.code), (stderr, 1), "{args:?}");
    }
    let soup = scratch
        .wb(&[
            "--board", "kitchen", "note", "add", "--title", "Soup", "--json",
        ])
        .ok()
        .json();
    let soup = format!("kitchen#{}", soup["id"].as_str().expect("an id"));
    let across = stack(&scratch, &["n100001", &soup, "--name", "Pile"]);
    assert_eq!(
        (across.stderr.as_str(), across.code),
        (
            format!("The notes of a stack are on one board; {soup} is on board kitchen.\n")
                .as_str(),
            1
        )
    );
    for clash in [
        &["--top", "--bottom"][..],
        &["--top", "--order", "1"],
        &["--create"],
    ] {
        let mut args = vec!["n100001"];
        args.extend_from_slice(clash);
        assert_eq!(stack(&scratch, &args).code, 2, "{clash:?}");
    }
    assert_eq!(scratch.fingerprint("garden"), before);
}
