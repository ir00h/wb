use std::cell::RefCell;
use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::Duration;

use wb_model::{
    BoardId, BodyChange, Change, DraftSection, Error, NoteDraft, NoteEdit, NoteId, Op, Outcome,
    Place, SectionPath, SectionRef, WorkspaceOp, WorkspaceOutcome,
};

use crate::folder;
use crate::replace::hook::{Moment, at_the_next};
use crate::{Board, Workspace};

const STEPS: [Moment; 6] = [
    Moment::BeforeTheCrossing,
    Moment::AfterTheCrossing,
    Moment::AfterTheHistoryMoved,
    Moment::AfterTheAttachmentsMoved,
    Moment::AfterTheLastLook,
    Moment::AfterThePlacement,
];
const VERSIONS: usize = 3;
const ATTACHED: [&str; 2] = ["map.txt", "seed list.txt"];
const PICTURE: &str = "0123456789abcdef.png";
const SHORT_WAIT: Duration = Duration::from_millis(200);

struct Two {
    root: PathBuf,
    workspace: Workspace,
    garden: Board,
    kitchen: Board,
    note: NoteId,
}

impl Drop for Two {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn section(board: &Board, name: &str) {
    board
        .apply(Op::AddSection {
            name: name.to_owned(),
            parent: None,
            note: String::new(),
            hue: None,
        })
        .expect("a section");
}

impl Two {
    fn new(name: &str) -> Two {
        Two::opened(name, |workspace| workspace)
    }

    fn waiting(name: &str, deadline: Duration) -> Two {
        Two::opened(name, |workspace| workspace.with_lock_deadline(deadline))
    }

    fn opened(name: &str, open: impl FnOnce(Workspace) -> Workspace) -> Two {
        let root =
            std::env::temp_dir().join(format!("wb-core-crossed-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("scratch folder");
        let workspace = open(Workspace::open(&root).expect("workspace"));
        let [garden, kitchen] = ["Garden", "Kitchen"].map(|name| {
            let info = workspace.add_board(name, None).expect("a board");
            workspace.board(&info.id).expect("its handle")
        });
        section(&garden, "Beds");
        section(&kitchen, "Shelves");
        let draft = NoteDraft {
            title: "Plant list".to_owned(),
            body: format!("Beans.\n\n![bed](assets/{PICTURE})"),
            section: DraftSection::Named {
                section: SectionRef::Path {
                    path: SectionPath::parse("Beds").expect("path"),
                },
            },
            ..NoteDraft::default()
        };
        let Outcome::Applied { note } = garden.apply(Op::AddNote { draft }).expect("note") else {
            panic!("no note")
        };
        for line in 1..VERSIONS {
            let edit = NoteEdit {
                title: None,
                body: Some(BodyChange::Append {
                    text: format!("Row {line}."),
                }),
            };
            garden
                .apply(Op::EditNote {
                    note: note.id.clone(),
                    edit,
                })
                .expect("an edit");
        }
        let files = garden.folder().join("files").join(note.id.as_str());
        fs::create_dir_all(&files).expect("attachments");
        for name in ATTACHED {
            fs::write(files.join(name), name).expect("an attachment");
        }
        let assets = garden.folder().join("assets");
        fs::create_dir_all(&assets).expect("assets");
        fs::write(assets.join(PICTURE), "png").expect("a picture");
        Two {
            root,
            workspace,
            garden,
            kitchen,
            note: note.id,
        }
    }

    fn on(&self, board: &Board) -> usize {
        board
            .notes()
            .expect("a listing")
            .iter()
            .filter(|file| file.note.id == self.note)
            .count()
    }

    fn seen(&self) -> (usize, usize) {
        (self.on(&self.garden), self.on(&self.kitchen))
    }

    fn move_to(&self, to: &Board, from: &Board, section: &str) -> WorkspaceOp {
        WorkspaceOp::MoveNote {
            note: self.note.clone(),
            from: from.id().clone(),
            to: to.id().clone(),
            place: Change {
                base: None,
                to: Place {
                    section: Some(SectionRef::Path {
                        path: SectionPath::parse(section).expect("path"),
                    }),
                    stack: None,
                    order: None,
                },
            },
        }
    }

    fn to_kitchen(&self) -> WorkspaceOp {
        self.move_to(&self.kitchen, &self.garden, "Shelves")
    }

    fn to_garden(&self) -> WorkspaceOp {
        self.move_to(&self.garden, &self.kitchen, "Beds")
    }

    fn versions_on(&self, board: &Board) -> usize {
        fs::read_to_string(
            board
                .folder()
                .join(".history")
                .join(self.note.as_str())
                .join("log.jsonl"),
        )
        .map_or(0, |log| log.lines().count())
    }

    fn attached_on(&self, board: &Board) -> usize {
        fs::read_dir(board.folder().join("files").join(self.note.as_str()))
            .map_or(0, Iterator::count)
    }

    fn records(&self) -> usize {
        fs::read_dir(self.root.join(".locks").join("moves")).map_or(0, |entries| {
            entries
                .flatten()
                .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "json"))
                .count()
        })
    }

    fn assert_whole_on(&self, board: &Board, section: &str, when: &str) {
        let other = if board.id() == self.garden.id() {
            &self.kitchen
        } else {
            &self.garden
        };
        assert_eq!(self.on(board), 1, "{when}: not on {}", board.id());
        assert_eq!(self.on(other), 0, "{when}: also on {}", other.id());
        assert_eq!(self.versions_on(board), VERSIONS, "{when}: versions");
        assert_eq!(self.versions_on(other), 0, "{when}: versions left behind");
        assert_eq!(
            self.attached_on(board),
            ATTACHED.len(),
            "{when}: attachments"
        );
        assert_eq!(
            self.attached_on(other),
            0,
            "{when}: attachments left behind"
        );
        assert!(
            board.folder().join("assets").join(PICTURE).is_file(),
            "{when}: picture"
        );
        let note = board.note(&self.note).expect("the note");
        assert_eq!(
            note.placement
                .section
                .map(|path| path.to_string())
                .as_deref(),
            Some(section),
            "{when}: section"
        );
        assert!(note.body.contains("Row 2."), "{when}: text");
        assert_eq!(self.records(), 0, "{when}: a record was left");
    }

    fn killed_after_the_crossing(&self) {
        at_the_next(Moment::AfterTheCrossing, |_: &Path| panic!("killed"));
        let killed = catch_unwind(AssertUnwindSafe(|| self.workspace.apply(self.to_kitchen())));
        assert!(killed.is_err(), "the move was not killed");
    }

    fn edit_on_kitchen(&self) -> Result<Outcome, Error> {
        self.kitchen.apply(Op::EditNote {
            note: self.note.clone(),
            edit: NoteEdit {
                title: None,
                body: Some(BodyChange::Append {
                    text: "Row 3.".to_owned(),
                }),
            },
        })
    }

    fn next_command_on(board: &Board) {
        let draft = NoteDraft {
            title: "Next".to_owned(),
            ..NoteDraft::default()
        };
        board
            .apply(Op::AddNote { draft })
            .expect("the next command");
    }
}

fn reader(two: &Two) -> impl Fn(&Path) + 'static {
    let (garden, kitchen, note) = (two.garden.clone(), two.kitchen.clone(), two.note.clone());
    let seen = SEEN.with(Rc::clone);
    move |_: &Path| {
        let count = |board: &Board| {
            folder::scan(board.folder())
                .expect("a listing")
                .notes
                .iter()
                .filter(|file| file.note.id == note)
                .count()
        };
        seen.borrow_mut().push((count(&garden), count(&kitchen)));
    }
}

thread_local! {
    static SEEN: Rc<RefCell<Vec<(usize, usize)>>> = Rc::new(RefCell::new(Vec::new()));
}

#[test]
fn a_note_moved_to_another_board_is_on_one_board_between_every_two_steps() {
    let two = Two::new("steps");
    for (round, step) in STEPS.iter().enumerate() {
        SEEN.with(|seen| seen.borrow_mut().clear());
        at_the_next(*step, reader(&two));
        let op = if round % 2 == 0 {
            two.to_kitchen()
        } else {
            two.to_garden()
        };
        let moved = two.workspace.apply(op).expect("moved");
        assert!(
            matches!(
                moved,
                WorkspaceOutcome::NoteMoved {
                    attachments: true,
                    ..
                }
            ),
            "{moved:?}"
        );
        let seen = SEEN.with(|seen| seen.borrow().clone());
        assert_eq!(seen.len(), 1, "{step:?} was not reached");
        let (garden, kitchen) = seen[0];
        assert_eq!(
            garden + kitchen,
            1,
            "{step:?}: seen {garden} on garden, {kitchen} on kitchen"
        );
        assert_eq!(two.seen(), if round % 2 == 0 { (0, 1) } else { (1, 0) });
        let (board, section) = if round % 2 == 0 {
            (&two.kitchen, "Shelves")
        } else {
            (&two.garden, "Beds")
        };
        two.assert_whole_on(board, section, &format!("after {step:?}"));
    }
}

#[test]
fn a_move_killed_at_any_step_is_finished_by_the_next_writing_command_on_either_board() {
    for step in STEPS {
        for next_on_kitchen in [false, true] {
            let two = Two::new(&format!("killed-{step:?}-{next_on_kitchen}"));
            at_the_next(step, |_: &Path| panic!("killed"));
            let killed = catch_unwind(AssertUnwindSafe(|| two.workspace.apply(two.to_kitchen())));
            assert!(killed.is_err(), "{step:?}: the move was not killed");
            let (garden, kitchen) = two.seen();
            assert_eq!(
                garden + kitchen,
                1,
                "{step:?}: seen {garden} and {kitchen} after the kill"
            );
            let next = if next_on_kitchen {
                &two.kitchen
            } else {
                &two.garden
            };
            Two::next_command_on(next);
            let when = format!("killed at {step:?}, next command on {}", next.id());
            if step == Moment::BeforeTheCrossing {
                two.assert_whole_on(&two.garden, "Beds", &when);
            } else {
                two.assert_whole_on(&two.kitchen, "Shelves", &when);
            }
        }
    }
}

#[test]
fn a_move_killed_before_a_removal_of_either_board_is_finished_first() {
    let two = Two::new("killed-then-removed");
    at_the_next(Moment::AfterTheCrossing, |_: &Path| panic!("killed"));
    let killed = catch_unwind(AssertUnwindSafe(|| two.workspace.apply(two.to_kitchen())));
    assert!(killed.is_err());
    let removed = two
        .workspace
        .apply(WorkspaceOp::RemoveBoard {
            board: BoardId::parse("garden").expect("id"),
            card: None,
        })
        .expect("removed");
    assert!(matches!(removed, WorkspaceOutcome::BoardRemoved { .. }));
    assert_eq!(two.on(&two.kitchen), 1);
    assert_eq!(two.versions_on(&two.kitchen), VERSIONS);
    assert_eq!(two.attached_on(&two.kitchen), ATTACHED.len());
    assert_eq!(two.records(), 0);
}

#[test]
fn a_copy_killed_before_its_note_is_written_shows_no_copy_and_leaves_the_original() {
    let two = Two::new("copy-killed");
    let original = fs::read(two.garden.note_file(&two.note).expect("file").path).expect("bytes");
    let copy = || WorkspaceOp::CopyNote {
        note: two.note.clone(),
        from: two.garden.id().clone(),
        to: two.kitchen.id().clone(),
        place: Place::default(),
    };
    at_the_next(Moment::BeforeTheCreation, |_: &Path| panic!("killed"));
    let killed = catch_unwind(AssertUnwindSafe(|| two.workspace.apply(copy())));
    assert!(killed.is_err(), "the copy was not killed");
    assert!(
        two.kitchen.notes().expect("notes").is_empty(),
        "half a copy is shown"
    );
    assert_eq!(
        fs::read(two.garden.note_file(&two.note).expect("file").path).expect("bytes"),
        original
    );
    let copied = two.workspace.apply(copy()).expect("copied again");
    let WorkspaceOutcome::NoteCopied { note, .. } = copied else {
        panic!("{copied:?}")
    };
    assert_eq!(two.kitchen.notes().expect("notes").len(), 1);
    assert_eq!(
        fs::read_dir(two.kitchen.folder().join("files").join(note.id.as_str()))
            .expect("its attachments")
            .count(),
        ATTACHED.len()
    );
}

#[test]
fn a_note_whose_move_cannot_be_finished_while_the_workspace_is_busy_is_not_written() {
    let two = Two::waiting("unfinished-busy", SHORT_WAIT);
    two.killed_after_the_crossing();
    let path = two.kitchen.note_file(&two.note).expect("crossed").path;
    let before = fs::read(&path).expect("bytes");
    let holder = two.workspace.structure().exclusive().expect("held");
    let answer = two.edit_on_kitchen();
    assert!(matches!(answer, Err(Error::Busy { .. })), "{answer:?}");
    assert_eq!(
        fs::read(&path).expect("bytes"),
        before,
        "the note was written"
    );
    assert_eq!(two.versions_on(&two.kitchen), 0, "a history was started");
    assert_eq!(two.versions_on(&two.garden), VERSIONS);
    assert_eq!(two.records(), 1);
    drop(holder);
    two.edit_on_kitchen()
        .expect("edited once the move is finished");
    assert_eq!(two.versions_on(&two.kitchen), VERSIONS + 1);
    assert_eq!(two.versions_on(&two.garden), 0);
    assert_eq!(two.attached_on(&two.kitchen), ATTACHED.len());
    assert_eq!(two.records(), 0);
}

#[test]
fn a_move_that_finds_a_history_or_attachments_on_both_boards_keeps_its_record_and_says_so() {
    for folder in [".history", "files"] {
        let two = Two::new(&format!("on-both-{}", folder.trim_start_matches('.')));
        two.killed_after_the_crossing();
        let theirs = two.kitchen.folder().join(folder).join(two.note.as_str());
        fs::create_dir_all(&theirs).expect("a folder of another writer");
        fs::write(theirs.join("log.jsonl"), "").expect("its file");
        let answer = two.edit_on_kitchen();
        assert!(
            matches!(
                (folder, &answer),
                (".history", Err(Error::HistoryTaken { .. }))
                    | ("files", Err(Error::FolderTaken { .. }))
            ),
            "{folder}: {answer:?}"
        );
        Two::next_command_on(&two.kitchen);
        assert_eq!(two.records(), 1, "{folder}: the record was dropped");
        assert_eq!(two.versions_on(&two.garden), VERSIONS, "{folder}: versions");
        assert_eq!(
            two.attached_on(&two.garden),
            ATTACHED.len(),
            "{folder}: attachments"
        );
    }
}
