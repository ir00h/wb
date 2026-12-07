mod common;

use std::fs;
use std::path::PathBuf;

use common::{Scratch, add_section};
use wb_core::{Board, Opening};
use wb_model::{Error, Outcome};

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
