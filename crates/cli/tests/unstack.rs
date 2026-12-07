mod common;

use std::fs;

use common::{Run, Scratch};
use serde_json::json;

fn seeded(name: &str) -> Scratch {
    let scratch = Scratch::new(name);
    scratch.wb(&["board", "add", "Garden"]).ok();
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
            "id: n100001\nsection: Beds\nstack: Pile\norder: 1",
            "Pile top",
        ),
        (
            "pile-under-n100002.md",
            "id: n100002\nsection: Beds\nstack: Pile\norder: 2",
            "Pile under",
        ),
        (
            "shed-pile-n100003.md",
            "id: n100003\nsection: Shed\nstack: pile",
            "Shed pile",
        ),
        ("loose-n100004.md", "id: n100004\nsection: Beds", "Loose"),
    ] {
        fs::write(
            garden.join(file),
            format!("---\n{front}\n---\n\n# {title}\n"),
        )
        .expect("a note");
    }
    scratch
}

fn unstack(scratch: &Scratch, args: &[&str]) -> Run {
    let mut all = vec!["--board", "garden", "note", "unstack"];
    all.extend_from_slice(args);
    scratch.wb(&all)
}

fn front(scratch: &Scratch, file: &str) -> String {
    let text = scratch.read(&format!("garden/{file}"));
    text.split("---\n").nth(1).unwrap_or_default().to_owned()
}

#[test]
fn unstack_takes_notes_out_of_their_stack_and_keeps_their_section() {
    let scratch = seeded("unstack-notes");
    let taken = unstack(&scratch, &["n100002", "garden#n100003"]);
    assert_eq!(
        (taken.stdout.as_str(), taken.code),
        ("Took 2 notes out of their stack: n100002, n100003\n", 0)
    );
    assert_eq!(
        front(&scratch, "pile-under-n100002.md"),
        "id: n100002\nsection: Beds\n"
    );
    assert_eq!(
        front(&scratch, "shed-pile-n100003.md"),
        "id: n100003\nsection: Shed\n"
    );
    assert_eq!(
        front(&scratch, "pile-top-n100001.md"),
        "id: n100001\nsection: Beds\nstack: Pile\norder: 1\n"
    );
}

#[test]
fn unstack_with_a_name_dissolves_the_stack_of_one_section() {
    let scratch = seeded("unstack-name");
    let refused = unstack(&scratch, &["--name", "Pile"]);
    assert_eq!(
        (refused.stderr.as_str(), refused.code),
        (
            "There are stacks called \"Pile\" in Beds, Shed; pass --section to say which.\n",
            1
        )
    );
    let taken = unstack(&scratch, &["--name", "PILE", "--section", "beds", "--json"]);
    assert_eq!(
        taken.ok().json(),
        json!({"board": "garden", "notes": ["n100001", "n100002"]})
    );
    assert_eq!(
        front(&scratch, "pile-top-n100001.md"),
        "id: n100001\nsection: Beds\n"
    );
    assert_eq!(
        front(&scratch, "shed-pile-n100003.md"),
        "id: n100003\nsection: Shed\nstack: pile\n"
    );
}

#[test]
fn unstack_refuses_what_lies_in_no_stack() {
    let scratch = seeded("unstack-refused");
    let before = scratch.fingerprint("garden");
    for (args, stderr) in [
        (
            &[][..],
            "Name the notes to take out, or the stack with --name.\n",
        ),
        (&["n100001", "n100004"], "N100004 lies in no stack.\n"),
        (
            &["--name", "nothing"],
            "No note lies in a stack called \"nothing\".\n",
        ),
        (
            &["--name", "pile", "--section", "none"],
            "No note lies in a stack called \"pile\".\n",
        ),
        (
            &["--name", "pile", "--section", "Nowhere"],
            "There is no section \"Nowhere\" on this board (pass --create to add it); sections: Beds; Shed.\n",
        ),
    ] {
        let run = unstack(&scratch, args);
        assert_eq!((run.stderr.as_str(), run.code), (stderr, 1), "{args:?}");
    }
    assert_eq!(scratch.fingerprint("garden"), before);
}
