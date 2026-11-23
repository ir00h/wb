mod common;

use std::collections::BTreeMap;

use common::{Scratch, tree_bytes};
use wb_core::Board;
use wb_model::{
    Change, DraftSection, NoteDraft, Op, Outcome, SectionChange, SectionId, SectionPath,
    SectionRef, SectionTree, section_inverse,
};

const LOCKS: &str = ".locks/";

fn section(board: &Board, name: &str, parent: Option<&SectionId>) -> SectionId {
    let op = Op::AddSection {
        name: name.to_owned(),
        parent: parent.map(|id| SectionRef::Id { id: id.clone() }),
        note: String::new(),
        hue: None,
    };
    match board.apply(op).expect("section") {
        Outcome::SectionAdded { section } => section.id,
        other => panic!("{other:?}"),
    }
}

fn note(board: &Board, title: &str, path: &str) {
    let draft = NoteDraft {
        title: title.to_owned(),
        body: format!("{title}."),
        section: DraftSection::Named {
            section: SectionRef::Path {
                path: SectionPath::parse(path).expect("path"),
            },
        },
        ..NoteDraft::default()
    };
    board.apply(Op::AddNote { draft }).expect("note");
}

fn files(board: &Board) -> BTreeMap<String, Vec<u8>> {
    let mut files = tree_bytes(board.folder());
    files.retain(|path, _| !path.starts_with(LOCKS));
    files
}

fn apply(board: &Board, change: SectionChange) -> Outcome {
    board
        .apply(Op::ChangeSection { change })
        .expect("a section change")
}

#[test]
fn every_section_change_followed_by_its_inverse_gives_the_board_back() {
    let scratch = Scratch::new("section-inverse");
    let board = scratch.garden();
    let beds = section(&board, "Beds", None);
    let raised = section(&board, "Raised", Some(&beds));
    let shed = section(&board, "Shed", None);
    for (path, count) in [("Beds", 4), ("Beds / Raised", 3), ("Shed", 2)] {
        for number in 0..count {
            note(&board, &format!("{path} {number}"), path);
        }
    }
    let pots = section(&board, "Pots", Some(&raised));
    note(&board, "Clay", "Beds / Raised / Pots");
    let changes = [
        SectionChange::Remove {
            section: pots.clone(),
            recursive: false,
            move_to: Some(shed.clone()),
        },
        SectionChange::Remove {
            section: raised.clone(),
            recursive: true,
            move_to: None,
        },
        SectionChange::Remove {
            section: beds.clone(),
            recursive: true,
            move_to: None,
        },
        SectionChange::Rename {
            section: beds.clone(),
            name: Change {
                base: None,
                to: "Plots".to_owned(),
            },
        },
        SectionChange::Rename {
            section: raised.clone(),
            name: Change {
                base: None,
                to: "high".to_owned(),
            },
        },
        SectionChange::Move {
            section: raised.clone(),
            parent: Change {
                base: None,
                to: Some(shed.clone()),
            },
        },
        SectionChange::Move {
            section: beds.clone(),
            parent: Change {
                base: None,
                to: Some(shed.clone()),
            },
        },
        SectionChange::Move {
            section: raised,
            parent: Change {
                base: None,
                to: None,
            },
        },
    ];
    for change in changes {
        let before_files = files(&board);
        let before = board.config().expect("config");
        let Outcome::SectionsChanged { moved, .. } = apply(&board, change.clone()) else {
            panic!("{change:?} was not applied")
        };
        assert!(!moved.is_empty(), "{change:?} moved no note");
        assert_ne!(files(&board), before_files, "{change:?} changed nothing");
        let after = board.config().expect("config");
        let inverse = section_inverse(&change, &before, &after, &moved).expect("an inverse");
        let Outcome::SectionsChanged { .. } = apply(&board, inverse.clone()) else {
            panic!("{inverse:?} was not applied")
        };
        assert_eq!(files(&board), before_files, "{change:?} then {inverse:?}");
    }
}

#[test]
fn a_rename_of_a_parent_gives_every_section_and_note_below_it_its_new_path() {
    let scratch = Scratch::new("section-parent");
    let board = scratch.garden();
    let beds = section(&board, "Beds", None);
    let raised = section(&board, "Raised", Some(&beds));
    section(&board, "North", Some(&raised));
    note(&board, "Deep", "Beds / Raised / North");
    note(&board, "Middle", "Beds / Raised");
    let Outcome::SectionsChanged {
        moved, sections, ..
    } = apply(
        &board,
        SectionChange::Rename {
            section: beds,
            name: Change {
                base: None,
                to: "Plots".to_owned(),
            },
        },
    )
    else {
        panic!("not applied")
    };
    assert_eq!(moved.len(), 2);
    let tree = SectionTree::from_config(&board.config().expect("config"));
    assert!(
        tree.of_note_line(&SectionPath::parse("Plots / Raised / North").expect("path"))
            .is_some()
    );
    assert_eq!(sections[0].name, "Plots");
    let paths: Vec<Option<String>> = board
        .notes()
        .expect("notes")
        .into_iter()
        .map(|file| fs_section_line(&file.path))
        .collect();
    assert_eq!(
        paths,
        [
            Some("Plots / Raised / North".to_owned()),
            Some("Plots / Raised".to_owned())
        ]
    );
}

fn fs_section_line(path: &std::path::Path) -> Option<String> {
    std::fs::read_to_string(path)
        .expect("a note")
        .lines()
        .find_map(|line| line.strip_prefix("section: "))
        .map(str::to_owned)
}

#[test]
fn a_change_based_on_a_name_that_moved_on_is_a_conflict_and_writes_nothing() {
    let scratch = Scratch::new("section-stale");
    let board = scratch.garden();
    let beds = section(&board, "Beds", None);
    note(&board, "Plant list", "Beds");
    let before = files(&board);
    let answer = apply(
        &board,
        SectionChange::Rename {
            section: beds,
            name: Change {
                base: Some("Plots".to_owned()),
                to: "Rows".to_owned(),
            },
        },
    );
    assert!(
        matches!(answer, Outcome::SectionConflict { .. }),
        "{answer:?}"
    );
    assert_eq!(files(&board), before);
}

#[test]
fn notes_that_follow_a_section_change_get_no_version_of_their_own() {
    let scratch = Scratch::new("section-no-version");
    let board = scratch.garden();
    let beds = section(&board, "Beds", None);
    note(&board, "Plant list", "Beds");
    std::fs::write(
        board.folder().join("seed-tray-nseed01.md"),
        "---\nid: nseed01\nsection: Beds\n---\n\n# Seed tray\n\nWritten by an editor.\n",
    )
    .expect("a note written by another program");
    let history = |folder: &std::path::Path| {
        let mut files: Vec<String> = tree_bytes(folder).into_keys().collect();
        files.retain(|path| path.starts_with(".history/"));
        files
    };
    let before = history(board.folder());
    apply(
        &board,
        SectionChange::Rename {
            section: beds,
            name: Change {
                base: None,
                to: "Plots".to_owned(),
            },
        },
    );
    assert_eq!(history(board.folder()), before);
    assert_eq!(
        fs_section_line(&board.folder().join("seed-tray-nseed01.md")).as_deref(),
        Some("Plots")
    );
}
