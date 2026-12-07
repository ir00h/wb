mod common;

use common::{Scratch, add_note};
use wb_model::{Error, Note, NoteId, Op};

fn note_with(id: &str, title: &str) -> Note {
    Note {
        title: title.to_owned(),
        ..Note::new(id.parse().expect("note id"))
    }
}

#[test]
fn a_note_added_with_a_free_id_keeps_that_id() {
    let scratch = Scratch::new("note-ids-free");
    let garden = scratch.garden();
    let wanted: NoteId = "nq4k2xz".parse().expect("note id");
    let written = garden
        .add_note_as(&note_with("nq4k2xz", "Bed map"))
        .expect("added");
    assert_eq!(written.id, wanted);
    assert_eq!(garden.note(&wanted).expect("on the board").title, "Bed map");
}

#[test]
fn an_id_on_the_board_or_in_its_trash_is_refused() {
    let scratch = Scratch::new("note-ids-taken");
    let garden = scratch.garden();
    let kept = add_note(&garden, "Plant list", "Tomatoes").id;
    let trashed = add_note(&garden, "Old tray", "Cracked.").id;
    garden
        .apply(Op::RemoveNote {
            note: trashed.clone(),
        })
        .expect("removed");
    for taken in [&kept, &trashed] {
        let answer = garden.add_note_as(&note_with(taken.as_str(), "Bed map"));
        assert!(
            matches!(&answer, Err(Error::NoteIdTaken { note, .. }) if note == taken),
            "{answer:?}"
        );
    }
    assert_eq!(garden.note(&kept).expect("still there").title, "Plant list");
}
