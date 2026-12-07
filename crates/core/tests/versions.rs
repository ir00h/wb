mod common;

use std::fs;

use common::{Scratch, add_note, set_body};
use wb_core::Board;
use wb_model::{Error, NoteId, Outcome};

fn write_body(board: &Board, note: &NoteId, body: &str) {
    match board.apply(set_body(note, None, body)).expect("a body") {
        Outcome::Applied { .. } => {}
        other => panic!("writing a body answered {other:?}"),
    }
}

fn file_text(board: &Board, note: &NoteId) -> String {
    fs::read_to_string(board.note_file(note).expect("the note").path).expect("the note file")
}

fn versions_of(board: &Board, note: &NoteId) -> Vec<(String, Vec<String>, bool)> {
    board
        .note_history(note)
        .expect("a history")
        .versions
        .into_iter()
        .map(|version| (version.v, version.parents, version.sealed))
        .collect()
}

#[test]
fn a_sealed_note_starts_a_new_version_with_its_next_write() {
    let scratch = Scratch::new("versions-seal");
    let board = scratch.garden();
    let note = add_note(&board, "Plant list", "tomatoes").id;
    write_body(&board, &note, "tomatoes\nbeans");
    assert_eq!(
        versions_of(&board, &note).len(),
        1,
        "an edit of the app amends its own version"
    );
    assert!(board.seal_note(&note).expect("a seal"));
    assert!(
        !board.seal_note(&note).expect("a second seal"),
        "a sealed head is sealed once"
    );
    write_body(&board, &note, "tomatoes\nbeans\npeas");
    let shown = board.note_history(&note).expect("a history");
    assert_eq!(shown.head.as_deref(), Some("v2"));
    assert!(shown.created.is_some());
    assert_eq!(
        versions_of(&board, &note),
        [
            ("v1".to_owned(), vec![], true),
            ("v2".to_owned(), vec!["v1".to_owned()], false),
        ]
    );
    let first = board.note_version(&note, "v1").expect("the first version");
    assert_eq!(
        (first.title.as_str(), first.body.as_str()),
        ("Plant list", "tomatoes\nbeans")
    );
    assert!(matches!(
        board.note_version(&note, "v9"),
        Err(Error::VersionNotFound { .. })
    ));
}

#[test]
fn setting_the_head_answers_with_what_the_note_now_says() {
    let scratch = Scratch::new("versions-head");
    let board = scratch.garden();
    let note = add_note(&board, "Plant list", "tomatoes").id;
    board.seal_note(&note).expect("a seal");
    write_body(&board, &note, "beans");
    let back = board.set_head_to(&note, "v1").expect("the head moved");
    assert_eq!(back.body, "tomatoes");
    assert!(file_text(&board, &note).ends_with("tomatoes\n"));
    assert_eq!(
        board
            .note_history(&note)
            .expect("a history")
            .head
            .as_deref(),
        Some("v1")
    );
}

fn three_branches(board: &Board) -> NoteId {
    let note = add_note(board, "Plan", "a\nb\nc").id;
    board.seal_note(&note).expect("a seal");
    write_body(board, &note, "a\nmine\nc");
    board.set_head_to(&note, "v1").expect("back to v1");
    write_body(board, &note, "a\nb\nc\nd");
    board.set_head_to(&note, "v1").expect("back to v1 again");
    write_body(board, &note, "a\ntheirs\nc");
    note
}

#[test]
fn a_merge_draft_takes_each_side_from_their_common_version() {
    let scratch = Scratch::new("versions-draft");
    let board = scratch.garden();
    let note = three_branches(&board);
    let clean = board.merge_draft(&note, "v2", "v3").expect("a draft");
    assert_eq!(
        (clean.a.as_str(), clean.b.as_str(), clean.base.as_deref()),
        ("v2", "v3", Some("v1"))
    );
    assert_eq!(clean.conflicts, 0);
    assert!(clean.text.ends_with("a\nmine\nc\nd\n"), "{}", clean.text);
    let clashing = board.merge_draft(&note, "v2", "v4").expect("a draft");
    assert_eq!(clashing.conflicts, 1);
    assert!(
        clashing
            .text
            .contains("<<<<<<< v2\nmine\n=======\ntheirs\n>>>>>>> v4\n"),
        "{}",
        clashing.text
    );
    assert!(matches!(
        board.merge_draft(&note, "v2", "v2"),
        Err(Error::BadCall { .. })
    ));
}

#[test]
fn a_merge_is_refused_while_a_conflict_is_marked() {
    let scratch = Scratch::new("versions-marked");
    let board = scratch.garden();
    let note = three_branches(&board);
    let before = file_text(&board, &note);
    let draft = board.merge_draft(&note, "v2", "v4").expect("a draft");
    assert!(matches!(
        board.merge_versions(&note, "v2", "v4", &draft.text),
        Err(Error::ConflictLeft { note: refused }) if refused == note
    ));
    assert_eq!(file_text(&board, &note), before);
    assert_eq!(versions_of(&board, &note).len(), 4);
}

#[test]
fn a_merged_version_has_both_sides_as_parents_and_is_the_head() {
    let scratch = Scratch::new("versions-merged");
    let board = scratch.garden();
    let note = three_branches(&board);
    let draft = board.merge_draft(&note, "v2", "v3").expect("a draft");
    let merged = board
        .merge_versions(&note, "v2", "v3", &draft.text)
        .expect("a merge");
    assert_eq!(merged.body, "a\nmine\nc\nd");
    assert!(file_text(&board, &note).ends_with("a\nmine\nc\nd\n"));
    let shown = board.note_history(&note).expect("a history");
    assert_eq!(shown.head.as_deref(), Some("v5"));
    let last = shown.versions.last().expect("the merge");
    assert_eq!(last.parents, ["v2", "v3"]);
    assert!(last.sealed);
    assert_eq!(last.author, "app");
    write_body(&board, &note, "a\nmine\nc\nd\ne");
    assert_eq!(
        board
            .note_history(&note)
            .expect("a history")
            .head
            .as_deref(),
        Some("v6"),
        "a write after a merge is a version of its own"
    );
}
