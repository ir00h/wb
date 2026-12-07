mod common;

use std::fs;
use std::path::Path;

use common::Scratch;
use wb_core::{Machine, Workspace};
use wb_model::BoardId;

fn board_id(text: &str) -> BoardId {
    BoardId::parse(text).expect("board id")
}

#[test]
fn the_workspace_is_the_documents_folder_until_another_is_remembered() {
    let scratch = Scratch::new("machine-default");
    let home = scratch.path().join("home");
    let machine = Machine::of_home(&home);
    assert_eq!(machine.workspace(), home.join("Documents/Whiteboard"));
    assert_eq!(machine.remembered_workspace(), None);

    let chosen = scratch.path().join("boards");
    fs::create_dir_all(&chosen).expect("chosen folder");
    machine.remember_workspace(&chosen).expect("remembered");
    assert_eq!(
        machine.workspace(),
        chosen.canonicalize().expect("canonical")
    );
    assert!(machine.settings_folder().starts_with(&home));
    assert_eq!(
        fs::read_dir(machine.settings_folder())
            .expect("settings")
            .count(),
        1
    );
}

#[test]
fn a_settings_file_that_cannot_be_read_leaves_the_default() {
    let scratch = Scratch::new("machine-broken");
    let machine = Machine::of_home(&scratch.path().join("home"));
    fs::create_dir_all(machine.settings_folder()).expect("settings folder");
    fs::write(
        machine.settings_folder().join("settings.json"),
        "{ not json",
    )
    .expect("written");
    assert_eq!(machine.workspace(), machine.default_workspace());
    fs::write(
        machine.settings_folder().join("settings.json"),
        "{\"workspace\": \"\", \"theme\": \"dark\"}",
    )
    .expect("written");
    assert_eq!(machine.workspace(), machine.default_workspace());
    machine
        .remember_workspace(Path::new("/srv/boards"))
        .expect("remembered");
    let text = fs::read_to_string(machine.settings_folder().join("settings.json")).expect("read");
    assert_eq!(
        text,
        "{\n  \"workspace\": \"/srv/boards\",\n  \"theme\": \"dark\"\n}\n"
    );
}

#[test]
fn a_link_belongs_to_one_workspace_and_is_found_through_any_spelling_of_the_repository() {
    let scratch = Scratch::new("machine-links");
    let machine = Machine::of_home(&scratch.path().join("home"));
    let workspace = scratch.path().join("ws");
    let other = scratch.path().join("other-ws");
    let repository = scratch.path().join("repo");
    for folder in [&workspace, &other, &repository] {
        fs::create_dir_all(folder).expect("folder");
    }
    let garden = board_id("garden");
    let spelled = repository.join("..").join("repo");

    assert_eq!(
        machine.boards_linked_to(&workspace, &repository),
        Ok(Vec::new())
    );
    machine.link(&workspace, &spelled, &garden).expect("linked");
    machine
        .link(&workspace, &repository, &garden)
        .expect("linked again");
    assert_eq!(
        machine.boards_linked_to(&workspace, &repository),
        Ok(vec![garden.clone()])
    );
    assert_eq!(
        machine.boards_linked_to(&other, &repository),
        Ok(Vec::new())
    );
    assert_eq!(
        machine.repositories_of(&workspace, &garden),
        Ok(vec![repository.canonicalize().expect("canonical")])
    );

    machine
        .unlink(&workspace, &spelled, &garden)
        .expect("unlinked");
    assert_eq!(
        machine.boards_linked_to(&workspace, &repository),
        Ok(Vec::new())
    );
    assert_eq!(
        fs::read_to_string(machine.settings_folder().join("links.json")).expect("links"),
        "{\n  \"links\": []\n}\n"
    );
}

#[test]
fn unlinking_takes_the_repository_out_of_the_board_config_and_keeps_the_rest() {
    let scratch = Scratch::new("machine-config-links");
    let root = scratch.path().join("ws");
    fs::create_dir_all(&root).expect("workspace");
    let repository = scratch.path().join("repo");
    fs::create_dir_all(&repository).expect("repository");
    let workspace = Workspace::open(&root).expect("workspace");
    let info = workspace.add_board("Garden", None).expect("board");
    let config = root.join("garden/board.config.json");
    fs::write(
        &config,
        format!(
            "{{\"hue\": 30, \"repos\": [\"{}\", \"/srv/git/kitchen\"]}}",
            repository.display()
        ),
    )
    .expect("config");
    let board = workspace.board(&info.id).expect("board");
    board
        .forget_repository(&repository.join("."))
        .expect("forgotten");
    assert_eq!(
        board.config().expect("config").repos,
        Some(vec!["/srv/git/kitchen".to_owned()])
    );
    assert_eq!(board.config().expect("config").hue, Some(30.into()));
}
