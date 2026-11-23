mod common;

use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Barrier};
use std::thread;

use common::Scratch;
use wb_core::{Board, Workspace};
use wb_model::{
    BodyChange, Change, Error, NoteEdit, NoteId, NoteState, Op, Outcome, Place, SectionPath,
    SectionRef, Undo, WorkspaceOp, WorkspaceOutcome, workspace_inverse,
};

const ROUNDS: usize = 100;
const LISTINGS: usize = 200;
const RACES: usize = 60;

struct Two {
    scratch: Scratch,
    workspace: Workspace,
    garden: Board,
    kitchen: Board,
    note: NoteId,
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
        let scratch = Scratch::new(name);
        let workspace = scratch.workspace();
        let garden = scratch.garden();
        let kitchen = workspace
            .board(&workspace.add_board("Kitchen", None).expect("kitchen").id)
            .expect("its handle");
        section(&garden, "Beds");
        section(&kitchen, "Shelves");
        let note = common::add_note(&garden, "Plant list", "Beans.").id;
        let files = garden.folder().join("files").join(note.as_str());
        fs::create_dir_all(&files).expect("attachments");
        fs::write(files.join("map.txt"), "map").expect("an attachment");
        Two {
            scratch,
            workspace,
            garden,
            kitchen,
            note,
        }
    }

    fn count(&self, board: &Board) -> Result<usize, Error> {
        Ok(board
            .notes()?
            .iter()
            .filter(|file| file.note.id == self.note)
            .count())
    }

    fn listing(&self) -> usize {
        self.workspace
            .read(|| Ok::<_, Error>(self.count(&self.garden)? + self.count(&self.kitchen)?))
            .expect("a listing")
    }

    fn holder(&self) -> &Board {
        if self.count(&self.garden).expect("garden") == 1 {
            &self.garden
        } else {
            &self.kitchen
        }
    }

    fn other(&self, board: &Board) -> &Board {
        if board.id() == self.garden.id() {
            &self.kitchen
        } else {
            &self.garden
        }
    }

    fn move_op(&self, from: &Board) -> WorkspaceOp {
        let to = self.other(from);
        WorkspaceOp::MoveNote {
            note: self.note.clone(),
            from: from.id().clone(),
            to: to.id().clone(),
            place: Change {
                base: None,
                to: Place::default(),
            },
        }
    }

    fn whole(&self) -> String {
        let mut found = Vec::new();
        for board in [&self.garden, &self.kitchen] {
            for file in board.notes().expect("notes") {
                if file.note.id == self.note {
                    found.push((board.id().to_string(), file.note.body.clone()));
                }
            }
            for file in board.trashed().expect("trash") {
                if file.note.id == self.note {
                    found.push((format!("{} trash", board.id()), file.note.body.clone()));
                }
            }
        }
        assert_eq!(found.len(), 1, "the note is in {found:?}");
        let (place, body) = found.remove(0);
        let board = if place.starts_with("garden") {
            &self.garden
        } else {
            &self.kitchen
        };
        let attached = board.folder().join("files").join(self.note.as_str());
        let trashed = board
            .folder()
            .join(".trash")
            .join("files")
            .join(self.note.as_str());
        assert!(
            attached.join("map.txt").is_file() || trashed.join("map.txt").is_file(),
            "the attachment is not where the note is ({place})"
        );
        assert!(
            board
                .folder()
                .join(".history")
                .join(self.note.as_str())
                .is_dir(),
            "the history is not where the note is ({place})"
        );
        body
    }
}

fn moved_or_gone(answer: Result<WorkspaceOutcome, Error>) {
    match answer {
        Ok(WorkspaceOutcome::NoteMoved { .. }) | Err(Error::NoteNotFound { .. }) => {}
        other => panic!("a move answered {other:?}"),
    }
}

#[test]
fn a_note_moving_between_boards_is_listed_exactly_once_by_every_reader_of_both() {
    let two = Arc::new(Two::new("crossing-listings"));
    let mut counts = [0_usize; 3];
    for round in 0..ROUNDS {
        let start = Arc::new(Barrier::new(2));
        let mover = {
            let (two, start) = (two.clone(), start.clone());
            thread::spawn(move || {
                let from = two.holder().clone();
                start.wait();
                two.workspace.apply(two.move_op(&from)).expect("moved");
            })
        };
        start.wait();
        for _ in 0..LISTINGS {
            let seen = two.listing();
            counts[seen.min(2)] += 1;
            assert_eq!(
                seen, 1,
                "round {round}: a listing of both boards saw the note {seen} times"
            );
        }
        mover.join().expect("the mover");
    }
    assert_eq!(counts, [0, ROUNDS * LISTINGS, 0]);
}

#[test]
fn moves_both_ways_edits_and_section_changes_at_once_lose_no_text() {
    let two = Arc::new(Two::new("crossing-everything"));
    let stop = Arc::new(AtomicBool::new(false));
    let movers: Vec<_> = [true, false]
        .into_iter()
        .map(|from_garden| {
            let (two, stop) = (two.clone(), stop.clone());
            thread::spawn(move || {
                let mut moved = 0;
                for _ in 0..RACES {
                    let from = if from_garden {
                        &two.garden
                    } else {
                        &two.kitchen
                    };
                    let answer = two.workspace.apply(two.move_op(from));
                    if matches!(answer, Ok(WorkspaceOutcome::NoteMoved { .. })) {
                        moved += 1;
                    }
                    moved_or_gone(answer);
                }
                stop.store(true, Ordering::Relaxed);
                moved
            })
        })
        .collect();
    let sections = {
        let (two, stop) = (two.clone(), stop.clone());
        thread::spawn(move || {
            let mut changed = 0;
            while !stop.load(Ordering::Relaxed) {
                for (board, name) in [(&two.garden, "Beds"), (&two.kitchen, "Shelves")] {
                    let place = Place {
                        section: Some(SectionRef::Path {
                            path: SectionPath::parse(name).expect("path"),
                        }),
                        ..Place::default()
                    };
                    let op = Op::MoveNote {
                        note: two.note.clone(),
                        place: Change {
                            base: None,
                            to: place,
                        },
                    };
                    match board.apply(op) {
                        Ok(Outcome::Applied { .. }) => changed += 1,
                        Err(Error::NoteNotFound { .. }) => {}
                        other => panic!("a section change answered {other:?}"),
                    }
                }
            }
            changed
        })
    };
    let mut appended = Vec::new();
    let mut line = 0;
    while !stop.load(Ordering::Relaxed) {
        line += 1;
        let text = format!("Row {line}.");
        for board in [&two.garden, &two.kitchen] {
            let edit = NoteEdit {
                title: None,
                body: Some(BodyChange::Append { text: text.clone() }),
            };
            match board.apply(Op::EditNote {
                note: two.note.clone(),
                edit,
            }) {
                Ok(Outcome::Applied { .. }) => {
                    appended.push(text.clone());
                    break;
                }
                Err(Error::NoteNotFound { .. }) => {}
                other => panic!("an edit answered {other:?}"),
            }
        }
    }
    let moved: usize = movers
        .into_iter()
        .map(|mover| mover.join().expect("a mover"))
        .sum();
    let changed = sections.join().expect("the section changer");
    let body = two.whole();
    for text in &appended {
        assert!(body.contains(text.as_str()), "{text} was lost: {body}");
    }
    assert!(
        moved > 0 && !appended.is_empty(),
        "{moved} moves, {} edits, {changed} section changes",
        appended.len()
    );
}

#[test]
fn a_move_racing_a_removal_leaves_the_note_once_with_its_text() {
    for round in 0..RACES {
        let two = Arc::new(Two::new(&format!("crossing-removal-{round}")));
        let start = Arc::new(Barrier::new(2));
        let remover = {
            let (two, start) = (two.clone(), start.clone());
            thread::spawn(move || {
                start.wait();
                match two.garden.apply(Op::RemoveNote {
                    note: two.note.clone(),
                }) {
                    Ok(_) | Err(Error::NoteNotFound { .. }) => {}
                    Err(error) => panic!("the removal answered {error:?}"),
                }
            })
        };
        start.wait();
        moved_or_gone(two.workspace.apply(two.move_op(&two.garden)));
        remover.join().expect("the remover");
        assert_eq!(two.whole(), "Beans.", "round {round}");
        drop(two);
    }
}

fn state(board: &Board, note: &NoteId) -> NoteState {
    NoteState {
        note: board.note(note).expect("the note"),
        head: board
            .history(note)
            .expect("its history")
            .head()
            .map(|version| version.id.clone()),
    }
}

#[test]
fn a_move_followed_by_its_inverse_gives_both_boards_back() {
    let two = Two::new("crossing-inverse");
    let before_files = common::tree_bytes(two.scratch.path());
    let seen = |files: std::collections::BTreeMap<String, Vec<u8>>| {
        files
            .into_iter()
            .filter(|(path, _)| !path.contains(".locks/"))
            .collect::<std::collections::BTreeMap<_, _>>()
    };
    let before = state(&two.garden, &two.note);
    let op = WorkspaceOp::MoveNote {
        note: two.note.clone(),
        from: two.garden.id().clone(),
        to: two.kitchen.id().clone(),
        place: Change {
            base: Some(Place::of(&before.note.placement)),
            to: Place {
                section: Some(SectionRef::Path {
                    path: SectionPath::parse("Shelves").expect("path"),
                }),
                ..Place::default()
            },
        },
    };
    let outcome = two.workspace.apply(op.clone()).expect("moved");
    let after = state(&two.kitchen, &two.note);
    assert_ne!(
        seen(common::tree_bytes(two.scratch.path())),
        seen(before_files.clone())
    );
    let Some(Undo::Workspace(back)) = workspace_inverse(&op, &outcome, Some(&before), Some(&after))
    else {
        panic!("no inverse")
    };
    two.workspace.apply(back.clone()).expect("moved back");
    assert_eq!(
        seen(common::tree_bytes(two.scratch.path())),
        seen(before_files),
        "{back:?}"
    );
    two.workspace.apply(op).expect("moved again");
    two.kitchen
        .apply(Op::MoveNote {
            note: two.note.clone(),
            place: Change {
                base: None,
                to: Place::default(),
            },
        })
        .expect("moved out of its section");
    let untouched = seen(common::tree_bytes(two.scratch.path()));
    let stale = two.workspace.apply(back).expect("answered");
    assert!(
        matches!(stale, WorkspaceOutcome::Conflict { .. }),
        "{stale:?}"
    );
    assert_eq!(seen(common::tree_bytes(two.scratch.path())), untouched);
}

fn copy_op(two: &Two, to: &Board) -> WorkspaceOp {
    WorkspaceOp::CopyNote {
        note: two.note.clone(),
        from: two.garden.id().clone(),
        to: to.id().clone(),
        place: Place::default(),
    }
}

#[test]
fn a_copy_is_a_note_of_its_own_with_its_attachments_and_where_it_came_from() {
    let two = Two::new("copy-own");
    let link = format!("[map](files/{}/map.txt)", two.note);
    two.garden
        .apply(Op::EditNote {
            note: two.note.clone(),
            edit: NoteEdit {
                title: None,
                body: Some(BodyChange::Append { text: link }),
            },
        })
        .expect("a link to the attachment");
    let original = fs::read(two.garden.note_file(&two.note).expect("file").path).expect("bytes");
    let head = two
        .garden
        .history(&two.note)
        .expect("history")
        .head()
        .map(|version| version.id.clone())
        .expect("a head");
    for to in [&two.kitchen, &two.garden] {
        let copied = two.workspace.apply(copy_op(&two, to)).expect("copied");
        let WorkspaceOutcome::NoteCopied {
            note,
            of,
            board,
            attachments,
        } = copied
        else {
            panic!("{copied:?}")
        };
        assert_ne!(note.id, two.note);
        assert_eq!((&of, &board, attachments), (&two.note, to.id(), true));
        let copy = to.note(&note.id).expect("the copy");
        assert_eq!(copy.title, "Plant list");
        assert!(
            copy.body
                .contains(&format!("[map](files/{}/map.txt)", note.id)),
            "{}",
            copy.body
        );
        assert!(
            to.folder()
                .join("files")
                .join(note.id.as_str())
                .join("map.txt")
                .is_file()
        );
        let log = fs::read_to_string(
            to.folder()
                .join(".history")
                .join(note.id.as_str())
                .join("log.jsonl"),
        )
        .expect("the copy's history");
        assert_eq!(log.lines().count(), 1);
        assert!(
            log.contains(&format!(
                "\"copiedFrom\":\"garden#{}@{}\"",
                two.note,
                head.as_str()
            )),
            "{log}"
        );
    }
    assert_eq!(
        fs::read(two.garden.note_file(&two.note).expect("file").path).expect("bytes"),
        original
    );
}

#[test]
fn a_copy_followed_by_its_inverse_gives_the_boards_back() {
    let two = Two::new("copy-inverse");
    let seen = || {
        let files = common::tree_bytes(two.scratch.path());
        let live: Vec<String> = [&two.garden, &two.kitchen]
            .iter()
            .flat_map(|board| board.notes().expect("notes"))
            .map(|file| file.note.id.to_string())
            .collect();
        files
            .into_iter()
            .filter(|(path, _)| !path.contains(".locks/") && !path.contains(".trash/"))
            .filter(|(path, _)| {
                !path.contains(".history/")
                    || live
                        .iter()
                        .any(|id| path.contains(&format!(".history/{id}/")))
            })
            .filter(|(path, _)| {
                !path.contains("/files/")
                    || live
                        .iter()
                        .any(|id| path.contains(&format!("/files/{id}/")))
            })
            .collect::<std::collections::BTreeMap<_, _>>()
    };
    for to in [&two.kitchen, &two.garden] {
        let before = seen();
        let op = copy_op(&two, to);
        let outcome = two.workspace.apply(op.clone()).expect("copied");
        assert_ne!(seen(), before);
        let Some(Undo::Board { board, op: back }) = workspace_inverse(&op, &outcome, None, None)
        else {
            panic!("no inverse")
        };
        two.workspace
            .board(&board)
            .expect("the board")
            .apply(back)
            .expect("removed");
        assert_eq!(seen(), before);
    }
}
