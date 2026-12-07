mod common;

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use common::{Scratch, copy_tree, open_board, open_workspace};
use serde_json::{Value, json};
use wb_core::{Board, TRASH_FOLDER};
use wb_model::{
    Author, BOARD_FILE, BoardConfig, CONFIG_FILE, History, NoteId, NoteKind, Parsed, Tag, parse,
};

const GARDEN: &str = "garden";
const TOMATO: &str = "npp7oi4";
const TOMATO_FILE: &str = "tomato-plan-for-the-south-fence-npp7oi4.md";
const BASIL: &str = "n7sv7us";
const BASIL_FILE: &str = "basil-row-n7sv7us.md";
const BEDS: &str = "s1tytqd";
const LOCKS: &str = ".locks";

type Seen = BTreeMap<String, (Vec<u8>, SystemTime)>;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

fn garden_copy(name: &str) -> (Scratch, Board) {
    let scratch = Scratch::new(name);
    copy_tree(&fixtures().join("workspace"), scratch.path());
    let board = open_board(scratch.path(), GARDEN);
    (scratch, board)
}

fn seen(root: &Path) -> Seen {
    let mut files = Seen::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(folder) = pending.pop() {
        for entry in fs::read_dir(&folder).expect("folder") {
            let path = entry.expect("entry").path();
            if path.is_dir() {
                pending.push(path);
                continue;
            }
            let relative = path
                .strip_prefix(root)
                .expect("inside the root")
                .to_string_lossy()
                .replace('\\', "/");
            let modified = fs::metadata(&path)
                .and_then(|entry| entry.modified())
                .expect("modification time");
            files.insert(relative, (fs::read(&path).expect("file"), modified));
        }
    }
    files
}

fn changed(before: &Seen, after: &Seen) -> BTreeSet<String> {
    before
        .keys()
        .chain(after.keys())
        .filter(|path| before.get(*path) != after.get(*path))
        .cloned()
        .collect()
}

fn outside_the_locks(paths: BTreeSet<String>) -> BTreeSet<String> {
    paths
        .into_iter()
        .filter(|path| !path.split('/').any(|part| part == LOCKS))
        .collect()
}

fn board_file(board: &Board) -> Value {
    serde_json::from_slice(&fs::read(board.folder().join(BOARD_FILE)).expect("board file"))
        .expect("board json")
}

fn history(board: &Board, note: &str) -> History {
    board
        .history(&NoteId::parse(note).expect("note id"))
        .expect("history")
}

fn note_named(board: &Board, name: &str) -> wb_model::Note {
    match parse(&fs::read_to_string(board.folder().join(name)).expect("note file")) {
        Parsed::Note(note) => *note,
        Parsed::Stray { .. } => panic!("{name} has no id"),
    }
}

fn file_of(board: &Board, note: &str) -> Option<String> {
    fs::read_dir(board.folder())
        .expect("board folder")
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .find(|name| name.ends_with(&format!("-{note}.md")))
}

#[test]
fn a_board_saved_as_it_was_loaded_changes_no_file() {
    let (scratch, board) = garden_copy("whole-unchanged");
    let loaded = board.whole().expect("loaded");
    let before = seen(scratch.path());
    board.save_whole(&loaded).expect("saved");
    assert_eq!(
        changed(&before, &seen(scratch.path())),
        BTreeSet::new(),
        "a save of the board as loaded wrote files"
    );
    assert_eq!(board.whole().expect("loaded again"), loaded);
}

#[test]
fn a_changed_body_writes_its_note_and_one_version_by_the_app() {
    let (scratch, board) = garden_copy("whole-body");
    let mut loaded = board.whole().expect("loaded");
    let versions = history(&board, TOMATO).versions().len();
    loaded["cards"][TOMATO]["body"] = json!("Stake them before the first truss.");
    let before = seen(scratch.path());
    board.save_whole(&loaded).expect("saved");
    let after = seen(scratch.path());
    let written = outside_the_locks(changed(&before, &after));
    assert!(written.contains(&format!("{GARDEN}/{TOMATO_FILE}")));
    assert!(
        written
            .iter()
            .all(|path| path == &format!("{GARDEN}/{TOMATO_FILE}")
                || path.starts_with(&format!("{GARDEN}/.history/{TOMATO}/"))),
        "more than the tomato note changed: {written:?}"
    );
    assert_eq!(
        note_named(&board, TOMATO_FILE).body,
        "Stake them before the first truss."
    );
    let recorded = history(&board, TOMATO);
    assert_eq!(recorded.versions().len(), versions + 1);
    assert_eq!(recorded.head().map(|head| &head.author), Some(&Author::App));

    loaded["cards"][TOMATO]["body"] = json!("Stake them before the second truss.");
    board.save_whole(&loaded).expect("saved again");
    let amended = history(&board, TOMATO);
    assert_eq!(amended.versions().len(), versions + 1);
    assert_ne!(
        amended.head().map(|head| &head.hash),
        recorded.head().map(|head| &head.hash)
    );
    assert_eq!(amended.head().map(|head| &head.author), Some(&Author::App));
}

#[test]
fn a_moved_card_and_a_resized_section_change_only_the_board_file() {
    let (scratch, board) = garden_copy("whole-canvas");
    let path = board.folder().join(BOARD_FILE);
    let mut stored = board_file(&board);
    stored["futureKey"] = json!({ "kept": true });
    stored["chats"] = json!([{ "id": "c1", "text": "hello" }]);
    stored["cards"][BASIL]["pinned"] = json!(true);
    stored["sections"][BEDS]["glow"] = json!("soft");
    fs::write(&path, serde_json::to_string_pretty(&stored).expect("json")).expect("board file");
    let mut loaded = board.whole().expect("loaded");
    loaded["cards"][BASIL]["x"] = json!(140);
    loaded["sections"][BEDS]["w"] = json!(420);
    let before = seen(scratch.path());
    board.save_whole(&loaded).expect("saved");
    assert_eq!(
        outside_the_locks(changed(&before, &seen(scratch.path()))),
        BTreeSet::from([format!("{GARDEN}/{BOARD_FILE}")])
    );
    let written = board_file(&board);
    assert_eq!(written["cards"][BASIL]["x"].as_f64(), Some(140.0));
    assert_eq!(written["sections"][BEDS]["w"].as_f64(), Some(420.0));
    assert_eq!(written["futureKey"], json!({ "kept": true }));
    assert_eq!(written["chats"], json!([{ "id": "c1", "text": "hello" }]));
    assert_eq!(written["cards"][BASIL]["pinned"], json!(true));
    assert_eq!(written["sections"][BEDS]["glow"], json!("soft"));
    assert_eq!(written["name"], stored["name"]);
}

#[test]
fn a_card_made_in_the_window_keeps_its_id_and_keys() {
    let (_scratch, board) = garden_copy("whole-new-card");
    let mut loaded = board.whole().expect("loaded");
    let card = json!({
        "x": 500, "y": 60, "kind": "image",
        "tags": ["vegetable", "herb"],
        "title": "Bed map", "body": "![map](assets/bed.png)", "source": "drawn by hand",
        "section": "s6dj313", "sectionPath": "Beds / Raised beds",
        "stack": "Maps", "order": 2,
        "extra": [["variety", "Cherokee"]]
    });
    loaded["cards"]["nq4k2xz"] = card.clone();
    board.save_whole(&loaded).expect("saved");
    let name = file_of(&board, "nq4k2xz").expect("a file under the window's id");
    let note = note_named(&board, &name);
    assert_eq!(note.id.as_str(), "nq4k2xz");
    assert_eq!(note.kind, NoteKind::Image);
    assert_eq!(
        note.tags.iter().map(Tag::as_str).collect::<Vec<_>>(),
        ["vegetable", "herb"]
    );
    assert_eq!(
        note.placement.section.map(|path| path.to_string()),
        Some("Beds / Raised beds".to_owned())
    );
    assert_eq!(note.placement.stack.as_deref(), Some("Maps"));
    assert_eq!(note.extra, [("variety".to_owned(), "Cherokee".to_owned())]);
    assert_eq!(history(&board, "nq4k2xz").versions().len(), 1);
    let again = board.whole().expect("loaded again");
    let read = &again["cards"]["nq4k2xz"];
    for key in [
        "kind",
        "tags",
        "title",
        "body",
        "source",
        "section",
        "sectionPath",
        "stack",
        "extra",
    ] {
        assert_eq!(read[key], card[key], "{key}");
    }
    for key in ["x", "y", "order"] {
        assert_eq!(read[key].as_f64(), card[key].as_f64(), "{key}");
    }
    assert!(read.get("unplaced").is_none());
    assert!(read.get("requestedSection").is_none());
}

#[test]
fn a_deleted_card_goes_to_the_trash_and_comes_back() {
    let (_scratch, board) = garden_copy("whole-deleted");
    let mut loaded = board.whole().expect("loaded");
    loaded["cards"][BASIL]["deleted"] = json!(true);
    loaded["cards"][BASIL]["deletedAt"] = json!(1_796_000_000_000.0);
    board.save_whole(&loaded).expect("saved");
    assert!(file_of(&board, BASIL).is_none());
    assert!(board.folder().join(TRASH_FOLDER).join(BASIL_FILE).is_file());
    let deleted = board.whole().expect("loaded");
    let card = &deleted["cards"][BASIL];
    assert_eq!(card["deleted"], json!(true));
    assert_eq!(card["deletedAt"].as_f64(), Some(1_796_000_000_000.0));
    assert_eq!(card["title"], json!("Basil row"));
    assert_eq!(card["body"], loaded["cards"][BASIL]["body"]);

    let mut restored = deleted.clone();
    let card = restored["cards"][BASIL]
        .as_object_mut()
        .expect("card object");
    card.remove("deleted");
    card.remove("deletedAt");
    board.save_whole(&restored).expect("saved");
    assert_eq!(file_of(&board, BASIL).as_deref(), Some(BASIL_FILE));
    let back = board.whole().expect("loaded");
    assert!(back["cards"][BASIL].get("deleted").is_none());
    assert_eq!(back["cards"][BASIL]["title"], json!("Basil row"));
    assert!(board_file(&board)["cards"][BASIL].get("deleted").is_none());
}

#[test]
fn the_window_settings_card_widths_and_view_survive_a_save() {
    let (_scratch, board) = garden_copy("whole-ui");
    let mut loaded = board.whole().expect("loaded");
    let ui = json!({
        "outlineOpen": false, "outlineWidth": 300, "panelWidth": 880,
        "folded": { BEDS: true }, "filter": ["herb"], "snap": false,
        "openStacks": { "Herbs": true }
    });
    let view = json!({ "x": -40, "y": 12.5, "zoom": 0.8 });
    loaded["ui"] = ui.clone();
    loaded["view"] = view.clone();
    loaded["cards"][TOMATO]["w"] = json!(320);
    board.save_whole(&loaded).expect("saved");
    let again = board.whole().expect("loaded again");
    assert_eq!(again["ui"], ui);
    for key in ["x", "y", "zoom"] {
        assert_eq!(again["view"][key].as_f64(), view[key].as_f64(), "{key}");
    }
    assert_eq!(again["cards"][TOMATO]["w"].as_f64(), Some(320.0));

    loaded["cards"][TOMATO]
        .as_object_mut()
        .expect("card")
        .remove("w");
    board.save_whole(&loaded).expect("saved");
    assert!(
        board.whole().expect("loaded")["cards"][TOMATO]
            .get("w")
            .is_none()
    );
}

const KITCHEN_BOARD_FILE: &str = r#"{
  "version": 2,
  "name": "Kitchen",
  "cards": {
    "nj4rs01": { "x": 40.0, "y": 80.0, "w": 300.0, "board": "pantry", "section": "sp4ntry", "noteSection": "Pantry" },
    "nb8sl02": { "x": 400.0, "y": 80.0, "section": "sp4ntry", "noteSection": "Pantry" },
    "nd3ld03": {
      "x": 700.0, "y": 300.0,
      "deleted": { "at": 1790000000000.0, "kind": "image", "tags": ["Old"], "title": "Burnt pan", "body": "Scrub it.", "source": "sink", "extra": [["colour", "black"]] },
      "section": "sp4ntry"
    }
  },
  "sections": {
    "sp4ntry": { "name": "Pantry", "note": "Dry goods", "hue": 30.0, "x": 0.0, "y": 0.0, "w": 600.0, "h": 400.0 },
    "ssh3lf0": { "name": "Shelves", "note": "", "parent": "sp4ntry", "hue": 210.0, "x": 20.0, "y": 60.0, "w": 260.0, "h": 200.0 }
  },
  "chats": [{ "id": "c1", "messages": [] }],
  "view": { "x": -120.0, "y": 40.0, "zoom": 1.25 },
  "ui": { "outlineOpen": true, "panelWidth": 900, "folded": {}, "filter": ["spice"], "snap": true, "chatOpen": false },
  "configSections": ["sp4ntry", "ssh3lf0"]
}
"#;

const SPICE_JARS: &str = "---\nid: nj4rs01\nkind: board\nsection: Pantry\nstack: Jars\norder: 2\ntags: [spice, jar]\nsource: market stall\nboard: pantry\ncolour: amber\n---\n\n# Spice jars\n\nLabel them.\n";
const BREAD_LIST: &str = "---\nid: nb8sl02\nsection: Pantry / Shelves\ntags: [shopping]\n---\n\n# Bread list\n\nRye, spelt.\n";
const LOOSE_RECIPE: &str =
    "---\nid: nr3cp04\nsection: Pantry\n---\n\n# Soup recipe\n\nLeeks first.\n";

#[test]
fn a_board_in_the_earlier_form_loads_with_every_field() {
    let scratch = Scratch::new("whole-earlier-form");
    let folder = scratch.path().join("kitchen");
    fs::create_dir_all(&folder).expect("board folder");
    fs::write(folder.join(BOARD_FILE), KITCHEN_BOARD_FILE).expect("board file");
    fs::write(folder.join("spice-jars-nj4rs01.md"), SPICE_JARS).expect("note");
    fs::write(folder.join("bread-list-nb8sl02.md"), BREAD_LIST).expect("note");
    fs::write(folder.join("soup-recipe-nr3cp04.md"), LOOSE_RECIPE).expect("note");
    let board = open_board(scratch.path(), "kitchen");
    let loaded = board.whole().expect("loaded");

    assert_eq!(loaded["version"], json!(2));
    assert_eq!(loaded["name"], json!("Kitchen"));
    assert!(loaded.get("chats").is_none());
    assert_eq!(loaded["configSections"], json!(["sp4ntry", "ssh3lf0"]));
    assert_eq!(loaded["view"]["zoom"].as_f64(), Some(1.25));
    assert_eq!(loaded["ui"]["filter"], json!(["spice"]));

    let jars = &loaded["cards"]["nj4rs01"];
    assert_eq!(jars["x"].as_f64(), Some(40.0));
    assert_eq!(jars["y"].as_f64(), Some(80.0));
    assert_eq!(jars["w"].as_f64(), Some(300.0));
    assert_eq!(jars["kind"], json!("board"));
    assert_eq!(jars["board"], json!("pantry"));
    assert_eq!(jars["tags"], json!(["spice", "jar"]));
    assert_eq!(jars["title"], json!("Spice jars"));
    assert_eq!(jars["body"], json!("Label them."));
    assert_eq!(jars["source"], json!("market stall"));
    assert_eq!(jars["extra"], json!([["colour", "amber"]]));
    assert_eq!(jars["section"], json!("sp4ntry"));
    assert_eq!(jars["stack"], json!("Jars"));
    assert_eq!(jars["order"].as_f64(), Some(2.0));
    assert_eq!(jars["sectionPath"], json!("Pantry"));
    assert!(
        jars["created"]
            .as_f64()
            .is_some_and(|created| created > 0.0)
    );
    assert!(jars.get("unplaced").is_none());
    assert!(jars.get("requestedSection").is_none());

    let bread = &loaded["cards"]["nb8sl02"];
    assert_eq!(bread["section"], json!("sp4ntry"));
    assert_eq!(bread["sectionPath"], json!("Pantry / Shelves"));
    assert_eq!(bread["requestedSection"], json!("Pantry / Shelves"));

    let soup = &loaded["cards"]["nr3cp04"];
    assert_eq!(soup["unplaced"], json!(true));
    assert_eq!(soup["requestedSection"], json!("Pantry"));

    let pan = &loaded["cards"]["nd3ld03"];
    assert_eq!(pan["deleted"], json!(true));
    assert_eq!(pan["deletedAt"].as_f64(), Some(1_790_000_000_000.0));
    assert_eq!(pan["kind"], json!("image"));
    assert_eq!(pan["tags"], json!(["old"]));
    assert_eq!(pan["title"], json!("Burnt pan"));
    assert_eq!(pan["body"], json!("Scrub it."));
    assert_eq!(pan["source"], json!("sink"));
    assert_eq!(pan["extra"], json!([["colour", "black"]]));
    assert_eq!(pan["section"], json!("sp4ntry"));
    assert_eq!(pan["x"].as_f64(), Some(700.0));

    let shelves = &loaded["sections"]["ssh3lf0"];
    assert_eq!(shelves["name"], json!("Shelves"));
    assert_eq!(shelves["note"], json!(""));
    assert_eq!(shelves["parent"], json!("sp4ntry"));
    assert_eq!(shelves["hue"].as_f64(), Some(210.0));
    for (key, value) in [("x", 20.0), ("y", 60.0), ("w", 260.0), ("h", 200.0)] {
        assert_eq!(shelves[key].as_f64(), Some(value), "{key}");
    }
    let pantry = &loaded["sections"]["sp4ntry"];
    assert_eq!(pantry["note"], json!("Dry goods"));
    assert!(pantry.get("parent").is_none());
}

#[test]
fn a_config_edit_does_what_the_window_does_to_its_config() {
    let written = fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../window/src/domain/fixtures/config-edits.json"),
    )
    .expect("the window's config edit fixture");
    let cases: Vec<Value> = serde_json::from_str(&written).expect("cases");
    assert!(!cases.is_empty());
    for case in cases {
        let name = case["name"].as_str().expect("name");
        let (before, edit, after) = (&case["before"], &case["edit"], &case["after"]);
        let scratch = Scratch::new("whole-config");
        let board = scratch.garden();
        fs::write(
            board.folder().join(CONFIG_FILE),
            serde_json::to_string_pretty(before).expect("json"),
        )
        .expect("config");
        assert_eq!(&board.update_config(edit).expect(name), after, "{name}");
        assert_eq!(
            board.stored_config().expect(name).as_ref(),
            Some(after),
            "{name}"
        );
    }
}

#[test]
fn an_empty_edit_of_a_board_without_a_config_writes_none() {
    let scratch = Scratch::new("whole-no-config");
    let board = scratch.garden();
    assert_eq!(board.stored_config().expect("read"), None);
    assert_eq!(
        board.update_config(&json!({})).expect("edited"),
        json!({ "version": 1 })
    );
    assert!(!board.folder().join(CONFIG_FILE).exists());
    assert_eq!(
        board.update_config(&json!({ "hue": 140 })).expect("edited"),
        json!({ "version": 1, "hue": 140 })
    );
    assert_eq!(
        board.stored_config().expect("read"),
        Some(json!({ "version": 1, "hue": 140 }))
    );
}

#[test]
fn the_small_board_calls_answer_what_the_window_asks() {
    let scratch = Scratch::new("whole-small-calls");
    copy_tree(&fixtures().join("workspace"), scratch.path());
    let workspace = open_workspace(scratch.path());
    assert_eq!(workspace.root(), scratch.path());
    let garden_id = GARDEN.parse().expect("board id");
    let garden = workspace.board(&garden_id).expect("garden");
    let cards_before = board_file(&garden)["cards"].clone();
    let notes_before = file_names(garden.folder());

    let kitchen = workspace.add_board("Kitchen", None).expect("top level");
    assert_eq!(kitchen.id.as_str(), "kitchen");
    let shed = workspace
        .add_board("Tool shed", Some(&garden_id))
        .expect("inside the garden");
    assert_eq!(shed.id.as_str(), "garden/tool-shed");
    assert_eq!(board_file(&garden)["cards"], cards_before);
    assert_eq!(file_names(garden.folder()), notes_before);

    let copy = workspace.copy_board(&garden_id).expect("copied");
    assert_eq!(copy.name, "Garden copy");
    assert_eq!(copy.id.as_str(), "garden-copy");

    let listed = workspace.listed_boards().expect("listed");
    let garden_listed = listed
        .iter()
        .find(|listed| listed.id == garden_id)
        .expect("garden listed");
    assert_eq!(garden_listed.cards, 8);
    assert_eq!(
        listed
            .iter()
            .find(|listed| listed.id == kitchen.id)
            .map(|listed| listed.cards),
        Some(0)
    );

    let mut kept = board_file(&garden);
    garden
        .apply(wb_model::Op::SetBoard {
            settings: wb_model::BoardSettings {
                name: Some(wb_model::Change {
                    base: None,
                    to: "Allotment".to_owned(),
                }),
                hue: None,
                layout: None,
            },
        })
        .expect("renamed");
    let renamed = board_file(&garden);
    assert_eq!(renamed["name"], json!("Allotment"));
    kept["name"] = json!("Allotment");
    assert_eq!(renamed, kept);

    workspace
        .apply(wb_model::WorkspaceOp::RemoveBoard {
            board: kitchen.id.clone(),
            card: None,
        })
        .expect("removed");
    assert!(!scratch.path().join("kitchen").exists());
    assert!(workspace.board(&kitchen.id).is_err());

    let titles = garden.note_titles().expect("titles");
    assert_eq!(
        titles
            .get(&NoteId::parse(TOMATO).expect("id"))
            .map(String::as_str),
        Some("Tomato plan for the south fence")
    );
    assert!(!titles.contains_key(&NoteId::parse("nprt7r1").expect("id")));
    assert_eq!(titles.len(), 8);

    let path = garden
        .note_path(&NoteId::parse(BASIL).expect("id"))
        .expect("path")
        .expect("a file");
    assert!(path.is_absolute());
    assert_eq!(path, garden.folder().join(BASIL_FILE));
    assert_eq!(
        garden
            .note_path(&NoteId::parse("nprt7r1").expect("id"))
            .expect("path"),
        None
    );
}

fn file_names(folder: &Path) -> BTreeSet<String> {
    fs::read_dir(folder)
        .expect("folder")
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| Path::new(name).extension().is_some_and(|kind| kind == "md"))
        .collect()
}

const HEAP: &str = "nivu23r";
const HEAP_FILE: &str = "turn-the-heap-nivu23r.md";

fn renamed_halfway(board: &Board, from: &str, to: &str) {
    let path = board.folder().join(CONFIG_FILE);
    let mut config =
        BoardConfig::parse(&fs::read_to_string(&path).expect("config")).expect("config json");
    config.retag(
        &Tag::new(from).expect("tag"),
        Some(&Tag::new(to).expect("tag")),
    );
    fs::write(&path, config.render().expect("rendered")).expect("config");
}

fn tags_of(board: &Board, name: &str) -> Vec<String> {
    note_named(board, name)
        .tags
        .iter()
        .map(ToString::to_string)
        .collect()
}

fn stored(board: &Board) -> BoardConfig {
    BoardConfig::parse(&fs::read_to_string(board.folder().join(CONFIG_FILE)).expect("config"))
        .expect("config json")
}

#[test]
fn a_card_saved_with_a_name_a_rename_left_unfinished_ends_with_the_new_name() {
    let (_scratch, board) = garden_copy("whole-retag");
    let mut loaded = board.whole().expect("loaded");
    renamed_halfway(&board, "chore", "task");
    assert_eq!(tags_of(&board, HEAP_FILE), ["chore"]);
    loaded["cards"][HEAP]["tags"] = json!(["chore", "vegetables"]);
    loaded["cards"][HEAP]["body"] = json!("Turn it twice a week.");
    board.save_whole(&loaded).expect("saved");
    assert_eq!(tags_of(&board, HEAP_FILE), ["task", "vegetables"]);
    assert_eq!(tags_of(&board, TOMATO_FILE), ["vegetable", "task"]);
    assert!(stored(&board).retags.is_empty());
    assert_eq!(
        board.whole().expect("loaded again")["cards"][HEAP]["tags"],
        json!(["task", "vegetables"])
    );
}

#[test]
fn a_config_edit_while_a_rename_is_unfinished_colours_the_new_name() {
    let (_scratch, board) = garden_copy("whole-retag-config");
    renamed_halfway(&board, "chore", "task");
    board
        .update_config(&json!({"tags": [{"name": "chore", "hue": 30}]}))
        .expect("edited");
    let config = stored(&board);
    let hues: Vec<(String, Option<f64>)> = config
        .tag_colours()
        .into_iter()
        .map(|entry| (entry.name, entry.hue.and_then(|hue| hue.as_f64())))
        .filter(|(name, _)| name == "chore" || name == "task")
        .collect();
    assert_eq!(hues, [("task".to_owned(), Some(30.0))]);
    assert!(config.retags.is_empty());
    assert_eq!(tags_of(&board, HEAP_FILE), ["task"]);
}

const PEAS: &str = "ncffqm3";
const OUTSIDE_BODY: &str = "Eight plants, staked in May.";
const WINDOW_BODY: &str = "Six plants, caged, not staked.";

fn edit_from_outside(board: &Board) {
    let path = board.folder().join(TOMATO_FILE);
    let text = fs::read_to_string(&path).expect("tomato note");
    let edited = text.replace(
        "Six plants along the south fence. Stake them in June.",
        OUTSIDE_BODY,
    );
    assert_ne!(edited, text);
    fs::write(&path, edited).expect("tomato note written");
    fs::remove_file(board.folder().join(BASIL_FILE)).expect("basil note removed");
}

fn only(loaded: &Value, ids: &[&str]) -> Value {
    let mut handed = loaded.clone();
    let cards = handed["cards"].as_object_mut().expect("cards");
    cards.retain(|id, _| ids.contains(&id.as_str()));
    handed.as_object_mut().expect("board").remove("sections");
    handed
}

#[test]
fn a_save_without_cards_or_sections_changes_no_file() {
    let (scratch, board) = garden_copy("whole-nothing-handed");
    let loaded = board.whole().expect("loaded");
    edit_from_outside(&board);
    let before = seen(scratch.path());
    board.save_whole(&only(&loaded, &[])).expect("saved");
    assert_eq!(
        outside_the_locks(changed(&before, &seen(scratch.path()))),
        BTreeSet::new()
    );
}

#[test]
fn a_save_of_some_cards_leaves_the_other_notes_and_their_entries_alone() {
    let (scratch, board) = garden_copy("whole-some-handed");
    let mut loaded = board.whole().expect("loaded");
    edit_from_outside(&board);
    let stored = board_file(&board);
    loaded["cards"][PEAS]["x"] = json!(480);
    let before = seen(scratch.path());
    board.save_whole(&only(&loaded, &[PEAS])).expect("saved");
    assert_eq!(
        outside_the_locks(changed(&before, &seen(scratch.path()))),
        BTreeSet::from([format!("{GARDEN}/{BOARD_FILE}")])
    );
    let written = board_file(&board);
    assert_eq!(written["cards"][PEAS]["x"].as_f64(), Some(480.0));
    for id in [TOMATO, BASIL] {
        assert_eq!(written["cards"][id], stored["cards"][id], "{id}");
    }
    assert_eq!(written["sections"], stored["sections"]);
    assert_eq!(
        note_named(&board, TOMATO_FILE).body.lines().next(),
        Some(OUTSIDE_BODY)
    );
    assert_eq!(file_of(&board, BASIL), None);
}

#[test]
fn a_section_frame_goes_only_when_the_sections_handed_over_lack_it() {
    let (_scratch, board) = garden_copy("whole-sections-handed");
    let loaded = board.whole().expect("loaded");
    let frames = board_file(&board)["sections"].clone();
    assert!(frames.get(BEDS).is_some());
    board
        .save_whole(&only(&loaded, &[]))
        .expect("saved without sections");
    assert_eq!(board_file(&board)["sections"], frames);
    let mut without_beds = only(&loaded, &[]);
    let mut sections = loaded["sections"].clone();
    sections.as_object_mut().expect("sections").remove(BEDS);
    without_beds["sections"] = sections;
    board.save_whole(&without_beds).expect("saved without beds");
    let written = board_file(&board)["sections"].clone();
    assert!(written.get(BEDS).is_none());
    assert_eq!(
        written.as_object().expect("sections").len(),
        frames.as_object().expect("sections").len() - 1
    );
}

#[test]
fn the_window_text_wins_over_an_outside_edit_which_stays_a_version() {
    let (_scratch, board) = garden_copy("whole-both-changed");
    let mut loaded = board.whole().expect("loaded");
    edit_from_outside(&board);
    let body = loaded["cards"][TOMATO]["body"]
        .as_str()
        .expect("body")
        .replace(
            "Six plants along the south fence. Stake them in June.",
            WINDOW_BODY,
        );
    loaded["cards"][TOMATO]["body"] = json!(body);
    board.save_whole(&only(&loaded, &[TOMATO])).expect("saved");
    assert_eq!(
        note_named(&board, TOMATO_FILE).body.lines().next(),
        Some(WINDOW_BODY)
    );
    let id = NoteId::parse(TOMATO).expect("note id");
    let versions = board.note_history(&id).expect("history").versions;
    let bodies: Vec<String> = versions
        .iter()
        .map(|version| board.note_version(&id, &version.v).expect("version").body)
        .collect();
    assert!(
        bodies.iter().any(|body| body.starts_with(OUTSIDE_BODY)),
        "{bodies:?}"
    );
    assert!(
        bodies
            .last()
            .is_some_and(|body| body.starts_with(WINDOW_BODY)),
        "{bodies:?}"
    );
}

#[test]
fn the_cards_come_in_the_order_of_their_ids_whatever_their_files_are_named() {
    let (_scratch, board) = garden_copy("whole-card-order");
    let loaded = board.whole().expect("loaded");
    let ids: Vec<&String> = loaded["cards"].as_object().expect("cards").keys().collect();
    let mut sorted = ids.clone();
    sorted.sort();

    assert!(ids.len() > 2, "the garden has cards: {ids:?}");
    assert_eq!(ids, sorted);
}
