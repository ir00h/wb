mod common;

use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Barrier};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use common::{
    ROLE, Scratch, add_note, add_section, apply_until_it_is_not_busy, open_board, setting,
    spawn_role, wait_for,
};
use serde_json::{Value, json};
use wb_core::Board;
use wb_model::{
    BOARD_FILE, BoardFile, CardPlace, CardPosition, Change, Error, Frame, NoteId, Op, Outcome,
    Place, SectionId, SectionPosition, SectionRef, StoredIn,
};

const OTHER_PROCESS: &str = "a_canvas_writer_plays_its_role";
const WORKSPACE: &str = "WB_TEST_WORKSPACE";
const NOTE: &str = "WB_TEST_NOTE";
const GARDEN: &str = "garden";
const WRITERS: u32 = 8;
const ROUNDS: u32 = 25;
const KILLS: u32 = 12;
const FILLER_CARDS: u32 = 6000;
const UNKNOWN_KEYS: &str = r#"{
  "version": 2,
  "name": "Garden",
  "cards": {
    "nkept01": { "x": 5.0, "y": 6.0, "w": 300.0, "noteSection": "Beds", "pinned": true }
  },
  "sections": {},
  "ui": { "snap": false },
  "shelf": [1, 2]
}
"#;

fn at(x: f64, y: f64) -> CardPlace {
    CardPlace {
        x,
        y,
        section: StoredIn::Unrecorded,
    }
}

fn place(note: &NoteId, from: Option<CardPlace>, to: CardPlace) -> Op {
    Op::PlaceCards {
        cards: vec![CardPosition {
            note: note.clone(),
            from,
            to: Some(to),
        }],
        sections: Vec::new(),
    }
}

fn board_file(board: &Board) -> Value {
    serde_json::from_str(&fs::read_to_string(board.folder().join(BOARD_FILE)).expect("board.json"))
        .expect("board.json is JSON")
}

fn with_unknown_keys(board: &Board) {
    fs::write(board.folder().join(BOARD_FILE), UNKNOWN_KEYS).expect("board.json");
}

fn stored(board: &Board, note: &NoteId) -> Option<CardPlace> {
    BoardFile::parse(&fs::read_to_string(board.folder().join(BOARD_FILE)).expect("board.json"))
        .expect("board file")
        .stored_place(note)
}

#[test]
fn a_placement_writes_the_named_card_and_nothing_else() {
    let scratch = Scratch::new("canvas-one");
    let board = scratch.garden();
    with_unknown_keys(&board);
    let tomato = add_note(&board, "Tomato", "Stake them.").id;
    let notes_before = fs::read_dir(board.folder()).expect("folder").count();

    let answer = board.apply(place(&tomato, None, at(240.0, 80.0)));

    let Ok(Outcome::Placed { canvas }) = answer else {
        panic!("the placement answered {answer:?}");
    };
    assert!(
        canvas
            .cards
            .iter()
            .any(|card| card.note == tomato && at(card.x, card.y).same_as(&at(240.0, 80.0)))
    );
    let mut wanted: Value = serde_json::from_str(UNKNOWN_KEYS).expect("json");
    wanted["cards"][tomato.as_str()] = json!({ "x": 240.0, "y": 80.0 });
    assert_eq!(board_file(&board), wanted);
    assert_eq!(
        fs::read_dir(board.folder()).expect("folder").count(),
        notes_before
    );
}

#[test]
fn a_placement_from_a_position_the_card_no_longer_has_writes_nothing() {
    let scratch = Scratch::new("canvas-stale");
    let board = scratch.garden();
    let kept = add_note(&board, "Kept", "").id;
    let file = UNKNOWN_KEYS.replace("nkept01", kept.as_str());
    fs::write(board.folder().join(BOARD_FILE), &file).expect("board.json");

    let answer = board.apply(place(&kept, Some(at(1.0, 1.0)), at(9.0, 9.0)));

    let Ok(Outcome::PlaceConflict { current }) = answer else {
        panic!("the stale placement answered {answer:?}");
    };
    assert!(at(current.cards[0].x, current.cards[0].y).same_as(&at(5.0, 6.0)));
    assert_eq!(
        fs::read_to_string(board.folder().join(BOARD_FILE)).expect("board.json"),
        file,
        "a refused placement rewrote the file"
    );
}

#[test]
fn a_placement_never_makes_a_board_file() {
    let scratch = Scratch::new("canvas-gone");
    let board = scratch.garden();
    let tomato = add_note(&board, "Tomato", "").id;
    fs::remove_file(board.folder().join(BOARD_FILE)).expect("remove board.json");

    let answer = board.apply(place(&tomato, None, at(1.0, 2.0)));

    assert!(matches!(answer, Err(Error::Io { .. })), "{answer:?}");
    assert!(!board.folder().join(BOARD_FILE).exists());
}

#[test]
fn placements_made_at_the_same_time_lose_nothing() {
    let scratch = Scratch::new("canvas-writers");
    let board = scratch.garden();
    with_unknown_keys(&board);
    let notes: Vec<NoteId> = (0..WRITERS)
        .map(|number| add_note(&board, &format!("Row {number}"), "").id)
        .collect();
    let start = Arc::new(Barrier::new(WRITERS as usize));
    let writers: Vec<_> = (0..WRITERS)
        .zip(&notes)
        .map(|(number, note)| {
            let (workspace, start, note) = (
                scratch.path().to_path_buf(),
                Arc::clone(&start),
                note.clone(),
            );
            thread::spawn(move || {
                let board = open_board(&workspace, GARDEN);
                start.wait();
                let mut from = None;
                for round in 0..ROUNDS {
                    let to = at(f64::from(number) * 1000.0, f64::from(round));
                    let answer =
                        apply_until_it_is_not_busy(&board, &place(&note, from.clone(), to.clone()));
                    assert!(
                        matches!(answer.answer, Ok(Outcome::Placed { .. })),
                        "{:?}",
                        answer.answer
                    );
                    from = Some(to);
                }
            })
        })
        .collect();
    for writer in writers {
        writer.join().expect("writer");
    }

    for (number, note) in (0..WRITERS).zip(&notes) {
        assert_eq!(
            stored(&board, note),
            Some(at(f64::from(number) * 1000.0, f64::from(ROUNDS - 1))),
            "the last position of writer {number} was lost"
        );
    }
    let file = board_file(&board);
    assert_eq!(file["shelf"], json!([1, 2]));
    assert_eq!(file["cards"]["nkept01"]["pinned"], json!(true));
}

fn move_to(note: &NoteId, section: &SectionId) -> Op {
    Op::MoveNote {
        note: note.clone(),
        place: Change {
            base: None,
            to: Place {
                section: Some(SectionRef::Id {
                    id: section.clone(),
                }),
                stack: None,
                order: None,
            },
        },
    }
}

#[test]
fn a_placement_racing_a_move_of_the_same_note_loses_neither() {
    let scratch = Scratch::new("canvas-move");
    let board = scratch.garden();
    let beds = section_id(board.apply(add_section("Beds")));
    let harvest = section_id(board.apply(add_section("Harvest")));
    let tomato = add_note(&board, "Tomato", "").id;
    let start = Arc::new(Barrier::new(2));

    let mover = {
        let (workspace, start, tomato, sections) = (
            scratch.path().to_path_buf(),
            Arc::clone(&start),
            tomato.clone(),
            [beds.clone(), harvest.clone()],
        );
        thread::spawn(move || {
            let board = open_board(&workspace, GARDEN);
            start.wait();
            for round in 0..ROUNDS {
                let answer = apply_until_it_is_not_busy(
                    &board,
                    &move_to(&tomato, &sections[round as usize % 2]),
                );
                assert!(matches!(answer.answer, Ok(Outcome::Applied { .. })));
            }
        })
    };
    start.wait();
    let mut from = None;
    for round in 0..ROUNDS {
        let to = at(f64::from(round), f64::from(round) * 2.0);
        let answer = apply_until_it_is_not_busy(&board, &place(&tomato, from.clone(), to.clone()));
        assert!(matches!(answer.answer, Ok(Outcome::Placed { .. })));
        from = Some(to);
    }
    mover.join().expect("mover");

    let last = f64::from(ROUNDS - 1);
    assert_eq!(stored(&board, &tomato), Some(at(last, last * 2.0)));
    let card = board
        .snapshot()
        .expect("snapshot")
        .notes
        .into_iter()
        .find(|card| card.id == tomato)
        .expect("tomato");
    assert_eq!(card.section, Some(beds), "the last move was lost");
}

fn section_id(answer: Result<Outcome, Error>) -> SectionId {
    match answer {
        Ok(Outcome::SectionAdded { section }) => section.id,
        other => panic!("adding a section answered {other:?}"),
    }
}

fn ready_marker(workspace: &Path) -> PathBuf {
    workspace.join("ready")
}

#[test]
fn a_canvas_writer_plays_its_role() {
    let Ok(role) = std::env::var(ROLE) else {
        return;
    };
    assert_eq!(role, "place-forever");
    let workspace = PathBuf::from(setting(WORKSPACE));
    let note = NoteId::parse(&setting(NOTE)).expect("note id");
    let board = open_board(&workspace, GARDEN);
    let mut from = stored(&board, &note);
    let mut step = from.as_ref().map_or(0.0, |point| point.x);
    loop {
        step += 1.0;
        let to = at(step, step);
        let answer = apply_until_it_is_not_busy(&board, &place(&note, from.clone(), to.clone()));
        assert!(matches!(answer.answer, Ok(Outcome::Placed { .. })));
        from = Some(to);
        if !ready_marker(&workspace).exists() {
            File::create(ready_marker(&workspace)).expect("marker");
        }
    }
}

fn a_little_while(trial: u32) -> Duration {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |now| now.subsec_nanos());
    Duration::from_micros(u64::from(nanos % 200_000) + u64::from(trial % 3) * 50_000)
}

fn watch_for_a_torn_file(board: &Board, during: Duration) -> Option<String> {
    let path = board.folder().join(BOARD_FILE);
    let until = Instant::now() + during;
    while Instant::now() < until {
        let text = fs::read(&path).unwrap_or_default();
        if !text.trim_ascii_end().ends_with(b"}") {
            return Some(format!("it held {} bytes and no end", text.len()));
        }
    }
    None
}

fn with_many_cards(board: &Board) {
    let mut file: Value = serde_json::from_str(UNKNOWN_KEYS).expect("json");
    for number in 0..FILLER_CARDS {
        file["cards"][format!("nfill{number:04}")] =
            json!({ "x": f64::from(number), "y": 0.0, "noteSection": "Beds / Raised beds" });
    }
    fs::write(
        board.folder().join(BOARD_FILE),
        serde_json::to_string_pretty(&file).expect("json"),
    )
    .expect("board.json");
}

#[test]
fn a_writer_killed_while_it_places_leaves_the_old_file_or_the_new_one() {
    let scratch = Scratch::new("canvas-kill");
    let board = scratch.garden();
    with_many_cards(&board);
    let tomato = add_note(&board, "Tomato", "").id;
    let root = scratch.path().to_string_lossy().into_owned();
    let mut last = 0.0;
    for trial in 0..KILLS {
        let _ = fs::remove_file(ready_marker(scratch.path()));
        let mut writer = spawn_role(
            OTHER_PROCESS,
            "place-forever",
            &[(WORKSPACE, root.as_str()), (NOTE, tomato.as_str())],
        );
        wait_for("the writer's first placement", || {
            ready_marker(scratch.path()).exists()
        });
        let torn = watch_for_a_torn_file(&board, a_little_while(trial));
        writer.kill().expect("kill the writer");
        writer.wait().expect("writer gone");
        assert_eq!(
            torn, None,
            "trial {trial}: a reader saw a board file being written"
        );

        let file = board_file(&board);
        let x = file["cards"][tomato.as_str()]["x"].as_f64().expect("x");
        assert_eq!(file["cards"][tomato.as_str()]["y"].as_f64(), Some(x));
        assert!(
            x > last && x.fract() == 0.0,
            "trial {trial}: {x} after {last}"
        );
        assert_eq!(file["shelf"], json!([1, 2]), "trial {trial}");
        assert_eq!(
            file["cards"]["nkept01"]["pinned"],
            json!(true),
            "trial {trial}"
        );
        assert_eq!(
            file["cards"].as_object().map(serde_json::Map::len),
            Some(FILLER_CARDS as usize + 2),
            "trial {trial}"
        );
        last = x;
    }
}

#[test]
fn the_snapshot_carries_the_positions_the_board_file_stores() {
    let scratch = Scratch::new("canvas-snapshot");
    let board = scratch.garden();
    with_unknown_keys(&board);
    let canvas = board.snapshot().expect("snapshot").canvas;
    assert_eq!(canvas.cards.len(), 1);
    assert_eq!(canvas.cards[0].note.as_str(), "nkept01");
    assert!(at(canvas.cards[0].x, canvas.cards[0].y).same_as(&at(5.0, 6.0)));
    assert_eq!(board.snapshot().expect("snapshot").view, None);
}

#[test]
fn a_placement_writes_a_section_box_the_config_lists_and_refuses_one_it_does_not() {
    let scratch = Scratch::new("canvas-sections");
    let board = scratch.garden();
    with_unknown_keys(&board);
    let beds = section_id(board.apply(add_section("Beds")));
    let to = Frame {
        x: 40.0,
        y: 44.0,
        w: 572.0,
        h: 219.5,
    };
    let answer = board.apply(Op::PlaceCards {
        cards: Vec::new(),
        sections: vec![SectionPosition {
            section: beds.clone(),
            from: None,
            to: Some(to),
        }],
    });
    let Ok(Outcome::Placed { canvas }) = answer else {
        panic!("placed: {answer:?}")
    };
    assert_eq!(canvas.sections.len(), 1);
    let written = board_file(&board);
    assert_eq!(
        written["sections"][beds.as_str()],
        json!({ "name": "Beds", "hue": 210.0, "x": 40.0, "y": 44.0, "w": 572.0, "h": 219.5 })
    );
    assert_eq!(written["shelf"], json!([1, 2]));
    assert_eq!(written["cards"]["nkept01"]["pinned"], json!(true));

    let before = fs::read(board.folder().join(BOARD_FILE)).expect("read");
    let ghost = SectionId::parse("sghost1").expect("id");
    let answer = board.apply(Op::PlaceCards {
        cards: Vec::new(),
        sections: vec![SectionPosition {
            section: ghost.clone(),
            from: None,
            to: Some(to),
        }],
    });
    assert!(
        matches!(&answer, Err(Error::SectionNotFound { section: SectionRef::Id { id } }) if *id == ghost),
        "{answer:?}"
    );
    assert_eq!(
        fs::read(board.folder().join(BOARD_FILE)).expect("read"),
        before
    );
}

#[test]
fn a_placement_of_a_note_the_board_does_not_have_is_refused_and_writes_nothing() {
    let scratch = Scratch::new("canvas-unknown-note");
    let board = scratch.garden();
    with_unknown_keys(&board);
    let before = fs::read(board.folder().join(BOARD_FILE)).expect("read");
    let ghost = NoteId::parse("nzzzzzz").expect("id");
    let answer = board.apply(place(&ghost, None, at(10.0, 10.0)));
    assert!(
        matches!(&answer, Err(Error::NoteNotFound { note }) if *note == ghost),
        "{answer:?}"
    );
    assert_eq!(
        fs::read(board.folder().join(BOARD_FILE)).expect("read"),
        before
    );
}

#[test]
fn a_placement_names_each_card_s_section_and_gives_a_new_box_what_the_config_says() {
    let scratch = Scratch::new("canvas-meaning");
    let board = scratch.garden();
    let beds = section_id(board.apply(Op::AddSection {
        name: "Beds".to_owned(),
        parent: None,
        note: "What grows where".to_owned(),
        hue: Some(120.0),
    }));
    let raised = section_id(board.apply(Op::AddSection {
        name: "Raised beds".to_owned(),
        parent: Some(SectionRef::Id { id: beds.clone() }),
        note: String::new(),
        hue: None,
    }));
    let tomato = add_note(&board, "Tomato plan", "").id;
    let seeds = add_note(&board, "Seed swap list", "").id;
    let frame = Frame {
        x: 60.0,
        y: 64.0,
        w: 276.0,
        h: 120.0,
    };
    let answer = board.apply(Op::PlaceCards {
        cards: vec![
            CardPosition {
                note: tomato.clone(),
                from: None,
                to: Some(CardPlace {
                    x: 80.0,
                    y: 84.0,
                    section: StoredIn::Section { id: raised.clone() },
                }),
            },
            CardPosition {
                note: seeds.clone(),
                from: None,
                to: Some(CardPlace {
                    x: 700.0,
                    y: 44.0,
                    section: StoredIn::Loose,
                }),
            },
        ],
        sections: vec![
            SectionPosition {
                section: beds.clone(),
                from: None,
                to: Some(Frame {
                    x: 40.0,
                    y: 44.0,
                    w: 316.0,
                    h: 180.0,
                }),
            },
            SectionPosition {
                section: raised.clone(),
                from: None,
                to: Some(frame),
            },
        ],
    });
    assert!(matches!(answer, Ok(Outcome::Placed { .. })), "{answer:?}");
    let written = board_file(&board);
    assert_eq!(
        written["sections"][beds.as_str()],
        json!({ "name": "Beds", "note": "What grows where", "hue": 120.0, "x": 40.0, "y": 44.0, "w": 316.0, "h": 180.0 })
    );
    assert_eq!(
        written["sections"][raised.as_str()],
        json!({ "name": "Raised beds", "parent": beds.as_str(), "hue": 210.0, "x": 60.0, "y": 64.0, "w": 276.0, "h": 120.0 })
    );
    assert_eq!(
        written["cards"][tomato.as_str()],
        json!({ "x": 80.0, "y": 84.0, "section": raised.as_str(), "noteSection": "Beds / Raised beds" })
    );
    assert_eq!(
        written["cards"][seeds.as_str()],
        json!({ "x": 700.0, "y": 44.0, "noteSection": "" })
    );
    let canvas = board.snapshot().expect("snapshot").canvas;
    let sections: Vec<StoredIn> = [&tomato, &seeds]
        .iter()
        .filter_map(|note| canvas.cards.iter().find(|card| &card.note == *note))
        .map(|card| card.section.clone())
        .collect();
    assert_eq!(
        sections,
        [StoredIn::Section { id: raised }, StoredIn::Loose]
    );
}

#[test]
fn a_card_placed_for_a_section_the_config_does_not_list_is_refused_and_writes_nothing() {
    let scratch = Scratch::new("canvas-ghost-section");
    let board = scratch.garden();
    let tomato = add_note(&board, "Tomato plan", "").id;
    let before = fs::read(board.folder().join(BOARD_FILE)).expect("read");
    let ghost = SectionId::parse("sghost1").expect("id");
    let answer = board.apply(Op::PlaceCards {
        cards: vec![CardPosition {
            note: tomato,
            from: None,
            to: Some(CardPlace {
                x: 1.0,
                y: 2.0,
                section: StoredIn::Section { id: ghost.clone() },
            }),
        }],
        sections: Vec::new(),
    });
    assert!(
        matches!(&answer, Err(Error::SectionNotFound { section: SectionRef::Id { id } }) if *id == ghost),
        "{answer:?}"
    );
    assert_eq!(
        fs::read(board.folder().join(BOARD_FILE)).expect("read"),
        before
    );
}
