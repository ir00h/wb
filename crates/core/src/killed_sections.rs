use std::cell::Cell;
use std::collections::BTreeMap;
use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::PathBuf;
use std::rc::Rc;
use std::time::Duration;

use wb_model::{
    Change, DraftSection, NoteDraft, Op, Outcome, Placed, SectionChange, SectionId, SectionPath,
    SectionRef, SectionTree, section_inverse,
};

use crate::folder;
use crate::replace::hook::{Moment, at_the_next};
use crate::{Board, Workspace};

struct Garden {
    root: PathBuf,
    board: Board,
    impatient: Board,
}

impl Garden {
    fn new(name: &str) -> Garden {
        let root =
            std::env::temp_dir().join(format!("wb-core-killed-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("scratch folder");
        let workspace = Workspace::open(&root).expect("workspace");
        let garden = workspace.add_board("Garden", None).expect("board");
        let board = workspace.board(&garden.id).expect("board");
        let impatient = Workspace::open(&root)
            .expect("workspace")
            .with_lock_deadline(Duration::from_millis(50))
            .board(&garden.id)
            .expect("board");
        let garden = Garden {
            root,
            board,
            impatient,
        };
        let beds = garden.section("Beds", None);
        garden.section("Raised", Some(&beds));
        garden.section("Shed", None);
        for (count, path) in [(6, "Beds"), (3, "Beds / Raised"), (2, "Shed")] {
            for number in 0..count {
                garden.note(&format!("{path} {number}"), path);
            }
        }
        garden
    }

    fn section(&self, name: &str, parent: Option<&SectionId>) -> SectionId {
        let op = Op::AddSection {
            name: name.to_owned(),
            parent: parent.map(|id| SectionRef::Id { id: id.clone() }),
            note: String::new(),
            hue: None,
        };
        match self.board.apply(op).expect("section") {
            Outcome::SectionAdded { section } => section.id,
            other => panic!("{other:?}"),
        }
    }

    fn note(&self, title: &str, path: &str) {
        let draft = NoteDraft {
            title: title.to_owned(),
            section: DraftSection::Named {
                section: SectionRef::Path {
                    path: SectionPath::parse(path).expect("path"),
                },
            },
            ..NoteDraft::default()
        };
        self.board.apply(Op::AddNote { draft }).expect("note");
    }

    fn sections(&self) -> SectionTree {
        SectionTree::from_config(&self.board.config().expect("config"))
    }

    fn id_of(&self, path: &str) -> SectionId {
        self.sections()
            .of_note_line(&SectionPath::parse(path).expect("path"))
            .cloned()
            .expect("a section")
    }

    fn has(&self, path: &str) -> bool {
        self.sections()
            .of_note_line(&SectionPath::parse(path).expect("path"))
            .is_some()
    }

    fn membership(&self) -> BTreeMap<String, Option<SectionId>> {
        let sections = self.sections();
        folder::scan(self.board.folder())
            .expect("scan")
            .notes
            .into_iter()
            .map(|found| {
                let section =
                    found
                        .note
                        .placement
                        .section
                        .as_ref()
                        .map(|path| match sections.place(path) {
                            Placed::Current(id) => id,
                            other => panic!("{} names {path}, which is {other:?}", found.note.id),
                        });
                (found.note.id.to_string(), section)
            })
            .collect()
    }
}

impl Drop for Garden {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

pub(crate) fn killed_at(point: usize, moment: Moment) {
    fn arm(left: Rc<Cell<usize>>, moment: Moment) {
        at_the_next(moment, move |_| {
            assert_ne!(left.get(), 0, "killed");
            left.set(left.get() - 1);
            arm(left, moment);
        });
    }
    arm(Rc::new(Cell::new(point)), moment);
}

pub(crate) fn unarm(moment: Moment) {
    at_the_next(moment, |_| {});
    crate::replace::hook::run(moment, std::path::Path::new(""));
}

fn every_kill_point(
    name: &str,
    change: impl Fn(&Garden) -> SectionChange,
    moves: &[(&str, Option<&str>)],
    finished: impl Fn(&Garden) -> bool,
) {
    let mut kills = 0;
    for moment in [Moment::BeforeTheLastLook, Moment::AfterTheLastLook] {
        for point in 0.. {
            let garden = Garden::new(&format!("{name}-{point}"));
            let before = garden.membership();
            let goes_to: BTreeMap<SectionId, Option<SectionId>> = moves
                .iter()
                .map(|(from, to)| (garden.id_of(from), to.map(|to| garden.id_of(to))))
                .collect();
            let change = change(&garden);
            killed_at(point, moment);
            let board = garden.board.clone();
            let applied = catch_unwind(AssertUnwindSafe(|| {
                board.apply(Op::ChangeSection { change })
            }));
            unarm(moment);
            let draft = NoteDraft {
                title: "After".to_owned(),
                section: DraftSection::NoSection,
                ..NoteDraft::default()
            };
            garden
                .board
                .apply(Op::AddNote { draft })
                .expect("the next writing command");
            let config = garden.board.config().expect("config");
            assert!(
                config.former_paths.is_empty()
                    && config
                        .section_entries()
                        .iter()
                        .all(|entry| entry.former_paths.is_empty()),
                "point {point}: the next command left former paths: {config:?}"
            );
            let finished = finished(&garden);
            let mut after = garden.membership();
            assert_eq!(
                after.len(),
                before.len() + 1,
                "point {point}: a note was lost"
            );
            after.retain(|id, _| before.contains_key(id));
            let expected: BTreeMap<String, Option<SectionId>> = if finished {
                before
                    .iter()
                    .map(|(id, section)| {
                        let section = match section.as_ref().and_then(|id| goes_to.get(id)) {
                            Some(to) => to.clone(),
                            None => section.clone(),
                        };
                        (id.clone(), section)
                    })
                    .collect()
            } else {
                before.clone()
            };
            assert_eq!(
                after, expected,
                "point {point}: notes are not where they belong"
            );
            if applied.is_ok() {
                assert!(finished, "the change itself did not finish");
                break;
            }
            kills += 1;
        }
    }
    assert!(kills > 20, "only {kills} kill points were reached");
}

#[test]
fn a_rename_killed_at_any_point_is_finished_by_the_next_writing_command() {
    every_kill_point(
        "rename",
        |garden| SectionChange::Rename {
            section: garden.id_of("Beds"),
            name: Change {
                base: None,
                to: "Plots".to_owned(),
            },
        },
        &[],
        |garden| garden.has("Plots / Raised"),
    );
}

#[test]
fn a_move_killed_at_any_point_is_finished_by_the_next_writing_command() {
    every_kill_point(
        "move",
        |garden| SectionChange::Move {
            section: garden.id_of("Beds"),
            parent: Change {
                base: None,
                to: Some(garden.id_of("Shed")),
            },
        },
        &[],
        |garden| garden.has("Shed / Beds / Raised"),
    );
}

#[test]
fn a_removal_killed_at_any_point_is_finished_by_the_next_writing_command() {
    every_kill_point(
        "remove",
        |garden| SectionChange::Remove {
            section: garden.id_of("Beds"),
            recursive: true,
            move_to: Some(garden.id_of("Shed")),
        },
        &[("Beds", Some("Shed")), ("Beds / Raised", Some("Shed"))],
        |garden| !garden.has("Beds"),
    );
}

#[test]
fn a_removal_to_no_section_killed_at_any_point_is_finished_by_the_next_writing_command() {
    every_kill_point(
        "remove-top",
        |garden| SectionChange::Remove {
            section: garden.id_of("Beds"),
            recursive: true,
            move_to: None,
        },
        &[("Beds", None), ("Beds / Raised", None)],
        |garden| !garden.has("Beds"),
    );
}

fn files(garden: &Garden) -> BTreeMap<String, String> {
    fs::read_dir(garden.board.folder())
        .expect("the board")
        .flatten()
        .filter(|entry| entry.path().is_file())
        .map(|entry| {
            let text = fs::read_to_string(entry.path()).expect("a file");
            (entry.file_name().to_string_lossy().into_owned(), text)
        })
        .collect()
}

fn rewritten_by_another_writer(folder: &std::path::Path, from: &str, to: &str) {
    for entry in fs::read_dir(folder).expect("the board").flatten() {
        let path = entry.path();
        if path.extension().is_none_or(|extension| extension != "md") {
            continue;
        }
        let text = fs::read_to_string(&path).expect("a note");
        let lines: Vec<String> = text
            .lines()
            .map(|line| match line.strip_prefix("section: ") {
                Some(path) if path.starts_with(from) => format!("section: {to}"),
                _ => line.to_owned(),
            })
            .collect();
        fs::write(&path, lines.join("\n") + "\n").expect("a note");
    }
}

#[test]
fn a_removal_answers_every_note_it_moved_though_another_writer_rewrote_them() {
    let garden = Garden::new("moved-by-another");
    let before = files(&garden);
    let config_before = garden.board.config().expect("config");
    let change = SectionChange::Remove {
        section: garden.id_of("Beds"),
        recursive: true,
        move_to: Some(garden.id_of("Shed")),
    };
    let folder = garden.board.folder().to_path_buf();
    at_the_next(Moment::BeforeTheLastLook, move |_| {
        at_the_next(Moment::BeforeTheLastLook, move |_| {
            rewritten_by_another_writer(&folder, "Beds", "Shed");
        });
    });
    let outcome = garden
        .board
        .apply(Op::ChangeSection {
            change: change.clone(),
        })
        .expect("the removal");
    unarm(Moment::BeforeTheLastLook);
    let Outcome::SectionsChanged { moved, .. } = outcome else {
        panic!("{outcome:?}");
    };
    assert_eq!(moved.len(), 9, "{moved:?}");
    let config_after = garden.board.config().expect("config");
    let inverse =
        section_inverse(&change, &config_before, &config_after, &moved).expect("an inverse");
    garden
        .board
        .apply(Op::ChangeSection { change: inverse })
        .expect("the inverse");
    assert_eq!(files(&garden), before);
}

fn lines_under(folder: &std::path::Path, section: &str) -> usize {
    fs::read_dir(folder)
        .expect("the board")
        .flatten()
        .filter_map(|entry| fs::read_to_string(entry.path()).ok())
        .filter(|text| {
            text.lines()
                .any(|line| line.starts_with(&format!("section: {section}")))
        })
        .count()
}

#[test]
fn a_writing_command_during_a_section_change_leaves_its_sweep_to_it() {
    let garden = Garden::new("one-sweep");
    let change = SectionChange::Rename {
        section: garden.id_of("Beds"),
        name: Change {
            base: None,
            to: "Plots".to_owned(),
        },
    };
    let (folder, other) = (
        garden.board.folder().to_path_buf(),
        garden.impatient.clone(),
    );
    let seen = Rc::new(Cell::new(None));
    let kept = Rc::clone(&seen);
    at_the_next(Moment::AfterANoteFollowed, move |_| {
        let draft = NoteDraft {
            title: "Meanwhile".to_owned(),
            section: DraftSection::NoSection,
            ..NoteDraft::default()
        };
        other.apply(Op::AddNote { draft }).expect("the add");
        kept.set(Some(lines_under(&folder, "Beds")));
    });
    garden
        .board
        .apply(Op::ChangeSection { change })
        .expect("the rename");
    unarm(Moment::AfterANoteFollowed);
    assert_eq!(seen.get(), Some(8), "the add swept notes beside the rename");
    assert_eq!(lines_under(garden.board.folder(), "Plots"), 9);
}

#[test]
fn a_path_an_unfinished_change_still_names_is_given_to_no_section_until_its_sweep_is_done() {
    let garden = Garden::new("held-path");
    let shed = garden.id_of("Shed");
    let change = SectionChange::Rename {
        section: garden.id_of("Beds"),
        name: Change {
            base: None,
            to: "Plots".to_owned(),
        },
    };
    let other = garden.impatient.clone();
    let answers = Rc::new(std::cell::RefCell::new(Vec::new()));
    let kept = Rc::clone(&answers);
    at_the_next(Moment::AfterANoteFollowed, move |_| {
        let add = Op::AddSection {
            name: "Beds".to_owned(),
            parent: None,
            note: String::new(),
            hue: None,
        };
        let rename = Op::ChangeSection {
            change: SectionChange::Rename {
                section: shed,
                name: Change {
                    base: None,
                    to: "beds".to_owned(),
                },
            },
        };
        for op in [add, rename] {
            kept.borrow_mut().push(other.apply(op));
        }
    });
    garden
        .board
        .apply(Op::ChangeSection { change })
        .expect("the rename");
    unarm(Moment::AfterANoteFollowed);
    let answers = answers.borrow();
    assert_eq!(answers.len(), 2);
    for answer in answers.iter() {
        assert!(
            matches!(answer, Err(wb_model::Error::Busy { what, .. }) if what.contains("\"Beds\"") || what.contains("\"beds\"")),
            "{answer:?}"
        );
    }
    assert!(!garden.has("Beds"));
    assert!(garden.has("Shed"));
    assert_eq!(lines_under(garden.board.folder(), "Plots"), 9);
    assert_eq!(lines_under(garden.board.folder(), "Shed"), 2);
}

#[test]
fn notes_a_killed_sweep_rewrote_are_flushed_before_the_next_command_drops_its_record() {
    let garden = Garden::new("flushed-after-a-kill");
    let change = SectionChange::Rename {
        section: garden.id_of("Beds"),
        name: Change {
            base: None,
            to: "Plots".to_owned(),
        },
    };
    at_the_next(Moment::TheVolumeFlushed, |_| {
        panic!("killed before the flush")
    });
    let killed = catch_unwind(AssertUnwindSafe(|| {
        garden.board.apply(Op::ChangeSection { change })
    }));
    assert!(killed.is_err());
    assert_eq!(lines_under(garden.board.folder(), "Plots"), 9);
    assert!(garden.sections().has_former_paths());
    let _before = crate::replace::hook::seen_since_the_last_look();
    garden.note("Seeds", "Shed");
    let seen = crate::replace::hook::seen_since_the_last_look();
    let flushed = seen
        .iter()
        .position(|(moment, _)| *moment == Moment::TheVolumeFlushed);
    let record_dropped = seen.iter().position(|(moment, path)| {
        *moment == Moment::BeforeTheLastLook && path.ends_with(wb_model::CONFIG_FILE)
    });
    assert!(!garden.sections().has_former_paths());
    assert!(
        flushed.is_some_and(|flushed| record_dropped.is_some_and(|dropped| flushed < dropped)),
        "{seen:?}"
    );
}

#[test]
fn every_note_a_sweep_rewrote_is_on_its_way_to_the_disk_before_the_former_paths_go() {
    let garden = Garden::new("flushed");
    let change = SectionChange::Rename {
        section: garden.id_of("Beds"),
        name: Change {
            base: None,
            to: "Plots".to_owned(),
        },
    };
    let _before = crate::replace::hook::seen_since_the_last_look();
    garden
        .board
        .apply(Op::ChangeSection { change })
        .expect("the rename");
    let seen = crate::replace::hook::seen_since_the_last_look();
    let at = |wanted: Moment| seen.iter().position(|(moment, _)| *moment == wanted);
    let sent = seen
        .iter()
        .filter(|(moment, _)| *moment == Moment::SentToTheDisk)
        .count();
    let last_config_write = seen.iter().rposition(|(moment, path)| {
        *moment == Moment::BeforeTheLastLook && path.ends_with(wb_model::CONFIG_FILE)
    });
    assert_eq!(sent, 9, "{seen:?}");
    let flushed = at(Moment::TheVolumeFlushed).expect("one flush of the volume");
    let last_sent = seen
        .iter()
        .rposition(|(moment, _)| *moment == Moment::SentToTheDisk)
        .expect("sent");
    assert!(last_sent < flushed, "{seen:?}");
    assert!(
        last_config_write.is_some_and(|written| flushed < written),
        "{seen:?}"
    );
}
