mod common;

use common::{Garden, Scratch, text_of};

#[test]
fn section_add_prints_the_id_and_path_or_json() {
    let scratch = Scratch::new("section-add");
    scratch.wb(&["board", "add", "garden"]).ok();
    let text = scratch
        .wb(&["--board", "garden", "section", "add", "Beds"])
        .ok();
    let beds = text.stdout.lines().next().expect("an id").to_owned();
    assert_eq!(
        scratch.normalise(&text.stdout, &[("sBEDS00", &beds)]),
        "sBEDS00\nBeds\n"
    );

    let trays = scratch
        .wb(&[
            "--board",
            "garden",
            "section",
            "add",
            "Seed  trays",
            "--json",
        ])
        .ok();
    let trays_id = text_of(&trays.json(), "id");
    assert_eq!(
        scratch.normalise(&trays.stdout, &[("sTRAYS0", &trays_id)]),
        "{\n  \"id\": \"sTRAYS0\",\n  \"name\": \"Seed trays\",\n  \"path\": \"Seed trays\",\n  \"parent\": null\n}\n"
    );

    let spring = scratch
        .wb(&[
            "--board", "garden", "section", "add", "Spring", "--parent", "Beds", "--json",
        ])
        .ok();
    let spring_id = text_of(&spring.json(), "id");
    assert_eq!(
        scratch.normalise(
            &spring.stdout,
            &[("sBEDS00", &beds), ("sSPRING", &spring_id)]
        ),
        "{\n  \"id\": \"sSPRING\",\n  \"name\": \"Spring\",\n  \"path\": \"Beds / Spring\",\n  \"parent\": \"sBEDS00\"\n}\n"
    );

    let herbs = scratch
        .wb(&[
            "--board",
            "garden",
            "section",
            "add",
            "Herbs",
            "--parent",
            "beds / SPRING",
        ])
        .ok();
    assert!(
        herbs.stdout.ends_with("\nBeds / Spring / Herbs\n"),
        "{}",
        herbs.stdout
    );
    let by_id = scratch
        .wb(&[
            "--board", "garden", "section", "add", "Pots", "--parent", &trays_id, "--json",
        ])
        .ok();
    assert_eq!(by_id.json()["path"], "Seed trays / Pots");
}

#[test]
fn section_add_writes_only_the_config() {
    let garden = Garden::new("section-disk");
    let tree = garden.scratch.tree();
    assert_eq!(
        tree.keys().collect::<Vec<_>>(),
        [
            "garden/.locks/board.config.lock",
            "garden/board.config.json",
            "garden/board.json"
        ]
    );
    assert_eq!(
        garden.normalise(&tree["garden/board.config.json"], &[]),
        "{
  \"version\": 1,
  \"sections\": [
    {
      \"id\": \"sBEDS00\",
      \"name\": \"Beds\"
    },
    {
      \"id\": \"sTRAYS0\",
      \"name\": \"Seed trays\"
    },
    {
      \"id\": \"sSPRING\",
      \"name\": \"Spring\",
      \"parent\": \"sBEDS00\"
    },
    {
      \"id\": \"sHERBS0\",
      \"name\": \"Herbs\",
      \"parent\": \"sSPRING\"
    }
  ]
}
"
    );
}

#[test]
fn section_add_refuses_sibling_names_missing_parents_and_empty_names() {
    let garden = Garden::new("section-errors");
    let cases: [(&[&str], &str); 4] = [
        (
            &["section", "add", "beds"],
            "There is already a section \"Beds\" at the top level (sBEDS00); sibling sections need different names.\n",
        ),
        (
            &["section", "add", "Herbs", "--parent", "Beds / Spring"],
            "There is already a section \"Herbs\" in \"Beds / Spring\" (sHERBS0); sibling sections need different names.\n",
        ),
        (
            &["section", "add", "Roses", "--parent", "Shed"],
            "There is no section \"Shed\" on this board; sections: Beds; Beds / Spring; Beds / Spring / Herbs; Seed trays.\n",
        ),
        (&["section", "add", " "], "A section needs a name.\n"),
    ];
    for (args, message) in cases {
        let run = garden.wb(args);
        assert_eq!(run.code, 1, "{args:?}");
        assert_eq!(run.stdout, "");
        assert_eq!(garden.normalise(&run.stderr, &[]), message);
    }
    let scratch = Scratch::new("section-no-sections");
    scratch.wb(&["board", "add", "garden"]).ok();
    let run = scratch.wb(&[
        "--board", "garden", "section", "add", "Roses", "--parent", "Shed",
    ]);
    assert_eq!(
        run.stderr,
        "There is no section \"Shed\" on this board; the board has no sections yet.\n"
    );
}

#[test]
fn section_add_keeps_a_note_and_a_hue_and_refuses_a_hue_out_of_range() {
    let scratch = Scratch::new("section-note-hue");
    scratch.wb(&["board", "add", "garden"]).ok();
    let added = scratch
        .wb(&[
            "--board",
            "garden",
            "section",
            "add",
            "Seed trays",
            "--note",
            "Started indoors",
            "--hue",
            "120",
            "--json",
        ])
        .ok();
    let trays = text_of(&added.json(), "id");
    assert_eq!(
        scratch.normalise(&added.stdout, &[("sTRAYS0", &trays)]),
        "{\n  \"id\": \"sTRAYS0\",\n  \"name\": \"Seed trays\",\n  \"path\": \"Seed trays\",\n  \"parent\": null\n}\n"
    );
    let config = scratch.read("garden/board.config.json");
    assert_eq!(
        scratch.normalise(&config, &[("sTRAYS0", &trays)]),
        "{
  \"version\": 1,
  \"sections\": [
    {
      \"id\": \"sTRAYS0\",
      \"name\": \"Seed trays\",
      \"note\": \"Started indoors\",
      \"hue\": 120
    }
  ]
}
"
    );
    let rows = scratch
        .wb(&["--board", "garden", "section", "list", "--json"])
        .ok()
        .json();
    assert_eq!(rows[0]["note"], "Started indoors");
    assert_eq!(rows[0]["hue"], serde_json::json!(120.0));

    let before = scratch.tree();
    let out_of_range = scratch.wb(&[
        "--board", "garden", "section", "add", "Roses", "--hue", "400",
    ]);
    assert_eq!(out_of_range.code, 1);
    assert_eq!(out_of_range.stdout, "");
    assert_eq!(
        out_of_range.stderr,
        "A hue is a number from 0 to 360, not 400.\n"
    );
    let not_a_number = scratch.wb(&[
        "--board", "garden", "section", "add", "Roses", "--hue", "red",
    ]);
    assert_eq!(not_a_number.code, 2);
    assert_eq!(
        not_a_number.stderr,
        "error: invalid value 'red' for '--hue <HUE>': invalid float literal\n\nFor more information, try '--help'.\n"
    );
    assert_eq!(scratch.tree(), before);
}

#[test]
fn section_list_shows_the_tree_with_counts() {
    let garden = Garden::new("section-list");
    let empty = Scratch::new("section-list-empty");
    empty.wb(&["board", "add", "garden"]).ok();
    assert_eq!(
        empty
            .wb(&["--board", "garden", "section", "list"])
            .ok()
            .stdout,
        "No sections.\n"
    );
    assert_eq!(
        empty
            .wb(&["--board", "garden", "section", "list", "--json"])
            .ok()
            .stdout,
        "[]\n"
    );

    garden.add_note(&["--title", "Plant list", "--section", "Beds"]);
    garden.add_note(&["--title", "Basil", "--section", "Beds / Spring / Herbs"]);
    garden.add_note(&["--title", "Loose"]);
    let text = garden.wb(&["section", "list"]).ok();
    assert_eq!(
        garden.normalise(&text.stdout, &[]),
        "SECTION     NOTES  ID       ROLE  LAYOUT  NEXT
Beds        1      sBEDS00        -       -
  Spring    0      sSPRING        -       -
    Herbs   1      sHERBS0        -       -
Seed trays  0      sTRAYS0        -       -
"
    );
    let json = garden.wb(&["section", "list", "--json"]).ok();
    let rows = json.json();
    assert_eq!(rows.as_array().map(Vec::len), Some(4));
    assert_eq!(
        garden.normalise(&serde_json::to_string_pretty(&rows[1]).expect("JSON"), &[]),
        "{
  \"id\": \"sSPRING\",
  \"name\": \"Spring\",
  \"path\": \"Beds / Spring\",
  \"parent\": \"sBEDS00\",
  \"depth\": 1,
  \"note\": \"\",
  \"hue\": null,
  \"notes\": 0,
  \"listed\": true,
  \"default\": false,
  \"archive\": false,
  \"layout\": null,
  \"next\": null
}"
    );
    assert_eq!(rows[2]["notes"], 1);
}

#[test]
fn twenty_processes_adding_sections_all_land() {
    let scratch = Scratch::new("section-writers");
    scratch.wb(&["board", "add", "garden"]).ok();
    let calls: Vec<Vec<String>> = (0..20)
        .map(|number| {
            ["--board", "garden", "section", "add"]
                .map(String::from)
                .into_iter()
                .chain([format!("Bed {number}")])
                .collect()
        })
        .collect();
    let refused: Vec<String> = scratch
        .start_together(&calls)
        .into_iter()
        .filter(|run| run.code != 0)
        .map(|run| run.stderr)
        .collect();
    let rows = scratch
        .wb(&["--board", "garden", "section", "list", "--json"])
        .ok()
        .json();
    let count = rows.as_array().map_or(0, Vec::len);
    assert!(
        refused.is_empty() && count == 20,
        "{count} of 20 sections added by processes are in the config, {} writers failed: {refused:?}",
        refused.len()
    );
}

fn rename_in_the_config_only(garden: &Garden, id: &str, name: &str, former: &str) {
    let path = garden.scratch.workspace().join("garden/board.config.json");
    let mut config: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&path).expect("config")).expect("JSON");
    for entry in config["sections"].as_array_mut().expect("sections") {
        if entry["id"] == id {
            entry["name"] = serde_json::Value::from(name);
            entry["formerPaths"] = serde_json::json!([former]);
        }
    }
    std::fs::write(
        &path,
        serde_json::to_string_pretty(&config).expect("JSON") + "\n",
    )
    .expect("config written");
}

#[test]
fn a_note_that_names_a_former_path_is_listed_shown_and_edited_under_the_current_name() {
    let garden = Garden::new("former-path");
    let plant = garden.add_note(&["--title", "Plant list", "--section", "Beds"]);
    let basil = garden.add_note(&["--title", "Basil", "--section", "Beds / Spring"]);
    rename_in_the_config_only(&garden, &garden.beds, "Plots", "Beds");
    let ids = [("nPLANT0", plant.as_str()), ("nBASIL0", basil.as_str())];

    let list = garden.wb(&["note", "list"]).ok();
    assert_eq!(
        garden.normalise(&list.stdout, &ids),
        "ID       TITLE       SECTION         TAGS\nnPLANT0  Plant list  Plots           -\nnBASIL0  Basil       Plots / Spring  -\n"
    );
    let within = garden
        .wb(&["note", "list", "--section", "Plots", "--json"])
        .ok();
    assert_eq!(within.json().as_array().map(Vec::len), Some(2));
    let show = garden.wb(&["note", "show", &basil, "--json"]).ok();
    assert_eq!(text_of(&show.json(), "section"), "Plots / Spring");
    let sections = garden.wb(&["section", "list", "--json"]).ok().json();
    let counted: Vec<(String, u64)> = sections
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| (text_of(row, "path"), row["notes"].as_u64().unwrap_or(0)))
        .collect();
    assert_eq!(
        counted,
        [
            ("Plots".to_owned(), 1),
            ("Plots / Spring".to_owned(), 1),
            ("Plots / Spring / Herbs".to_owned(), 0),
            ("Seed trays".to_owned(), 0)
        ]
    );

    garden
        .wb(&["note", "edit", &plant, "--append", "--body", "Beans."])
        .ok();
    let file = garden
        .scratch
        .read(&format!("garden/plant-list-{plant}.md"));
    assert!(file.contains("\nsection: Plots\n"), "{file}");
}

#[test]
fn the_command_a_missing_next_section_names_gives_the_section_its_next() {
    let garden = Garden::new("next-names-set");
    let basil = garden.add_note(&["--title", "Basil", "--section", "Beds / Spring"]);
    let refused = garden.wb(&["note", "next", &basil]);
    assert_eq!(refused.code, 1);
    let named = refused
        .stderr
        .split('`')
        .nth(1)
        .expect("a command in backticks")
        .to_owned();
    assert_eq!(
        named, "wb section set \"Beds / Spring\" --next <section>",
        "{}",
        refused.stderr
    );
    garden
        .wb(&["section", "set", "Beds / Spring", "--next", "Seed trays"])
        .ok();
    let moved = garden.wb(&["note", "next", &basil]).ok();
    assert_eq!(
        moved.stdout,
        format!("Moved {basil} from Beds / Spring to Seed trays\n")
    );
}

#[test]
fn a_section_entry_is_written_with_its_keys_in_the_order_every_writer_of_the_board_uses() {
    let scratch = Scratch::new("section-key-order");
    scratch.wb(&["board", "add", "Garden"]).ok();
    let config = scratch.workspace().join("garden").join("board.config.json");
    std::fs::write(
        &config,
        r#"{
  "version": 1,
  "sections": [
    {
      "id": "sbeds01",
      "name": "Beds",
      "layout": {
        "view": "compact"
      },
      "zeta": 1,
      "next": "sshed01",
      "alpha": true
    },
    {
      "id": "sshed01",
      "zeta": 2,
      "name": "Shed",
      "next": "sbeds01",
      "layout": {
        "arrange": "row"
      }
    }
  ]
}
"#,
    )
    .expect("config");
    scratch
        .wb(&[
            "--board", "garden", "section", "set", "Beds", "--view", "list",
        ])
        .ok();
    assert_eq!(
        std::fs::read_to_string(&config).expect("config"),
        r#"{
  "version": 1,
  "sections": [
    {
      "id": "sbeds01",
      "name": "Beds",
      "layout": {
        "view": "list"
      },
      "next": "sshed01",
      "alpha": true,
      "zeta": 1
    },
    {
      "id": "sshed01",
      "name": "Shed",
      "layout": {
        "arrange": "row"
      },
      "next": "sbeds01",
      "zeta": 2
    }
  ]
}
"#
    );
}
