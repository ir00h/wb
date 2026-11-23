use serde_json::{Value, json};
use wb_model::{
    BoardFile, CardPosition, Invalid, NoteId, Op, Point, Refused, SavedView, StaleBase, inverse,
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

fn place(id: &str, from: Option<Point>, to: Option<Point>) -> CardPosition {
    CardPosition {
        note: note(id),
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
    file.place_cards(&[place(
        "n3k8q2a",
        Some(at(60.0, 100.0)),
        Some(at(512.0, 64.0)),
    )])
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
    file.place_cards(&[place("nfresh1", None, Some(at(10.0, 20.0)))])
        .expect("placed");
    assert_eq!(file.stored_position(&note("nfresh1")), Some(at(10.0, 20.0)));

    file.place_cards(&[place("nfresh1", Some(at(10.0, 20.0)), None)])
        .expect("removed");
    assert_eq!(as_json(&file), as_json(&board()));

    file.place_cards(&[place("n3k8q2a", Some(at(60.0, 100.0)), None)])
        .expect("removed");
    let card = &as_json(&file)["cards"]["n3k8q2a"];
    assert_eq!(card.get("x"), None);
    assert_eq!(card["noteSection"], json!("Beds / Raised beds"));
}

#[test]
fn a_placement_based_on_a_position_the_card_no_longer_has_changes_nothing() {
    for stale in [
        place("n3k8q2a", Some(at(61.0, 100.0)), Some(at(0.0, 0.0))),
        place("n3k8q2a", None, Some(at(0.0, 0.0))),
        place("nfresh1", Some(at(0.0, 0.0)), Some(at(5.0, 5.0))),
    ] {
        let mut file = board();
        let answer = file.place_cards(&[
            place("n5basil", Some(at(420.5, 80.25)), Some(at(1.0, 1.0))),
            stale.clone(),
        ]);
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
    file.place_cards(&[place("n5basil", Some(at(420.5, 80.25)), Some(odd))])
        .expect("placed");
    let mut again = BoardFile::parse(&file.render().expect("render")).expect("parse");
    let read = again.stored_position(&note("n5basil")).expect("stored");
    again
        .place_cards(&[place("n5basil", Some(read), Some(at(1.0, 2.0)))])
        .expect("the position read back is the base");
}

#[test]
fn a_position_must_be_finite_and_a_card_is_named_once() {
    let mut file = board();
    assert_eq!(
        file.place_cards(&[place(
            "n5basil",
            Some(at(420.5, 80.25)),
            Some(at(f64::NAN, 1.0))
        )]),
        Err(Refused::Invalid(Invalid::Position {
            note: note("n5basil")
        }))
    );
    assert_eq!(
        file.place_cards(&[
            place("n5basil", Some(at(420.5, 80.25)), Some(at(1.0, 1.0))),
            place("n5basil", Some(at(1.0, 1.0)), Some(at(2.0, 2.0))),
        ]),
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
    };
    let Op::PlaceCards { cards } = &op else {
        unreachable!()
    };
    let mut file = board();
    file.place_cards(cards).expect("placed");
    let Some(Op::PlaceCards { cards: back }) = inverse(&op, None, None) else {
        panic!("a placement has an inverse")
    };
    file.place_cards(&back).expect("put back");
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
    assert_eq!(cards, [("n3k8q2a", 60.0, 100.0), ("n5basil", 420.5, 80.25)]);
    assert_eq!(canvas.sections.len(), 1);
    assert_eq!(
        serde_json::to_value(&canvas.sections[0]).expect("json"),
        json!({ "section": "s1tytqd", "x": 40.0, "y": 40.0, "w": 380.0, "h": 520.0 })
    );
    assert_eq!(
        canvas.view,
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
