mod common;

use std::collections::BTreeMap;
use std::fs;

use common::{Scratch, tree_bytes};
use wb_core::Board;
use wb_model::{
    BoardId, BoardSettings, Change, LayoutChange, LayoutKey, Op, Outcome, Undo, WorkspaceOp,
    WorkspaceOutcome, board_inverse, layout_setting, workspace_inverse,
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

fn seen(root: &std::path::Path) -> BTreeMap<String, Vec<u8>> {
    let files = tree_bytes(root);
    let live: Vec<String> = files
        .keys()
        .filter(|path| {
            std::path::Path::new(path)
                .extension()
                .is_some_and(|extension| extension == "md")
                && !path.contains(".trash/")
        })
        .filter_map(|path| {
            let (folder, name) = path.rsplit_once('/').unwrap_or(("", path));
            let id = name.strip_suffix(".md")?.rsplit('-').next()?;
            Some(if folder.is_empty() {
                format!(".history/{id}/")
            } else {
                format!("{folder}/.history/{id}/")
            })
        })
        .collect();
    files
        .into_iter()
        .filter(|(path, _)| {
            let parts: Vec<&str> = path.split('/').collect();
            !parts
                .iter()
                .any(|part| *part == ".trash" || *part == ".locks")
        })
        .filter(|(path, _)| {
            !path.contains(".history/") || live.iter().any(|history| path.starts_with(history))
        })
        .collect()
}

fn undo(workspace: &wb_core::Workspace, undo: Undo) {
    match undo {
        Undo::Workspace(op) => {
            workspace.apply(op).expect("the inverse");
        }
        Undo::Board { board, op } => {
            workspace
                .board(&board)
                .expect("the board")
                .apply(op)
                .expect("the inverse");
        }
    }
}

#[test]
fn every_board_operation_followed_by_its_inverse_gives_the_workspace_back() {
    let scratch = Scratch::new("board-folders-inverse");
    let workspace = scratch.workspace();
    let garden = scratch.garden();
    common::add_note(&garden, "Plant list", "Beans.");
    let kitchen = BoardId::parse("kitchen").expect("id");
    workspace.add_board("Kitchen", None).expect("kitchen");
    let ops = [
        WorkspaceOp::AddBoard {
            name: "Seeds".to_owned(),
            parent: Some(garden.id().clone()),
            card_section: None,
        },
        WorkspaceOp::AddBoard {
            name: "Pantry".to_owned(),
            parent: None,
            card_section: None,
        },
        WorkspaceOp::RemoveBoard {
            board: kitchen.clone(),
            card: None,
        },
    ];
    for op in ops {
        let before = seen(scratch.path());
        let outcome = workspace.apply(op.clone()).expect("applied");
        assert_ne!(seen(scratch.path()), before, "{op:?} changed nothing");
        undo(
            &workspace,
            workspace_inverse(&op, &outcome).expect("an inverse"),
        );
        assert_eq!(seen(scratch.path()), before, "{op:?}");
    }
    let seeds = workspace
        .apply(WorkspaceOp::AddBoard {
            name: "Seeds".to_owned(),
            parent: Some(garden.id().clone()),
            card_section: None,
        })
        .expect("seeds");
    let WorkspaceOutcome::BoardAdded {
        board,
        card: Some(card),
    } = &seeds
    else {
        panic!("{seeds:?}")
    };
    let before = seen(scratch.path());
    let removal = WorkspaceOp::RemoveBoard {
        board: board.id.clone(),
        card: Some(card.id.clone()),
    };
    let removed = workspace.apply(removal.clone()).expect("removed");
    assert!(garden.note(&card.id).is_err(), "the card stayed");
    undo(
        &workspace,
        workspace_inverse(&removal, &removed).expect("an inverse"),
    );
    assert_eq!(seen(scratch.path()), before);
}

#[test]
fn a_reader_of_the_workspace_sees_a_removed_board_whole_or_not_at_all() {
    let scratch = Scratch::new("board-folders-readers");
    let workspace = scratch.workspace();
    let garden = scratch.garden();
    let mut nested = garden.id().clone();
    for name in ["Seeds", "Tools"] {
        let added = workspace
            .apply(WorkspaceOp::AddBoard {
                name: name.to_owned(),
                parent: Some(nested.clone()),
                card_section: None,
            })
            .expect("nested");
        let WorkspaceOutcome::BoardAdded { board, .. } = added else {
            panic!("{added:?}")
        };
        nested = board.id;
    }
    let whole = workspace.boards().expect("boards");
    let names: Vec<(String, String)> = whole
        .iter()
        .map(|board| (board.id.to_string(), board.name.clone()))
        .collect();
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let writer = {
        let (workspace, stop, garden) = (workspace.clone(), stop.clone(), garden.id().clone());
        std::thread::spawn(move || {
            let mut rounds = 0;
            while !stop.load(std::sync::atomic::Ordering::Relaxed) {
                let op = WorkspaceOp::RemoveBoard {
                    board: garden.clone(),
                    card: None,
                };
                let outcome = workspace.apply(op.clone()).expect("removed");
                let Some(Undo::Workspace(back)) = workspace_inverse(&op, &outcome) else {
                    panic!("no inverse")
                };
                workspace.apply(back).expect("restored");
                rounds += 1;
            }
            rounds
        })
    };
    let (mut whole_seen, mut none_seen) = (0, 0);
    for _ in 0..READS {
        let listed: Vec<(String, String)> = workspace
            .boards()
            .expect("a listing")
            .iter()
            .map(|board| (board.id.to_string(), board.name.clone()))
            .collect();
        if listed.is_empty() {
            none_seen += 1;
        } else {
            assert_eq!(listed, names, "a listing showed part of the boards");
            whole_seen += 1;
        }
    }
    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    let rounds = writer.join().expect("the writer");
    assert!(
        rounds > 0 && whole_seen + none_seen == READS,
        "{rounds} {whole_seen} {none_seen}"
    );
}

const READS: usize = 2000;
