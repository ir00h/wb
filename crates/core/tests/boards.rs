mod common;

use std::collections::BTreeMap;
use std::fs;

use common::{Scratch, tree_bytes};
use wb_core::Board;
use wb_model::{
    BoardSettings, Change, LayoutChange, LayoutKey, Op, Outcome, board_inverse, layout_setting,
};

const LOCKS: &str = ".locks/";

fn files(board: &Board) -> BTreeMap<String, Vec<u8>> {
    let mut files = tree_bytes(board.folder());
    files.retain(|path, _| !path.starts_with(LOCKS));
    files
}

fn set(board: &Board, settings: BoardSettings) -> Outcome {
    board
        .apply(Op::SetBoard { settings })
        .expect("a board setting")
}

#[test]
fn board_settings_followed_by_their_inverse_give_the_board_back() {
    let scratch = Scratch::new("board-settings");
    let board = scratch.garden();
    let board_file = board.folder().join("board.json");
    let written = fs::read_to_string(&board_file).expect("board.json");
    fs::write(
        &board_file,
        written.replacen(
            "\"cards\"",
            "\"view\": {\n    \"zoom\": 2\n  },\n  \"cards\"",
            1,
        ),
    )
    .expect("an unknown key");
    let arrange = layout_setting(LayoutKey::Arrange, "row").expect("a setting");
    let steps = [
        BoardSettings {
            name: Some(Change {
                base: None,
                to: "Back  garden".to_owned(),
            }),
            ..BoardSettings::default()
        },
        BoardSettings {
            hue: Some(Change {
                base: None,
                to: Some(210.0),
            }),
            layout: Some(LayoutChange::Adjust {
                settings: vec![arrange],
            }),
            ..BoardSettings::default()
        },
        BoardSettings {
            name: Some(Change {
                base: Some("Back garden".to_owned()),
                to: "Yard".to_owned(),
            }),
            hue: Some(Change {
                base: Some(Some(210.0)),
                to: None,
            }),
            layout: None,
        },
    ];
    for settings in steps {
        let before_files = files(&board);
        let before = board.state().expect("state");
        let Outcome::BoardChanged { state: after } = set(&board, settings.clone()) else {
            panic!("{settings:?} was not applied")
        };
        assert_ne!(files(&board), before_files, "{settings:?}");
        let back = board_inverse(&before, &after).expect("an inverse");
        let Outcome::BoardChanged { state } = board.apply(back).expect("the inverse") else {
            panic!("the inverse of {settings:?} was not applied")
        };
        assert_eq!(state, before);
        let mut now = files(&board);
        let mut then = before_files.clone();
        let config_was_there = then.contains_key("board.config.json");
        if !config_was_there {
            now.remove("board.config.json");
            then.remove("board.config.json");
        }
        assert_eq!(now, then, "{settings:?}");
        set(&board, settings);
    }
    let kept = fs::read_to_string(&board_file).expect("board.json");
    assert!(kept.contains("\"view\": {\n    \"zoom\": 2\n  }"), "{kept}");
    assert!(kept.contains("\"name\": \"Yard\""), "{kept}");
}

#[test]
fn a_setting_based_on_a_name_that_moved_on_is_a_conflict_and_writes_nothing() {
    let scratch = Scratch::new("board-settings-stale");
    let board = scratch.garden();
    let before = files(&board);
    let stale = BoardSettings {
        name: Some(Change {
            base: Some("Allotment".to_owned()),
            to: "Yard".to_owned(),
        }),
        hue: Some(Change {
            base: None,
            to: Some(40.0),
        }),
        layout: None,
    };
    let Outcome::BoardConflict { state } = set(&board, stale) else {
        panic!("a stale name was applied")
    };
    assert_eq!(state.board.name, "Garden");
    assert_eq!(state.hue, None);
    assert_eq!(files(&board), before);
}
