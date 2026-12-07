mod common;

use std::fs;
use std::path::PathBuf;

use common::{Scratch, add_note, add_section};
use wb_core::{Board, Opening, Workspace};
use wb_model::{BoardId, Error, Outcome};

struct Two {
    workspace: Workspace,
    garden: Board,
    kitchen: Board,
}

fn two_boards(scratch: &Scratch) -> Two {
    let workspace = scratch.workspace();
    let garden = workspace.add_board("Garden", None).expect("a board");
    let kitchen = workspace.add_board("Kitchen", None).expect("a board");
    Two {
        garden: workspace.board(&garden.id).expect("garden"),
        kitchen: workspace.board(&kitchen.id).expect("kitchen"),
        workspace,
    }
}

fn write_rules(board: &Board, id: &str, body: &str) {
    fs::write(
        board.folder().join(format!("rules-{id}.md")),
        format!("---\nid: {id}\nkind: rules\n---\n\n# Rules for this board\n\n{body}\n"),
    )
    .expect("a rules note");
}

fn board_id(board: &Board) -> BoardId {
    board.id().clone()
}

#[test]
fn search_leaves_out_the_open_board_and_every_rules_note() {
    let scratch = Scratch::new("search");
    let two = two_boards(&scratch);
    add_note(&two.garden, "Tomatoes", "water daily");
    let wanted = add_note(&two.kitchen, "Soup", "two Tomatoes, diced").id;
    write_rules(&two.kitchen, "nrules", "tomatoes stay in the soup");
    let hits = two
        .workspace
        .search_notes("tomatoes", Some(&board_id(&two.garden)), 10)
        .expect("hits");
    assert_eq!(hits.len(), 1, "{hits:?}");
    assert_eq!(hits[0].id, wanted.as_str());
    assert_eq!(
        (hits[0].board.as_str(), hits[0].board_name.as_str()),
        ("kitchen", "Kitchen")
    );
    assert_eq!(hits[0].excerpt, "two Tomatoes, diced");
    let everywhere = two
        .workspace
        .search_notes("tomatoes", None, 10)
        .expect("hits");
    assert_eq!(everywhere.len(), 2);
    assert_eq!(
        two.workspace
            .search_notes("tomatoes", None, 1)
            .expect("hits")
            .len(),
        1
    );
    assert!(
        two.workspace
            .search_notes("  ", None, 10)
            .expect("hits")
            .is_empty()
    );
}

#[test]
fn backlinks_come_from_the_other_boards_only() {
    let scratch = Scratch::new("backlinks");
    let two = two_boards(&scratch);
    let target = add_note(&two.garden, "Beds", "").id;
    add_note(&two.garden, "Same board", &format!("see [[{target}]]"));
    let from_kitchen = add_note(
        &two.kitchen,
        "Soup",
        &format!("from [[garden#{target}|the beds]] and [[{target}]]"),
    )
    .id;
    add_note(
        &two.kitchen,
        "Elsewhere",
        &format!("only [[{target}]] here"),
    );
    let found = two
        .workspace
        .backlinks(&board_id(&two.garden), &target)
        .expect("backlinks");
    assert_eq!(found.len(), 1, "{found:?}");
    assert_eq!(found[0].id, from_kitchen.as_str());
    assert_eq!(found[0].board, "kitchen");
    assert_eq!(found[0].label.as_deref(), Some("the beds"));
}

fn attach(board: &Board, note: &str, name: &str) -> PathBuf {
    let folder = board.folder().join("files").join(note);
    fs::create_dir_all(&folder).expect("a files folder");
    let path = folder.join(name);
    fs::write(&path, "x").expect("an attachment");
    path.canonicalize().expect("a real path")
}

#[test]
fn a_board_file_opens_unless_opening_would_run_it() {
    let scratch = Scratch::new("board-files");
    let board = scratch.garden();
    let report = attach(&board, "n1abc", "report.html");
    let script = attach(&board, "n1abc", "setup.sh");
    assert_eq!(
        board.board_file("files/n1abc/report.html").expect("a file"),
        Opening::Open(report)
    );
    assert_eq!(
        board.board_file("./files/n1abc/setup.sh").expect("a file"),
        Opening::Reveal(script)
    );
    assert!(matches!(
        board.board_file("files/n1abc/missing.txt"),
        Err(Error::Io { .. })
    ));
}

#[test]
fn a_board_file_outside_the_files_folder_is_refused() {
    let scratch = Scratch::new("board-files-out");
    let board = scratch.garden();
    attach(&board, "n1abc", "report.html");
    std::os::unix::fs::symlink(
        board.folder().join("board.json"),
        board.folder().join("files/n1abc/board.json"),
    )
    .expect("a link out");
    for path in [
        "files/n1abc/../../board.json",
        "board.json",
        "/etc/hosts",
        "files/n1abc/board.json",
    ] {
        assert!(
            matches!(board.board_file(path), Err(Error::OutsideBoardFiles { .. })),
            "{path}"
        );
    }
}

#[test]
fn starter_rules_list_the_boards_sections() {
    let scratch = Scratch::new("starter-rules");
    let board = scratch.garden();
    assert!(matches!(
        board.apply(add_section("Seedlings")).expect("a section"),
        Outcome::SectionAdded { .. }
    ));
    let rules = board.starter_rules().expect("rules");
    assert_eq!(rules.title, "Rules for this board");
    assert!(
        rules
            .body
            .contains("- **Seedlings**: (what is this section for?)"),
        "{}",
        rules.body
    );
}
