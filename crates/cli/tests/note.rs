mod common;

use std::fs;

use common::{Garden, text_of};
use serde_json::{Value, json};

const PLANT: &str = "nPLANT0";
const WATER: &str = "nWATER0";
const EMPTY: &str = "nEMPTY0";

fn added_json(id: &str, file: &str, section: &Value, tags: &[&str]) -> String {
    serde_json::to_string_pretty(&json!({
        "id": id,
        "path": format!("<tmp>/ws/garden/{file}"),
        "board": "garden",
        "section": section,
        "stack": null,
        "order": null,
        "tags": tags,
    }))
    .expect("JSON")
        + "\n"
}

#[test]
fn note_add_prints_the_id_and_file() {
    let garden = Garden::new("note-add");
    let run = garden
        .wb(&[
            "note",
            "add",
            "--title",
            "Plant list",
            "--section",
            "Beds",
            "--tag",
            "plan",
            "--body",
            "Tomatoes, basil and beans.",
        ])
        .ok();
    let id = run.stdout.lines().next().expect("an id").to_owned();
    assert_eq!(
        garden.normalise(&run.stdout, &[(PLANT, &id)]),
        "nPLANT0\n<tmp>/ws/garden/plant-list-nPLANT0.md\n"
    );
    assert_eq!(
        garden.scratch.read(&format!("garden/plant-list-{id}.md")),
        format!(
            "---\nid: {id}\nsection: Beds\ntags: [plan]\n---\n\n# Plant list\n\nTomatoes, basil and beans.\n"
        )
    );
}

#[test]
fn note_add_prints_json_with_the_resolved_section_and_clean_tags() {
    let garden = Garden::new("note-add-json");
    let run = garden
        .wb(&[
            "note",
            "add",
            "--title",
            "Watering plan",
            "--section",
            "Beds / Spring",
            "--tag",
            "plan",
            "--tag",
            "Watering",
            "--body",
            "Water at dawn.",
            "--json",
        ])
        .ok();
    let id = text_of(&run.json(), "id");
    assert_eq!(
        garden.normalise(&run.stdout, &[(WATER, &id)]),
        added_json(
            WATER,
            "watering-plan-nWATER0.md",
            &json!("Beds / Spring"),
            &["plan", "watering"]
        )
    );
    let by_id = garden
        .wb(&[
            "note",
            "add",
            "--title",
            "By id",
            "--section",
            &garden.beds,
            "--body",
            "x",
            "--json",
        ])
        .ok();
    assert_eq!(by_id.json()["section"], "Beds");
}

#[test]
fn note_add_reads_the_body_from_stdin_or_a_file() {
    let garden = Garden::new("note-add-body");
    let stdin = garden
        .wb_with_stdin(
            &["note", "add", "--section", "seed trays", "--json"],
            "# Seed order\n\nOrder seeds before March.",
        )
        .ok();
    let id = text_of(&stdin.json(), "id");
    assert_eq!(
        garden.normalise(&stdin.stdout, &[("nSEEDS0", &id)]),
        added_json(
            "nSEEDS0",
            "seed-order-nSEEDS0.md",
            &json!("Seed trays"),
            &[]
        )
    );
    assert_eq!(
        garden.scratch.read(&format!("garden/seed-order-{id}.md")),
        format!(
            "---\nid: {id}\nsection: Seed trays\n---\n\n# Seed order\n\nOrder seeds before March.\n"
        )
    );

    let dash = garden
        .wb_with_stdin(
            &[
                "note",
                "add",
                "--title",
                "Compost",
                "--file",
                "-",
                "--section",
                "none",
                "--json",
            ],
            "From stdin via --file -.",
        )
        .ok();
    let dash_id = text_of(&dash.json(), "id");
    assert_eq!(dash.json()["section"], Value::Null);
    assert!(
        garden
            .scratch
            .read(&format!("garden/compost-{dash_id}.md"))
            .ends_with("# Compost\n\nFrom stdin via --file -.\n")
    );

    let body = garden.scratch.path().join("body.md");
    fs::write(&body, "Body read from a file.").expect("body file");
    let file = garden
        .wb(&[
            "note",
            "add",
            "--title",
            "Mulch",
            "--file",
            &body.display().to_string(),
            "--json",
        ])
        .ok();
    let file_id = text_of(&file.json(), "id");
    assert!(
        garden
            .scratch
            .read(&format!("garden/mulch-{file_id}.md"))
            .ends_with("# Mulch\n\nBody read from a file.\n")
    );

    let missing = garden.wb(&["note", "add", "--title", "Mulch", "--file", "nope.md"]);
    assert_eq!(
        (missing.code, missing.stderr.as_str()),
        (
            1,
            "Could not read nope.md: No such file or directory (os error 2).\n"
        )
    );
    let both = garden.wb(&[
        "note", "add", "--title", "X", "--body", "a", "--file", "nope.md",
    ]);
    assert_eq!(both.code, 2);
    assert!(
        both.stderr
            .starts_with("error: the argument '--body <BODY>' cannot be used with '--file <PATH>'"),
        "{}",
        both.stderr
    );
}

#[test]
fn note_add_keeps_where_the_note_came_from() {
    let garden = Garden::new("note-add-source");
    let id = garden.add_note(&[
        "--title",
        "Watering plan",
        "--section",
        "Beds / Spring",
        "--tag",
        "plan",
        "--source",
        "garden diary",
        "--body",
        "Water at dawn.",
    ]);
    assert_eq!(
        garden
            .scratch
            .read(&format!("garden/watering-plan-{id}.md")),
        format!(
            "---\nid: {id}\nsection: Beds / Spring\ntags: [plan]\nsource: garden diary\n---\n\n# Watering plan\n\nWater at dawn.\n"
        )
    );
    let text = garden.wb(&["note", "show", &id]).ok();
    assert!(
        text.stdout.contains("\nsource:   garden diary\n"),
        "{}",
        text.stdout
    );
    let json = garden.wb(&["note", "show", &id, "--json"]).ok().json();
    assert_eq!(json["source"], "garden diary");
}

#[test]
fn note_add_refuses_a_tag_that_is_not_well_formed_and_writes_nothing() {
    let garden = Garden::new("note-add-bad-tag");
    let before = garden.scratch.tree();
    let run = garden.wb(&[
        "note", "add", "--title", "Bad", "--tag", "plan", "--tag", "Plan!", "--body", "x",
    ]);
    assert_eq!(run.code, 1);
    assert_eq!(run.stdout, "");
    assert_eq!(
        run.stderr,
        "\"Plan!\" is not a well-formed tag: use lowercase words joined by -, with / for a namespace, like plan or ticket/abc-12.\n"
    );
    assert_eq!(garden.scratch.tree(), before);
}

#[test]
fn note_list_refuses_a_tag_that_is_not_well_formed() {
    let garden = Garden::new("note-list-bad-tag");
    garden.add_note(&["--title", "Plant list", "--tag", "plan"]);
    for args in [
        &["note", "list", "--tag", "plan", "--tag", "Plan!"][..],
        &["note", "list", "--tag", "Plan!", "--json"],
    ] {
        let run = garden.wb(args);
        assert_eq!(
            (run.code, run.stdout.as_str(), run.stderr.as_str()),
            (
                1,
                "",
                "\"Plan!\" is not a well-formed tag: use lowercase words joined by -, with / for a namespace, like plan or ticket/abc-12.\n"
            ),
            "{args:?}"
        );
    }
}

#[test]
fn note_add_with_nothing_writes_an_empty_note() {
    let garden = Garden::new("note-add-empty");
    let run = garden.wb(&["note", "add", "--json"]).ok();
    let id = text_of(&run.json(), "id");
    assert_eq!(
        garden.normalise(&run.stdout, &[(EMPTY, &id)]),
        added_json(EMPTY, "note-nEMPTY0.md", &Value::Null, &[])
    );
    assert_eq!(
        garden.scratch.read(&format!("garden/note-{id}.md")),
        format!("---\nid: {id}\n---\n\n")
    );
    let blank = garden
        .wb_with_stdin(&["note", "add", "--title", "Blank", "--json"], "   ")
        .ok();
    let blank_id = text_of(&blank.json(), "id");
    assert_eq!(
        garden.scratch.read(&format!("garden/blank-{blank_id}.md")),
        format!("---\nid: {blank_id}\n---\n\n# Blank\n")
    );
}

#[test]
fn note_add_goes_to_the_default_section_or_to_none_and_refuses_a_missing_one() {
    let garden = Garden::new("note-add-sections");
    let missing = garden.wb(&[
        "note",
        "add",
        "--title",
        "Roses",
        "--section",
        "Shed",
        "--body",
        "x",
    ]);
    assert_eq!(
        (missing.code, missing.stderr.as_str()),
        (
            1,
            "There is no section \"Shed\" on this board (pass --create to add it); sections: Beds; Beds / Spring; Beds / Spring / Herbs; Seed trays.\n"
        )
    );
    let loose = garden
        .wb(&["note", "add", "--title", "Loose", "--body", "x", "--json"])
        .ok();
    assert_eq!(loose.json()["section"], Value::Null);

    garden.set_default_section(&garden.beds);
    let edging = garden
        .wb(&["note", "add", "--title", "Edging", "--body", "x", "--json"])
        .ok();
    assert_eq!(edging.json()["section"], "Beds");
    let none = garden
        .wb(&[
            "note",
            "add",
            "--title",
            "Compost",
            "--section",
            "None",
            "--json",
        ])
        .ok();
    assert_eq!(none.json()["section"], Value::Null);
    let compost = text_of(&none.json(), "id");
    assert_eq!(
        garden.scratch.read(&format!("garden/compost-{compost}.md")),
        format!("---\nid: {compost}\n---\n\n# Compost\n")
    );
    let notes = garden.wb(&["note", "list", "--json"]).ok().json();
    assert_eq!(notes.as_array().map(Vec::len), Some(3));
}

fn plant_list(garden: &Garden) -> String {
    garden.add_note(&[
        "--title",
        "Plant list",
        "--section",
        "Beds",
        "--tag",
        "plan",
        "--body",
        "Tomatoes, basil and beans.",
    ])
}

#[test]
fn note_show_prints_the_note() {
    let garden = Garden::new("note-show");
    let id = plant_list(&garden);
    let text = garden.wb(&["note", "show", &id]).ok();
    assert_eq!(
        garden.normalise(&text.stdout, &[(PLANT, &id)]),
        "nPLANT0  Plant list
board:    garden
file:     <tmp>/ws/garden/plant-list-nPLANT0.md
section:  Beds
tags:     plan

Tomatoes, basil and beans.

Backlinks: none
"
    );
    let json = garden.wb(&["note", "show", &id, "--json"]).ok();
    let created = json.json()["created"].as_f64().expect("a time of creation");
    assert_eq!(
        garden
            .normalise(&json.stdout, &[(PLANT, &id)])
            .replace(&format!("{created:?}"), "<created>"),
        "{
  \"version\": \"v1\",
  \"head\": \"v1\",
  \"created\": <created>,
  \"stack\": null,
  \"order\": null,
  \"id\": \"nPLANT0\",
  \"board\": \"garden\",
  \"path\": \"<tmp>/ws/garden/plant-list-nPLANT0.md\",
  \"title\": \"Plant list\",
  \"body\": \"Tomatoes, basil and beans.\",
  \"section\": \"Beds\",
  \"tags\": [
    \"plan\"
  ],
  \"source\": \"\",
  \"kind\": null,
  \"opens\": null,
  \"extra\": {},
  \"links\": [],
  \"backlinks\": [],
  \"attachments\": []
}
"
    );
}

#[test]
fn note_show_prints_the_kind_of_a_note_and_the_board_it_opens() {
    let garden = Garden::new("note-show-kind");
    fs::write(
        garden.scratch.workspace().join("garden/shed-nshed01.md"),
        "---\nid: nshed01\nkind: board\nboard: garden/shed\n---\n\n# Shed\n",
    )
    .expect("note written");
    let text = garden.wb(&["note", "show", "nshed01"]).ok();
    assert_eq!(
        garden.normalise(&text.stdout, &[]),
        "nshed01  Shed
board:    garden
file:     <tmp>/ws/garden/shed-nshed01.md
section:  -
tags:     -
kind:     board
opens:    garden/shed

Backlinks: none
"
    );
    let json = garden
        .wb(&["note", "show", "nshed01", "--json"])
        .ok()
        .json();
    assert_eq!(
        (&json["kind"], &json["opens"]),
        (&json!("board"), &json!("garden/shed"))
    );
}

#[test]
fn a_note_is_named_by_the_last_hash_in_board_hash_id() {
    let garden = Garden::new("note-hash");
    let id = plant_list(&garden);
    let run = garden.wb(&["note", "show", &format!("garden#beds#{id}")]);
    assert_eq!(
        (run.code, run.stderr.as_str()),
        (
            1,
            "\"garden#beds\" is not a board id; ids are folder paths like kitchen/recipes; boards: garden.\n"
        )
    );
}

#[test]
fn note_show_of_an_untitled_note_and_of_a_missing_one() {
    let garden = Garden::new("note-show-empty");
    let id = garden.add_note(&[]);
    let text = garden.wb(&["note", "show", &id]).ok();
    assert_eq!(
        garden.normalise(&text.stdout, &[(EMPTY, &id)]),
        "nEMPTY0  (no title)
board:    garden
file:     <tmp>/ws/garden/note-nEMPTY0.md
section:  -
tags:     -

Backlinks: none
"
    );
    for missing in ["n99", "not an id"] {
        let run = garden.wb(&["note", "show", missing]);
        assert_eq!(
            (run.code, run.stderr),
            (
                1,
                format!(
                    "There is no note {missing} on board garden; `wb note list` shows the notes there are.\n"
                )
            )
        );
    }
    let other = garden
        .scratch
        .wb(&["note", "show", &format!("garden#{id}"), "--json"])
        .ok();
    assert_eq!(other.json()["id"], id.as_str());
}

#[test]
fn note_list_sorts_by_section_then_title_and_filters() {
    let garden = Garden::new("note-list");
    let empty = garden.wb(&["note", "list"]).ok();
    assert_eq!(empty.stdout, "No notes.\n");
    assert_eq!(garden.wb(&["note", "list", "--json"]).ok().stdout, "[]\n");

    let plant = plant_list(&garden);
    let water = garden.add_note(&[
        "--title",
        "Watering plan",
        "--section",
        "Beds / Spring",
        "--tag",
        "plan",
        "--tag",
        "watering",
    ]);
    let untitled = garden.add_note(&[]);
    let loose = garden.add_note(&["--title", "Loose"]);
    let edging = garden.add_note(&["--title", "edging", "--section", "beds"]);
    let seeds = garden.add_note(&["--title", "Seed order", "--section", "Seed trays"]);
    let ids = [
        (PLANT, plant.as_str()),
        (WATER, water.as_str()),
        (EMPTY, untitled.as_str()),
        ("nLOOSE0", loose.as_str()),
        ("nEDGE00", edging.as_str()),
        ("nSEEDS0", seeds.as_str()),
    ];
    let list = |args: &[&str]| {
        let mut all = vec!["note", "list"];
        all.extend_from_slice(args);
        garden.normalise(&garden.wb(&all).ok().stdout, &ids)
    };
    assert_eq!(
        list(&[]),
        "ID       TITLE          SECTION        TAGS
nEMPTY0                 -              -
nLOOSE0  Loose          -              -
nEDGE00  edging         Beds           -
nPLANT0  Plant list     Beds           plan
nWATER0  Watering plan  Beds / Spring  plan, watering
nSEEDS0  Seed order     Seed trays     -
"
    );
    assert_eq!(
        list(&["--section", "Beds"]),
        "ID       TITLE          SECTION        TAGS
nEDGE00  edging         Beds           -
nPLANT0  Plant list     Beds           plan
nWATER0  Watering plan  Beds / Spring  plan, watering
"
    );
    assert_eq!(
        list(&["--section", "Beds", "--exact"]),
        "ID       TITLE       SECTION  TAGS
nEDGE00  edging      Beds     -
nPLANT0  Plant list  Beds     plan
"
    );
    assert_eq!(
        list(&["--tag", "plan", "--tag", "Watering"]),
        "ID       TITLE          SECTION        TAGS
nWATER0  Watering plan  Beds / Spring  plan, watering
"
    );
    let json = garden
        .wb(&["note", "list", "--section", &garden.trays, "--json"])
        .ok();
    assert_eq!(
        garden.normalise(&json.stdout, &ids),
        "[
  {
    \"id\": \"nSEEDS0\",
    \"title\": \"Seed order\",
    \"section\": \"Seed trays\",
    \"stack\": null,
    \"order\": null,
    \"tags\": [],
    \"path\": \"<tmp>/ws/garden/seed-order-nSEEDS0.md\"
  }
]
"
    );
    let exact = garden.wb(&["note", "list", "--exact"]);
    assert_eq!(exact.code, 2);
    let missing = garden.wb(&["note", "list", "--section", "Shed2"]);
    assert_eq!(
        (missing.code, missing.stderr.as_str()),
        (
            1,
            "There is no section \"Shed2\" on this board; sections: Beds; Beds / Spring; Beds / Spring / Herbs; Seed trays.\n"
        )
    );
}

#[test]
fn note_list_labels_an_untitled_note_by_its_body_and_leaves_out_rules() {
    let garden = Garden::new("note-list-label");
    let long = "word ".repeat(20);
    let id = garden.add_note(&["--body", &long]);
    let rules = garden.scratch.workspace().join("garden/rules-nrules01.md");
    fs::write(
        &rules,
        "---\nid: nrules01\nkind: rules\n---\n\n# Rules\n\nBe kind.\n",
    )
    .expect("rules");
    let rows = garden.wb(&["note", "list", "--json"]).ok().json();
    assert_eq!(rows.as_array().map(Vec::len), Some(1));
    assert_eq!(rows[0]["id"], id.as_str());
    assert_eq!(
        rows[0]["title"],
        "word word word word word word word word word word word word…"
    );
    let all = garden
        .wb(&["note", "list", "--rules", "--json"])
        .ok()
        .json();
    assert_eq!(all.as_array().map(Vec::len), Some(2));
    let shown = garden.wb(&["board", "show", "--json"]).ok().json();
    assert_eq!(shown["rules"]["id"], "nrules01");
    assert_eq!(
        (shown["notes"].clone(), shown["unsectioned"].clone()),
        (json!(2), json!(1))
    );
}

#[test]
fn note_edit_changes_the_title_body_and_file_name() {
    let garden = Garden::new("note-edit");
    let id = plant_list(&garden);
    let ids = [(PLANT, id.as_str())];
    let title = garden
        .wb(&["note", "edit", &id, "--title", "Plant list, spring"])
        .ok();
    assert_eq!(
        garden.normalise(&title.stdout, &ids),
        "Changed nPLANT0: <tmp>/ws/garden/plant-list-spring-nPLANT0.md\n"
    );
    let body = garden
        .wb(&[
            "note",
            "edit",
            &id,
            "--body",
            "Tomatoes and beans.",
            "--json",
        ])
        .ok();
    assert_eq!(
        garden.normalise(&body.stdout, &ids),
        "{\n  \"id\": \"nPLANT0\",\n  \"path\": \"<tmp>/ws/garden/plant-list-spring-nPLANT0.md\",\n  \"title\": \"Plant list, spring\"\n}\n"
    );
    let append = garden
        .wb_with_stdin(&["note", "edit", &id, "--append"], "Add peas.")
        .ok();
    assert_eq!(
        garden.normalise(&append.stdout, &ids),
        "Changed nPLANT0: <tmp>/ws/garden/plant-list-spring-nPLANT0.md\n"
    );
    let heading = garden
        .wb(&["note", "edit", &id, "--append", "--body", "# Later\nText."])
        .ok();
    assert_eq!(heading.code, 0);
    let files: Vec<String> = garden
        .scratch
        .tree()
        .into_keys()
        .filter(|name| name.contains(&id) && !name.contains("/.locks/"))
        .collect();
    let (history, files): (Vec<String>, Vec<String>) = files
        .into_iter()
        .partition(|name| name.starts_with(&format!("garden/.history/{id}/")));
    assert_eq!(files, [format!("garden/plant-list-spring-{id}.md")]);
    for kept in [
        "a1518e169b0fd828d1d62af820ba18b845ebe211ed906997311d6e052b86cfc5",
        "ddc494fd35a8fa99b404b251eeb8d1f5946af4aff8212b0d4d53315ae63b1477",
        "dbb2567ee0b13e2c3bed7e03520b696810f4f754a805df65d74f54b09453c54b",
        "ab9931a73c7d0d857886c810ef47a28063fe3cc1bb0334215f26da7d35deea0a",
    ] {
        assert!(
            history.contains(&format!("garden/.history/{id}/objects/{kept}.md")),
            "no version named {kept} in {history:?}"
        );
    }
    assert_eq!(history.len(), 7, "{history:?}");
    assert_eq!(
        garden.scratch.read(&files[0]),
        format!(
            "---\nid: {id}\nsection: Beds\ntags: [plan]\n---\n\n# Plant list, spring\n\nTomatoes and beans.\n\nAdd peas.\n\n# Later\nText.\n"
        )
    );
    let shown = garden.wb(&["note", "show", &id]).ok();
    assert_eq!(
        garden.normalise(&shown.stdout, &ids),
        "nPLANT0  Plant list, spring
board:    garden
file:     <tmp>/ws/garden/plant-list-spring-nPLANT0.md
section:  Beds
tags:     plan

Tomatoes and beans.

Add peas.

# Later
Text.

Backlinks: none
"
    );
}

#[test]
fn note_edit_with_a_title_takes_the_body_only_from_body_or_file() {
    let garden = Garden::new("note-edit-title-piped");
    let id = plant_list(&garden);
    let shown = || {
        let note = garden.wb(&["note", "show", &id, "--json"]).ok().json();
        (text_of(&note, "title"), text_of(&note, "body"))
    };

    garden
        .wb_with_stdin(
            &["note", "edit", &id, "--title", "Plant list, spring"],
            "piped",
        )
        .ok();
    assert_eq!(
        shown(),
        (
            "Plant list, spring".to_owned(),
            "Tomatoes, basil and beans.".to_owned()
        ),
        "a title change replaced the body with the text on stdin"
    );

    garden
        .wb_with_stdin(
            &[
                "note",
                "edit",
                &id,
                "--title",
                "Plant list, summer",
                "--file",
                "-",
            ],
            "From stdin.",
        )
        .ok();
    assert_eq!(
        shown(),
        ("Plant list, summer".to_owned(), "From stdin.".to_owned())
    );

    garden
        .wb_with_stdin(&["note", "edit", &id], "Piped body.")
        .ok();
    assert_eq!(
        shown(),
        ("Plant list, summer".to_owned(), "Piped body.".to_owned())
    );
}

#[test]
fn note_edit_appending_with_a_title_takes_the_text_from_stdin() {
    let garden = Garden::new("note-edit-title-append");
    let id = plant_list(&garden);
    garden
        .wb_with_stdin(
            &[
                "note",
                "edit",
                &id,
                "--title",
                "Plant list, spring",
                "--append",
            ],
            "Add peas.",
        )
        .ok();
    let note = garden.wb(&["note", "show", &id, "--json"]).ok().json();
    assert_eq!(
        (text_of(&note, "title"), text_of(&note, "body")),
        (
            "Plant list, spring".to_owned(),
            "Tomatoes, basil and beans.\n\nAdd peas.".to_owned()
        ),
        "an append with a title dropped the text on stdin"
    );
}

#[test]
fn note_edit_appending_without_text_names_what_is_missing_and_changes_nothing() {
    let garden = Garden::new("note-edit-append-nothing");
    let id = plant_list(&garden);
    let before = garden.scratch.fingerprint("garden");
    let nothing_to_change =
        "Nothing to change: pass --title, or text with --body, --file or on stdin.\n";
    let append_needs_text = "--append needs text, with --body, --file or on stdin.\n";
    let append = vec!["note", "edit", id.as_str(), "--append"];
    let retitle = vec![
        "note",
        "edit",
        id.as_str(),
        "--title",
        "Seed order",
        "--append",
    ];
    for (args, stdin, refusal) in [
        (&append, None, nothing_to_change),
        (&append, Some(""), nothing_to_change),
        (&append, Some("  \n"), nothing_to_change),
        (&retitle, None, append_needs_text),
        (&retitle, Some(""), append_needs_text),
        (&retitle, Some("  \n"), append_needs_text),
    ] {
        let run = match stdin {
            Some(text) => garden.wb_with_stdin(args, text),
            None => garden.wb(args),
        };
        assert_eq!(
            (run.code, run.stdout.as_str(), run.stderr.as_str()),
            (1, "", refusal),
            "{args:?} with stdin {stdin:?}"
        );
    }
    assert_eq!(garden.scratch.fingerprint("garden"), before);
}

#[test]
fn note_edit_appending_empty_text_keeps_the_body() {
    let garden = Garden::new("note-edit-append-empty");
    let id = plant_list(&garden);
    let ids = [(PLANT, id.as_str())];
    let body = |garden: &Garden| {
        text_of(
            &garden.wb(&["note", "show", &id, "--json"]).ok().json(),
            "body",
        )
    };
    let original = body(&garden);
    for (args, stdin, file) in [
        (vec!["--append", "--body", ""], None, "plant-list"),
        (vec!["--append", "--file", "-"], Some(""), "plant-list"),
        (
            vec!["--title", "Seed order", "--append", "--body", ""],
            None,
            "seed-order",
        ),
    ] {
        let mut all = vec!["note", "edit", id.as_str()];
        all.extend_from_slice(&args);
        let run = match stdin {
            Some(text) => garden.wb_with_stdin(&all, text),
            None => garden.wb(&all),
        };
        assert_eq!(
            (
                run.code,
                garden.normalise(&run.stdout, &ids),
                run.stderr.as_str()
            ),
            (
                0,
                format!("Changed nPLANT0: <tmp>/ws/garden/{file}-nPLANT0.md\n"),
                ""
            ),
            "{args:?} with stdin {stdin:?}"
        );
        assert_eq!(body(&garden), original, "{args:?} changed the body");
    }
    let note = garden.wb(&["note", "show", &id, "--json"]).ok().json();
    assert_eq!(text_of(&note, "title"), "Seed order");
}

#[test]
fn note_edit_appending_to_an_empty_note_names_its_file_after_the_text() {
    let garden = Garden::new("note-edit-empty");
    let id = garden.add_note(&[]);
    let run = garden
        .wb(&[
            "note",
            "edit",
            &id,
            "--append",
            "--body",
            "Now it has text.",
            "--json",
        ])
        .ok();
    assert_eq!(
        garden.normalise(&run.stdout, &[(EMPTY, &id)]),
        "{\n  \"id\": \"nEMPTY0\",\n  \"path\": \"<tmp>/ws/garden/now-it-has-text-nEMPTY0.md\",\n  \"title\": \"\"\n}\n"
    );
    assert!(
        !garden
            .scratch
            .workspace()
            .join(format!("garden/note-{id}.md"))
            .exists()
    );
}

#[test]
fn note_edit_refuses_nothing_to_change_and_a_missing_note() {
    let garden = Garden::new("note-edit-errors");
    let id = plant_list(&garden);
    let notes_and_config = || {
        let mut tree = garden.scratch.tree();
        tree.retain(|name, _| !name.contains("/.locks/"));
        tree
    };
    let before = notes_and_config();
    let nothing = "Nothing to change: pass --title, or text with --body, --file or on stdin.\n";
    for (args, stdin) in [
        (vec!["note", "edit", id.as_str()], None),
        (vec!["note", "edit", id.as_str()], Some("   ")),
    ] {
        let run = match stdin {
            Some(text) => garden.wb_with_stdin(&args, text),
            None => garden.wb(&args),
        };
        assert_eq!((run.code, run.stderr.as_str()), (1, nothing), "{args:?}");
    }
    let missing = garden.wb(&["note", "edit", "n99", "--title", "X"]);
    assert_eq!(
        (missing.code, missing.stderr.as_str()),
        (
            1,
            "There is no note n99 on board garden; `wb note list` shows the notes there are.\n"
        )
    );
    assert_eq!(notes_and_config(), before);
}

#[test]
fn note_edit_of_an_id_no_note_has_leaves_the_board_as_it_was() {
    let garden = Garden::new("note-edit-unknown");
    let id = plant_list(&garden);
    garden
        .wb(&["note", "edit", &id, "--append", "--body", "Add peas."])
        .ok();
    let before = garden.scratch.fingerprint("garden");
    assert!(
        before.0.iter().any(|entry| entry.starts_with(".locks/")),
        "{:?}",
        before.0
    );
    for unknown in ["n99", "nzzzzzz"] {
        for args in [
            vec!["note", "edit", unknown, "--title", "X"],
            vec!["note", "edit", unknown, "--append", "--body", "x"],
            vec!["note", "edit", unknown, "--body", "x"],
        ] {
            let run = garden.wb(&args);
            assert_eq!(run.code, 1, "{args:?}");
            assert_eq!(
                garden.scratch.fingerprint("garden"),
                before,
                "the edit of {unknown} changed the board folder"
            );
        }
    }
}

#[test]
fn note_edit_reaches_a_note_on_another_board() {
    let garden = Garden::new("note-edit-other");
    let id = plant_list(&garden);
    garden.scratch.wb(&["board", "add", "Kitchen"]).ok();
    let run = garden
        .scratch
        .wb(&[
            "--board",
            "kitchen",
            "note",
            "edit",
            &format!("garden#{id}"),
            "--title",
            "Plant list, spring",
        ])
        .ok();
    assert!(
        run.stdout
            .ends_with(&format!("plant-list-spring-{id}.md\n")),
        "{}",
        run.stdout
    );
}

#[test]
fn note_edit_leaves_the_board_file_alone() {
    let garden = Garden::new("note-edit-board-file");
    let id = plant_list(&garden);
    let board_file = garden.scratch.read("garden/board.json");
    garden.wb(&["note", "edit", &id, "--title", "Renamed"]).ok();
    assert_eq!(garden.scratch.read("garden/board.json"), board_file);
}

#[test]
fn twenty_processes_appending_to_one_note_all_land() {
    let garden = Garden::new("note-writers");
    let id = garden.add_note(&["--title", "Plant list"]);
    let calls: Vec<Vec<String>> = (0..20)
        .map(|number| {
            [
                "--board", "garden", "note", "edit", &id, "--append", "--body",
            ]
            .map(String::from)
            .into_iter()
            .chain([format!("line {number}")])
            .collect()
        })
        .collect();
    let refused: Vec<String> = garden
        .scratch
        .start_together(&calls)
        .into_iter()
        .filter(|run| run.code != 0)
        .map(|run| run.stderr)
        .collect();
    let body = text_of(
        &garden.wb(&["note", "show", &id, "--json"]).ok().json(),
        "body",
    );
    let lines = body
        .lines()
        .filter(|line| line.starts_with("line "))
        .count();
    assert!(
        refused.is_empty() && lines == 20,
        "{lines} of 20 lines appended by processes are in the note, {} writers failed: {refused:?}",
        refused.len()
    );
}

fn kept_anywhere(garden: &Garden, id: &str, text: &str) -> bool {
    let board = garden.scratch.workspace().join("garden");
    let mut places = vec![board.join(".trash")];
    places.push(board.join(".history").join(id).join("objects"));
    places.iter().any(|folder| {
        fs::read_dir(folder).is_ok_and(|entries| {
            entries
                .flatten()
                .any(|entry| fs::read_to_string(entry.path()).is_ok_and(|kept| kept.contains(text)))
        })
    })
}

#[test]
fn a_removal_and_an_edit_at_once_never_bring_the_note_back_or_lose_the_edit() {
    let garden = Garden::new("remove-while-editing");
    for round in 0..12 {
        let id = garden.add_note(&["--title", "Plant list", "--body", "Tomatoes."]);
        let text = format!("Kept text {round}.");
        let edit: Vec<String> = ["--board", "garden", "note", "edit", &id, "--title"]
            .map(String::from)
            .into_iter()
            .chain([
                format!("Renamed {round}"),
                "--append".to_owned(),
                "--body".to_owned(),
                text.clone(),
            ])
            .collect();
        let remove: Vec<String> = ["--board", "garden", "note", "rm", &id]
            .map(String::from)
            .into();
        let runs = garden.scratch.start_together(&[edit, remove]);
        let (edited, removed) = (&runs[0], &runs[1]);
        assert_eq!(removed.code, 0, "round {round}: {}", removed.stderr);
        let shown = garden.wb(&["note", "show", &id]);
        assert_eq!(
            shown.stderr,
            format!(
                "There is no note {id} on board garden; it is in the trash, and `wb note restore {id}` brings it back.\n"
            ),
            "round {round}: the note is on the board after its removal"
        );
        if edited.code == 0 {
            assert!(
                kept_anywhere(&garden, &id, &text),
                "round {round}: the edit landed but its text is neither in the trash nor in a version"
            );
        } else {
            assert_eq!(shown.stderr, edited.stderr, "round {round}");
        }
    }
}

const STACKED: [&str; 6] = [PLANT, "nSEEDS0", "nCOMPO0", "nHERBS0", "nPEAS00", "nBEANS0"];

fn stacked_garden(name: &str) -> (Garden, Vec<String>) {
    let garden = Garden::new(name);
    let notes: [&[&str]; 6] = [
        &[
            "--title",
            "Plant list",
            "--section",
            "Beds",
            "--stack",
            "Pile",
            "--tag",
            "plan",
        ],
        &[
            "--title",
            "Seed order",
            "--section",
            "Beds",
            "--stack",
            "Pile",
            "--order",
            "512",
        ],
        &["--title", "Compost", "--section", "Beds"],
        &["--title", "Herbs", "--section", "none", "--stack", "Loose"],
        &[
            "--title",
            "Peas",
            "--section",
            "Beds",
            "--stack",
            "Other pile",
            "--order",
            "2.5",
        ],
        &[
            "--title",
            "Bean poles",
            "--section",
            "Beds",
            "--stack",
            "Pile",
        ],
    ];
    let ids = notes
        .iter()
        .map(|args| {
            let id = garden.add_note(args);
            std::thread::sleep(std::time::Duration::from_millis(5));
            id
        })
        .collect();
    (garden, ids)
}

fn named(ids: &[String]) -> Vec<(&'static str, &str)> {
    STACKED
        .into_iter()
        .zip(ids.iter().map(String::as_str))
        .collect()
}

#[test]
fn note_list_states_the_stack_and_order_of_a_note_and_puts_a_stack_top_first() {
    let (garden, ids) = stacked_garden("note-list-stack");
    let out = |args: &[&str]| garden.normalise(&garden.wb(args).ok().stdout, &named(&ids));
    assert_eq!(
        out(&["note", "list"]),
        "ID       TITLE       SECTION  STACK       TAGS
nHERBS0  Herbs       -        Loose       -
nCOMPO0  Compost     Beds     -           -
nPEAS00  Peas        Beds     Other pile  -
nSEEDS0  Seed order  Beds     Pile        -
nBEANS0  Bean poles  Beds     Pile        -
nPLANT0  Plant list  Beds     Pile        plan
"
    );
    let listed: Vec<Value> = serde_json::from_str(&out(&["note", "list", "--json"])).expect("JSON");
    let placed: Vec<(String, Value, Value)> = listed
        .iter()
        .map(|note| {
            (
                text_of(note, "id"),
                note["stack"].clone(),
                note["order"].clone(),
            )
        })
        .collect();
    assert_eq!(
        placed,
        [
            ("nHERBS0", json!("Loose"), Value::Null),
            ("nCOMPO0", Value::Null, Value::Null),
            ("nPEAS00", json!("Other pile"), json!(2.5)),
            ("nSEEDS0", json!("Pile"), json!(512.0)),
            ("nBEANS0", json!("Pile"), Value::Null),
            ("nPLANT0", json!("Pile"), Value::Null),
        ]
        .map(|(id, stack, order)| (id.to_owned(), stack, order))
    );
}

#[test]
fn note_show_states_the_stack_and_order_of_a_note() {
    let (garden, ids) = stacked_garden("note-show-stack");
    let peas = &ids[4];
    assert_eq!(
        garden.normalise(
            &garden.wb(&["note", "show", peas]).ok().stdout,
            &named(&ids)
        ),
        "nPEAS00  Peas
board:    garden
file:     <tmp>/ws/garden/peas-nPEAS00.md
section:  Beds
stack:    Other pile
tags:     -

Backlinks: none
"
    );
    let shown = garden.wb(&["note", "show", peas, "--json"]).ok().json();
    assert_eq!(
        (shown["stack"].clone(), shown["order"].clone()),
        (json!("Other pile"), json!(2.5))
    );
}

#[test]
fn a_note_of_an_unknown_kind_is_listed_with_its_kind_as_a_tag_and_written_as_it_was() {
    let garden = Garden::new("note-unknown-kind");
    let file = garden.scratch.workspace().join("garden/odd-one-nodd001.md");
    fs::write(
        &file,
        "---\nid: nodd001\nkind: idea\nsection: Beds\ntags: [plan]\n---\n\n# Odd one\n\nSome text.\n",
    )
    .expect("note written");
    let listed = garden.wb(&["note", "list", "--json"]).ok().json();
    assert_eq!(listed[0]["tags"], json!(["idea", "plan"]));
    let picked = garden
        .wb(&["note", "list", "--tag", "idea", "--json"])
        .ok()
        .json();
    assert_eq!(text_of(&picked[0], "id"), "nodd001");
    let shown = garden
        .wb(&["note", "show", "nodd001", "--json"])
        .ok()
        .json();
    assert_eq!(shown["tags"], json!(["idea", "plan"]));
    assert_eq!(shown["kind"], Value::Null);
    let board = garden.wb(&["board", "show", "--json"]).ok().json();
    assert!(
        board["tags"]
            .as_array()
            .expect("tags")
            .contains(&json!({"name": "idea", "notes": 1}))
    );
    garden
        .wb(&["note", "edit", "nodd001", "--append", "--body", "More."])
        .ok();
    assert_eq!(
        fs::read_to_string(&file).expect("note"),
        "---\nid: nodd001\nkind: idea\nsection: Beds\ntags: [plan]\n---\n\n# Odd one\n\nSome text.\n\nMore.\n"
    );
}

#[test]
fn the_kind_of_an_unknown_note_counts_as_a_tag_in_tag_list_search_and_look_alikes() {
    let garden = Garden::new("note-unknown-kind-tag");
    fs::write(
        garden
            .scratch
            .workspace()
            .join("garden/basil-pesto-nodd002.md"),
        "---\nid: nodd002\nkind: recipe\ntags: [plan]\n---\n\n# Basil pesto\n",
    )
    .expect("note written");
    let tags = garden.wb(&["tag", "list", "--json"]).ok().json();
    let recipe = tags
        .as_array()
        .expect("tags")
        .iter()
        .find(|tag| tag["name"] == json!("recipe"))
        .expect("the kind is listed as a tag");
    assert_eq!(recipe["notes"], json!(1));
    let found = garden.wb(&["search", "recipe", "--json"]).ok().json();
    assert_eq!(text_of(&found[0], "id"), "nodd002");
    assert_eq!(text_of(&found[0], "line"), "tags: recipe, plan");
    let refused = garden.wb(&["note", "add", "--title", "Soup", "--tag", "recipes"]);
    assert_eq!(refused.code, 1);
    assert!(
        refused
            .stderr
            .contains("close to the existing tag \"recipe\""),
        "{}",
        refused.stderr
    );
}
