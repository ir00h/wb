mod common;

use std::fs;
use std::path::{Path, PathBuf};

use common::{Scratch, add_note, add_section};
use wb_core::{Board, LinksFrom, Opening, Workspace};
use wb_model::{BoardId, Error, NoteContent, NoteCopy, NoteId, Outcome};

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

fn copy_request(of: &NoteId, wanted: &str) -> NoteCopy {
    NoteCopy {
        of: of.as_str().to_owned(),
        id: wanted.to_owned(),
        ..NoteCopy::default()
    }
}

fn id(text: &str) -> NoteId {
    NoteId::parse(text).expect("a note id")
}

fn board_id(board: &Board) -> BoardId {
    board.id().clone()
}

#[test]
fn a_copy_takes_the_wanted_id_when_it_is_free_and_carries_its_attachments() {
    let scratch = Scratch::new("copy-wanted");
    let two = two_boards(&scratch);
    let note = add_note(&two.garden, "Plant list", "").id;
    let attached = two.garden.folder().join("files").join(note.as_str());
    fs::create_dir_all(&attached).expect("a files folder");
    fs::write(attached.join("beds.txt"), "north").expect("an attachment");
    let body = format!("See [beds](files/{note}/beds.txt)");
    two.garden
        .apply(common::set_body(&note, None, &body))
        .expect("a body");
    let copies = two
        .workspace
        .copy_notes(
            &board_id(&two.garden),
            &board_id(&two.kitchen),
            &[NoteCopy {
                section: Some("Shelf".to_owned()),
                stack: Some("spring".to_owned()),
                order: Some(3.0),
                ..copy_request(&note, "ncopied")
            }],
        )
        .expect("a copy");
    let first = &copies[0];
    assert_eq!(
        (first.of.as_str(), first.id.as_str()),
        (note.as_str(), "ncopied")
    );
    assert_eq!(first.note.body, "See [beds](files/ncopied/beds.txt)");
    assert_eq!(first.note.section.as_deref(), Some("Shelf"));
    assert_eq!(first.note.stack.as_deref(), Some("spring"));
    assert_eq!(first.note.order, Some(3.0));
    let carried = two.kitchen.folder().join("files/ncopied/beds.txt");
    assert_eq!(
        fs::read_to_string(carried).expect("the attachment"),
        "north"
    );
    let on_disk = two.kitchen.note(&id("ncopied")).expect("the copy on disk");
    assert_eq!(on_disk.body, first.note.body);
    let history = two.kitchen.note_history(&id("ncopied")).expect("a history");
    assert!(
        history.versions[0]
            .copied_from
            .as_deref()
            .is_some_and(|from| from.starts_with(&format!("garden#{note}@"))),
        "{history:?}"
    );
}

#[test]
fn a_copy_under_a_taken_id_gets_a_new_one_and_says_what_it_was_handed() {
    let scratch = Scratch::new("copy-taken");
    let two = two_boards(&scratch);
    let note = add_note(&two.garden, "Plant list", "tomatoes").id;
    let copies = two
        .workspace
        .copy_notes(
            &board_id(&two.garden),
            &board_id(&two.garden),
            &[
                copy_request(&note, note.as_str()),
                NoteCopy {
                    note: Some(NoteContent {
                        title: "Handed over".to_owned(),
                        body: "beans".to_owned(),
                        tags: vec!["plan".to_owned()],
                        ..NoteContent::default()
                    }),
                    ..copy_request(&note, "not an id")
                },
            ],
        )
        .expect("two copies");
    assert_ne!(copies[0].id, note.as_str());
    assert_ne!(copies[1].id, copies[0].id);
    assert_eq!(copies[0].note.body, "tomatoes");
    let handed = two
        .garden
        .note(&id(&copies[1].id))
        .expect("the second copy");
    assert_eq!(
        (handed.title.as_str(), handed.body.as_str()),
        ("Handed over", "beans")
    );
    assert_eq!(handed.tags[0].as_str(), "plan");
    assert_eq!(two.garden.notes().expect("notes").len(), 3);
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

#[test]
fn linking_notes_are_read_from_the_note_s_board_or_every_board_but_never_the_note_itself() {
    let scratch = Scratch::new("linking-notes");
    let two = two_boards(&scratch);
    let target = add_note(&two.garden, "Beds", "").id;
    two.garden
        .apply(common::set_body(
            &target,
            None,
            &format!("self [[{target}]]"),
        ))
        .expect("a self link");
    let same = add_note(&two.garden, "Same board", &format!("see [[{target}|it]]")).id;
    add_note(&two.garden, "In code", &format!("`[[{target}]]`"));
    let soup = add_note(&two.kitchen, "Soup", &format!("from [[garden#{target}]]")).id;
    let found = |from| {
        two.workspace
            .linking_notes(&board_id(&two.garden), &target, from)
            .expect("linking notes")
            .into_iter()
            .map(|found| {
                assert!(found.path.is_file(), "{found:?}");
                format!("{}#{}", found.backlink.board, found.backlink.id)
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(found(LinksFrom::SameBoard), [format!("garden#{same}")]);
    assert_eq!(
        found(LinksFrom::AllBoards),
        [format!("garden#{same}"), format!("kitchen#{soup}")]
    );
    assert_eq!(found(LinksFrom::OtherBoards), [format!("kitchen#{soup}")]);
}

#[test]
fn a_link_reaches_the_title_of_a_note_on_its_board_or_the_board_it_names() {
    let scratch = Scratch::new("link-targets");
    let two = two_boards(&scratch);
    let beds = add_note(&two.garden, "Beds", "").id;
    let soup = add_note(&two.kitchen, "Soup", "").id;
    let body = format!(
        "[[{beds}]] [[kitchen#{soup}|soup]] [[{soup}]] [[nowhere#{beds}]] [[Kitchen#{soup}]] [[Beds]]"
    );
    let targets = two.workspace.link_targets(&board_id(&two.garden), &body);
    let seen: Vec<(String, String, Option<&str>)> = targets
        .iter()
        .map(|found| {
            (
                found.link.target(),
                found.board.clone(),
                found.title.as_deref(),
            )
        })
        .collect();
    assert_eq!(
        seen,
        [
            (beds.to_string(), "garden".to_owned(), Some("Beds")),
            (
                format!("kitchen#{soup}"),
                "kitchen".to_owned(),
                Some("Soup")
            ),
            (soup.to_string(), "garden".to_owned(), None),
            (format!("nowhere#{beds}"), "nowhere".to_owned(), None),
            (format!("Kitchen#{soup}"), "Kitchen".to_owned(), None),
            ("Beds".to_owned(), "garden".to_owned(), None),
        ]
    );
}

#[test]
fn a_picture_is_kept_once_in_the_assets_folder_and_read_back() {
    let scratch = Scratch::new("pictures");
    let board = scratch.garden();
    let bytes = b"\x89PNG not really";
    let name = board.save_image("PNG", bytes).expect("a picture");
    assert!(
        name.starts_with("assets/")
            && Path::new(&name).extension().and_then(|kept| kept.to_str()) == Some("png"),
        "{name}"
    );
    assert_eq!(board.save_image("png", bytes).expect("the same"), name);
    assert_eq!(
        fs::read_dir(board.folder().join("assets"))
            .expect("assets")
            .count(),
        1
    );
    let bare = name.trim_start_matches("assets/");
    assert_eq!(board.read_image(bare).expect("the bytes"), bytes);
    assert_eq!(board.read_image(&name).expect("the bytes"), bytes);
    assert!(matches!(
        board.save_image("exe", bytes),
        Err(Error::PictureRefused { extension, size: 15 }) if extension == "exe"
    ));
    assert!(matches!(
        board.save_image("png", b""),
        Err(Error::PictureRefused { size: 0, .. })
    ));
}

#[test]
fn a_picture_name_that_tries_to_leave_the_assets_folder_is_refused() {
    let scratch = Scratch::new("pictures-out");
    let board = scratch.garden();
    fs::write(board.folder().join("secret.png"), "x").expect("a file beside assets");
    for name in [
        "../secret.png",
        "assets/../secret.png",
        "/etc/hosts.png",
        ".hidden.png",
    ] {
        assert!(
            matches!(board.read_image(name), Err(Error::BadCall { .. })),
            "{name}"
        );
    }
    let assets = board.folder().join("assets");
    fs::create_dir_all(&assets).expect("assets");
    std::os::unix::fs::symlink(board.folder().join("secret.png"), assets.join("link.png"))
        .expect("a link");
    assert!(matches!(
        board.read_image("link.png"),
        Err(Error::NotAPlainFile { .. })
    ));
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
