use serde_json::{Value, json};
use wb_model::{
    BoardConfig, BoardFile, CardPlace, CardPosition, Frame, Invalid, NoteId, Op, Point, Refused,
    SavedView, SectionId, SectionPosition, SectionTree, StaleBase, StoredIn, inverse,
};

const BOARD: &str = r#"{
  "version": 2,
  "name": "Garden",
  "cards": {
    "n3k8q2a": {
      "x": 60.0,
      "y": 100.0,
      "w": 280.0,
      "section": "s6dj313",
      "noteSection": "Beds / Raised beds",
      "pinned": true
    },
    "n0tray1": {
      "x": 900.0,
      "y": 700.0,
      "deleted": {
        "at": 1795000000000.0,
        "title": "Old seed tray",
        "body": "Cracked.",
        "source": ""
      },
      "section": "s1tytqd"
    },
    "n5basil": {
      "x": 420.5,
      "y": 80.25,
      "section": "s1tytqd"
    }
  },
  "sections": {
    "s1tytqd": {
      "name": "Beds",
      "note": "What grows where",
      "hue": 120.0,
      "x": 40.0,
      "y": 40.0,
      "w": 380.0,
      "h": 520.0
    }
  },
  "chats": {
    "open": false
  },
  "ui": {
    "snap": false
  },
  "configSections": [
    "s1tytqd"
  ],
  "shelf": [
    1,
    2
  ]
}
"#;

fn board() -> BoardFile {
    BoardFile::parse(BOARD).expect("the sample board file")
}

fn note(id: &str) -> NoteId {
    NoteId::parse(id).expect("note id")
}

fn at(x: f64, y: f64) -> Point {
    Point { x, y }
}

const CONFIG: &str = r#"{
  "sections": [
    { "id": "s1tytqd", "name": "Beds", "note": "What grows where", "hue": 120 },
    { "id": "s6dj313", "name": "Raised beds", "parent": "s1tytqd" },
    { "id": "s2fresh", "name": "Harvest" }
  ]
}"#;

fn tree() -> SectionTree {
    SectionTree::from_config(&BoardConfig::parse(CONFIG).expect("the sample config"))
}

fn section(id: &str) -> StoredIn {
    StoredIn::Section {
        id: SectionId::parse(id).expect("section id"),
    }
}

fn stored_section_of(id: &str) -> StoredIn {
    match id {
        "n3k8q2a" => section("s6dj313"),
        "n0tray1" | "n5basil" => section("s1tytqd"),
        _ => StoredIn::Unrecorded,
    }
}

fn in_section(at: Point, section: StoredIn) -> CardPlace {
    CardPlace {
        x: at.x,
        y: at.y,
        section,
    }
}

fn place(id: &str, from: Option<Point>, to: Option<Point>) -> CardPosition {
    CardPosition {
        note: note(id),
        from: from.map(|at| in_section(at, stored_section_of(id))),
        to: to.map(|at| in_section(at, stored_section_of(id))),
    }
}

fn box_at(x: f64, y: f64, w: f64, h: f64) -> Frame {
    Frame { x, y, w, h }
}

fn frame(id: &str, from: Option<Frame>, to: Option<Frame>) -> SectionPosition {
    SectionPosition {
        section: SectionId::parse(id).expect("section id"),
        from,
        to,
    }
}

fn as_json(file: &BoardFile) -> Value {
    serde_json::from_str(&file.render().expect("render")).expect("json")
}

#[test]
fn a_placement_changes_only_the_position_of_the_named_card_and_keeps_every_other_key() {
    let mut file = board();
    file.place(
        &[place(
            "n3k8q2a",
            Some(at(60.0, 100.0)),
            Some(at(512.0, 64.0)),
        )],
        &[],
        &tree(),
    )
    .expect("placed");

    let mut wanted: Value = serde_json::from_str(BOARD).expect("json");
    wanted["cards"]["n3k8q2a"]["x"] = json!(512.0);
    wanted["cards"]["n3k8q2a"]["y"] = json!(64.0);
    assert_eq!(as_json(&file), wanted);
    let written = file.render().expect("render");
    let keys: Vec<&str> = written
        .lines()
        .filter(|line| line.starts_with("  \""))
        .map(|line| line.trim().split('"').nth(1).unwrap_or_default())
        .collect();
    assert_eq!(
        keys,
        [
            "version",
            "name",
            "cards",
            "sections",
            "chats",
            "ui",
            "configSections",
            "shelf"
        ],
        "the keys of the board file kept their order"
    );
    assert!(
        written.contains("\"x\": 512.0,\n      \"y\": 64.0,\n      \"w\": 280.0"),
        "the card's own keys kept their order:\n{written}"
    );
}

#[test]
fn a_card_without_a_position_gets_one_and_a_removed_position_takes_its_empty_entry_along() {
    let mut file = board();
    file.place(
        &[place("nfresh1", None, Some(at(10.0, 20.0)))],
        &[],
        &tree(),
    )
    .expect("placed");
    assert_eq!(
        file.stored_place(&note("nfresh1")),
        Some(in_section(at(10.0, 20.0), StoredIn::Unrecorded))
    );

    file.place(
        &[place("nfresh1", Some(at(10.0, 20.0)), None)],
        &[],
        &tree(),
    )
    .expect("removed");
    assert_eq!(as_json(&file), as_json(&board()));

    file.place(
        &[place("n3k8q2a", Some(at(60.0, 100.0)), None)],
        &[],
        &tree(),
    )
    .expect("removed");
    assert_eq!(
        as_json(&file)["cards"]["n3k8q2a"],
        json!({ "w": 280.0, "pinned": true }),
        "a removed position takes the section it was stored for along"
    );
}

#[test]
fn a_placement_based_on_a_position_the_card_no_longer_has_changes_nothing() {
    for stale in [
        place("n3k8q2a", Some(at(61.0, 100.0)), Some(at(0.0, 0.0))),
        place("n3k8q2a", None, Some(at(0.0, 0.0))),
        place("nfresh1", Some(at(0.0, 0.0)), Some(at(5.0, 5.0))),
    ] {
        let mut file = board();
        let answer = file.place(
            &[
                place("n5basil", Some(at(420.5, 80.25)), Some(at(1.0, 1.0))),
                stale.clone(),
            ],
            &[],
            &tree(),
        );
        assert_eq!(
            answer,
            Err(Refused::Stale(StaleBase::Position)),
            "{stale:?}"
        );
        assert_eq!(file, board(), "{stale:?} changed the file");
    }
}

#[test]
fn a_position_read_back_through_text_still_counts_as_the_same() {
    let mut file = board();
    let odd = at(0.1 + 0.2, 1.0 / 3.0);
    file.place(
        &[place("n5basil", Some(at(420.5, 80.25)), Some(odd))],
        &[],
        &tree(),
    )
    .expect("placed");
    let mut again = BoardFile::parse(&file.render().expect("render")).expect("parse");
    let read = again.stored_place(&note("n5basil")).expect("stored");
    again
        .place(
            &[place(
                "n5basil",
                Some(at(read.x, read.y)),
                Some(at(1.0, 2.0)),
            )],
            &[],
            &tree(),
        )
        .expect("the position read back is the base");
}

#[test]
fn a_position_must_be_finite_and_a_card_is_named_once() {
    let mut file = board();
    assert_eq!(
        file.place(
            &[place(
                "n5basil",
                Some(at(420.5, 80.25)),
                Some(at(f64::NAN, 1.0))
            )],
            &[],
            &tree()
        ),
        Err(Refused::Invalid(Invalid::Position {
            note: note("n5basil")
        }))
    );
    assert_eq!(
        file.place(
            &[
                place("n5basil", Some(at(420.5, 80.25)), Some(at(1.0, 1.0))),
                place("n5basil", Some(at(1.0, 1.0)), Some(at(2.0, 2.0))),
            ],
            &[],
            &tree()
        ),
        Err(Refused::Invalid(Invalid::RepeatedCard {
            note: note("n5basil")
        }))
    );
    assert_eq!(file, board());
}

#[test]
fn the_inverse_of_a_placement_puts_the_file_back() {
    let op = Op::PlaceCards {
        cards: vec![
            place("n3k8q2a", Some(at(60.0, 100.0)), Some(at(700.0, 30.0))),
            place("nfresh1", None, Some(at(-40.0, 12.5))),
        ],
        sections: vec![
            frame(
                "s1tytqd",
                Some(box_at(40.0, 40.0, 380.0, 520.0)),
                Some(box_at(0.0, 0.0, 900.0, 600.0)),
            ),
            frame("s2fresh", None, Some(box_at(1000.0, 40.0, 276.0, 120.0))),
        ],
    };
    let Op::PlaceCards { cards, sections } = &op else {
        unreachable!()
    };
    let mut file = board();
    file.place(cards, sections, &tree()).expect("placed");
    let Some(Op::PlaceCards {
        cards: back,
        sections: boxes_back,
    }) = inverse(&op, None, None)
    else {
        panic!("a placement has an inverse")
    };
    file.place(&back, &boxes_back, &tree()).expect("put back");
    assert_eq!(as_json(&file), as_json(&board()));
}

#[test]
fn the_canvas_lists_stored_cards_sections_and_the_view() {
    let mut file = board();
    file.save_view(&SavedView {
        x: -120.0,
        y: 33.5,
        zoom: 0.5,
    })
    .expect("view");
    let canvas = file.canvas();
    let cards: Vec<(&str, f64, f64)> = canvas
        .cards
        .iter()
        .map(|card| (card.note.as_str(), card.x, card.y))
        .collect();
    assert_eq!(
        cards,
        [
            ("n3k8q2a", 60.0, 100.0),
            ("n0tray1", 900.0, 700.0),
            ("n5basil", 420.5, 80.25)
        ]
    );
    assert_eq!(canvas.sections.len(), 1);
    assert_eq!(
        serde_json::to_value(&canvas.sections[0]).expect("json"),
        json!({ "section": "s1tytqd", "x": 40.0, "y": 40.0, "w": 380.0, "h": 520.0 })
    );
    assert_eq!(
        file.view(),
        Some(SavedView {
            x: -120.0,
            y: 33.5,
            zoom: 0.5
        })
    );
    let mut wanted: Value = serde_json::from_str(BOARD).expect("json");
    wanted["view"] = json!({ "x": -120.0, "y": 33.5, "zoom": 0.5 });
    assert_eq!(as_json(&file), wanted);
    assert_eq!(
        file.save_view(&SavedView {
            x: 0.0,
            y: 0.0,
            zoom: 0.0
        }),
        Err(Refused::Invalid(Invalid::View))
    );
}

#[test]
fn a_placement_writes_section_boxes_and_keeps_every_other_key_of_the_section() {
    let mut file = board();
    file.place(
        &[place(
            "n5basil",
            Some(at(420.5, 80.25)),
            Some(at(430.0, 90.0)),
        )],
        &[
            frame(
                "s1tytqd",
                Some(box_at(40.0, 40.0, 380.0, 520.0)),
                Some(box_at(30.0, 40.0, 420.0, 540.5)),
            ),
            frame("s2fresh", None, Some(box_at(1000.0, 40.0, 276.0, 120.0))),
        ],
        &tree(),
    )
    .expect("placed");
    let mut wanted: Value = serde_json::from_str(BOARD).expect("json");
    wanted["cards"]["n5basil"]["x"] = json!(430.0);
    wanted["cards"]["n5basil"]["y"] = json!(90.0);
    wanted["cards"]["n5basil"]["noteSection"] = json!("Beds");
    wanted["sections"]["s1tytqd"]["x"] = json!(30.0);
    wanted["sections"]["s1tytqd"]["w"] = json!(420.0);
    wanted["sections"]["s1tytqd"]["h"] = json!(540.5);
    wanted["sections"]["s2fresh"] = json!({
        "name": "Harvest", "hue": 210.0, "x": 1000.0, "y": 40.0, "w": 276.0, "h": 120.0
    });
    assert_eq!(as_json(&file), wanted);
    let written = file.render().expect("render");
    assert!(
        written.contains("\"name\": \"Beds\",\n      \"note\": \"What grows where\",\n      \"hue\": 120.0,\n      \"x\": 30.0"),
        "the section's own keys kept their order:\n{written}"
    );
    assert_eq!(
        file.stored_frame(&SectionId::parse("s2fresh").expect("id")),
        Some(box_at(1000.0, 40.0, 276.0, 120.0))
    );
}

#[test]
fn a_placement_based_on_a_box_the_section_no_longer_has_changes_nothing() {
    for stale in [
        frame(
            "s1tytqd",
            Some(box_at(40.0, 40.0, 380.0, 521.0)),
            Some(box_at(0.0, 0.0, 9.0, 9.0)),
        ),
        frame("s1tytqd", None, Some(box_at(0.0, 0.0, 9.0, 9.0))),
        frame("s2fresh", Some(box_at(0.0, 0.0, 9.0, 9.0)), None),
    ] {
        let mut file = board();
        let answer = file.place(
            &[place("n5basil", Some(at(420.5, 80.25)), Some(at(1.0, 1.0)))],
            std::slice::from_ref(&stale),
            &tree(),
        );
        assert_eq!(
            answer,
            Err(Refused::Stale(StaleBase::Position)),
            "{stale:?}"
        );
        assert_eq!(file, board(), "{stale:?} changed the file");
    }
}

#[test]
fn a_box_must_be_finite_with_a_size_and_a_section_is_named_once() {
    let mut file = board();
    let beds = SectionId::parse("s1tytqd").expect("id");
    for bad in [
        box_at(f64::INFINITY, 0.0, 1.0, 1.0),
        box_at(0.0, 0.0, -1.0, 1.0),
        box_at(0.0, 0.0, 1.0, f64::NAN),
    ] {
        assert_eq!(
            file.place(
                &[],
                &[frame(
                    "s1tytqd",
                    Some(box_at(40.0, 40.0, 380.0, 520.0)),
                    Some(bad)
                )],
                &tree()
            ),
            Err(Refused::Invalid(Invalid::Frame {
                section: beds.clone()
            }))
        );
    }
    assert_eq!(
        file.place(
            &[],
            &[
                frame(
                    "s1tytqd",
                    Some(box_at(40.0, 40.0, 380.0, 520.0)),
                    Some(box_at(1.0, 1.0, 1.0, 1.0))
                ),
                frame("s1tytqd", Some(box_at(1.0, 1.0, 1.0, 1.0)), None),
            ],
            &tree()
        ),
        Err(Refused::Invalid(Invalid::RepeatedSection { section: beds }))
    );
    assert_eq!(file, board());
}

#[test]
fn a_placement_takes_the_deleted_mark_off_the_card_it_places_and_keeps_its_other_keys() {
    let mut file = board();
    file.place(
        &[place(
            "n0tray1",
            Some(at(900.0, 700.0)),
            Some(at(700.0, 1000.0)),
        )],
        &[],
        &tree(),
    )
    .expect("placed");
    let mut wanted: Value = serde_json::from_str(BOARD).expect("json");
    wanted["cards"]["n0tray1"] =
        json!({ "x": 700.0, "y": 1000.0, "section": "s1tytqd", "noteSection": "Beds" });
    assert_eq!(as_json(&file), wanted);
}

#[test]
fn a_card_entry_says_which_section_its_place_was_stored_for() {
    let text = r#"{
  "version": 2,
  "name": "Garden",
  "cards": {
    "n1inbed": { "x": 1.0, "y": 2.0, "section": "s1tytqd", "noteSection": "Beds" },
    "n2loose": { "x": 3.0, "y": 4.0, "noteSection": "" },
    "n3plain": { "x": 5.0, "y": 6.0 }
  }
}
"#;
    let file = BoardFile::parse(text).expect("board file");
    let read: Vec<(String, StoredIn)> = file
        .canvas()
        .cards
        .into_iter()
        .map(|card| (card.note.as_str().to_owned(), card.section))
        .collect();
    assert_eq!(
        read,
        [
            ("n1inbed".to_owned(), section("s1tytqd")),
            ("n2loose".to_owned(), StoredIn::Loose),
            ("n3plain".to_owned(), StoredIn::Unrecorded)
        ]
    );
}

#[test]
fn a_placement_writes_the_section_a_card_is_placed_for_with_its_path() {
    let mut file = board();
    let nested = CardPosition {
        note: note("nfresh1"),
        from: None,
        to: Some(in_section(at(10.0, 20.0), section("s6dj313"))),
    };
    let loose = CardPosition {
        note: note("n5basil"),
        from: Some(in_section(at(420.5, 80.25), section("s1tytqd"))),
        to: Some(in_section(at(900.0, 20.0), StoredIn::Loose)),
    };
    file.place(&[nested, loose], &[], &tree()).expect("placed");
    let cards = &as_json(&file)["cards"];
    assert_eq!(
        cards["nfresh1"],
        json!({ "x": 10.0, "y": 20.0, "section": "s6dj313", "noteSection": "Beds / Raised beds" })
    );
    assert_eq!(
        cards["n5basil"],
        json!({ "x": 900.0, "y": 20.0, "noteSection": "" })
    );
    assert_eq!(
        file.stored_place(&note("n5basil")),
        Some(in_section(at(900.0, 20.0), StoredIn::Loose))
    );
}

#[test]
fn a_placement_based_on_another_section_than_the_one_stored_changes_nothing() {
    let mut file = board();
    let answer = file.place(
        &[CardPosition {
            note: note("n5basil"),
            from: Some(in_section(at(420.5, 80.25), StoredIn::Unrecorded)),
            to: Some(in_section(at(1.0, 1.0), section("s1tytqd"))),
        }],
        &[],
        &tree(),
    );
    assert_eq!(answer, Err(Refused::Stale(StaleBase::Position)));
    assert_eq!(file, board());
}

#[test]
fn a_new_section_entry_carries_the_name_note_parent_and_hue_of_the_config() {
    let mut file = board();
    file.place(
        &[],
        &[frame(
            "s6dj313",
            None,
            Some(box_at(60.0, 64.0, 276.0, 120.0)),
        )],
        &tree(),
    )
    .expect("placed");
    let written = file.render().expect("render");
    assert!(
        written.contains(
            "\"s6dj313\": {\n      \"name\": \"Raised beds\",\n      \"parent\": \"s1tytqd\",\n      \"hue\": 210.0,\n      \"x\": 60.0"
        ),
        "{written}"
    );
}
