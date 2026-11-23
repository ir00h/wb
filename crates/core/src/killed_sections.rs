use std::cell::Cell;
use std::collections::BTreeMap;
use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::PathBuf;
use std::rc::Rc;

use wb_model::{
    Change, DraftSection, NoteDraft, Op, Outcome, Placed, SectionChange, SectionId, SectionPath,
    SectionRef, SectionTree,
};

use crate::folder;
use crate::replace::hook::{Moment, at_the_next};
use crate::{Board, Workspace};

struct Garden {
    root: PathBuf,
    board: Board,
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
        let garden = Garden { root, board };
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
            .resolve(&SectionPath::parse(path).expect("path"))
            .cloned()
            .expect("a section")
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

fn killed_at(point: usize, moment: Moment) {
    fn arm(left: Rc<Cell<usize>>, moment: Moment) {
        at_the_next(moment, move |_| {
            assert_ne!(left.get(), 0, "killed");
            left.set(left.get() - 1);
            arm(left, moment);
        });
    }
    arm(Rc::new(Cell::new(point)), moment);
}

fn unarm(moment: Moment) {
    at_the_next(moment, |_| {});
    crate::replace::hook::run(moment, std::path::Path::new(""));
}

fn every_kill_point(name: &str, change: impl Fn(&Garden) -> SectionChange, renamed: &[&str]) {
    let mut kills = 0;
    for moment in [Moment::BeforeTheLastLook, Moment::AfterTheLastLook] {
        for point in 0.. {
            let garden = Garden::new(&format!("{name}-{point}"));
            let before = garden.membership();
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
            let after = garden.membership();
            assert_eq!(
                after.len(),
                before.len() + 1,
                "point {point}: a note was lost"
            );
            for (id, section) in &before {
                assert_eq!(
                    after.get(id),
                    Some(section),
                    "point {point}: note {id} changed section"
                );
            }
            let finished = renamed.iter().all(|path| {
                garden
                    .sections()
                    .resolve(&SectionPath::parse(path).expect("path"))
                    .is_some()
            });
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
        &["Plots / Raised"],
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
        &["Shed / Beds / Raised"],
    );
}
