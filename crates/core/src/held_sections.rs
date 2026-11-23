use std::cell::RefCell;
use std::fs;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::Duration;

use wb_model::{
    Change, DraftSection, Error, NoteDraft, Op, Outcome, Place, SectionPath, SectionRef,
};

use crate::replace::hook::{Moment, at_the_next};
use crate::{Board, Workspace};

const AT_ONCE: Duration = Duration::from_millis(50);

struct Garden {
    root: PathBuf,
    board: Board,
    impatient: Board,
}

impl Garden {
    fn new(name: &str) -> Garden {
        let root = std::env::temp_dir().join(format!(
            "wb-core-held-sections-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("scratch folder");
        let workspace = Workspace::open(&root).expect("workspace");
        let garden = workspace.add_board("Garden", None).expect("board");
        let board = workspace.board(&garden.id).expect("board");
        let impatient = Workspace::open(&root)
            .expect("workspace")
            .with_lock_deadline(AT_ONCE)
            .board(&garden.id)
            .expect("board");
        for name in ["Beds", "Shed"] {
            board
                .apply(Op::AddSection {
                    name: name.to_owned(),
                    parent: None,
                    note: String::new(),
                    hue: None,
                })
                .expect("section");
        }
        Garden {
            root,
            board,
            impatient,
        }
    }

    fn section_change_meanwhile(
        &self,
        moment: Moment,
    ) -> Rc<RefCell<Option<Result<Outcome, Error>>>> {
        let answer = Rc::new(RefCell::new(None));
        let (seen, other) = (Rc::clone(&answer), self.impatient.clone());
        at_the_next(moment, move |_| {
            *seen.borrow_mut() = Some(other.apply(Op::AddSection {
                name: "Pots".to_owned(),
                parent: None,
                note: String::new(),
                hue: None,
            }));
        });
        answer
    }
}

impl Drop for Garden {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn in_beds() -> DraftSection {
    DraftSection::Named {
        section: SectionRef::Path {
            path: SectionPath::parse("Beds").expect("path"),
        },
    }
}

#[test]
fn a_section_change_waits_while_a_note_is_written_into_a_section_it_named() {
    let garden = Garden::new("add");
    let meanwhile = garden.section_change_meanwhile(Moment::BeforeTheCreation);
    let draft = NoteDraft {
        title: "Plant list".to_owned(),
        section: in_beds(),
        ..NoteDraft::default()
    };
    let added = garden.board.apply(Op::AddNote { draft }).expect("added");
    assert!(
        matches!(*meanwhile.borrow(), Some(Err(Error::Busy { .. }))),
        "a section change while the note was being created answered {:?}",
        meanwhile.borrow()
    );
    let Outcome::Applied { note } = added else {
        panic!("{added:?}")
    };

    let meanwhile = garden.section_change_meanwhile(Moment::AfterTheLastLook);
    let place = Place {
        section: Some(SectionRef::Path {
            path: SectionPath::parse("Shed").expect("path"),
        }),
        stack: None,
        order: None,
    };
    let moved = garden.board.apply(Op::MoveNote {
        note: note.id,
        place: Change {
            base: None,
            to: place,
        },
    });
    assert!(matches!(moved, Ok(Outcome::Applied { .. })), "{moved:?}");
    assert!(
        matches!(*meanwhile.borrow(), Some(Err(Error::Busy { .. }))),
        "a section change while the note was being moved answered {:?}",
        meanwhile.borrow()
    );
    assert!(
        matches!(
            garden.impatient.apply(Op::AddSection {
                name: "Pots".to_owned(),
                parent: None,
                note: String::new(),
                hue: None
            }),
            Ok(Outcome::SectionAdded { .. })
        ),
        "the config is free again once the note is written"
    );
}

#[test]
fn a_section_change_waits_while_a_note_is_put_back_with_the_section_it_named() {
    let garden = Garden::new("restore");
    let draft = NoteDraft {
        title: "Plant list".to_owned(),
        section: in_beds(),
        ..NoteDraft::default()
    };
    let Outcome::Applied { note } = garden.board.apply(Op::AddNote { draft }).expect("added")
    else {
        panic!("not added")
    };
    garden
        .board
        .apply(Op::RemoveNote {
            note: note.id.clone(),
        })
        .expect("removed");
    let meanwhile = garden.section_change_meanwhile(Moment::BeforeTheRename);
    let restored = garden.board.apply(Op::RestoreNote { note: note.id });
    assert!(
        matches!(restored, Ok(Outcome::Applied { .. })),
        "{restored:?}"
    );
    assert!(
        matches!(*meanwhile.borrow(), Some(Err(Error::Busy { .. }))),
        "a section change while the note was being put back answered {:?}",
        meanwhile.borrow()
    );
}
