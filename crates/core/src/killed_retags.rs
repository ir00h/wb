use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::Duration;

use wb_model::{Change, DraftSection, KeysEdit, NoteDraft, NoteId, Op, Tag, TagLook, TagsChange};

use crate::killed_sections::{killed_at, unarm};
use crate::replace::hook::{Moment, at_the_next};
use crate::{Board, Workspace};

const PLAN_HUE: f64 = 120.0;
const EDITED_MEANWHILE: &str = "Edited meanwhile.";

struct Garden {
    root: PathBuf,
    board: Board,
    impatient: Board,
}

fn tag(name: &str) -> Tag {
    Tag::new(name).expect("a tag")
}

impl Garden {
    fn new(name: &str) -> Garden {
        let root =
            std::env::temp_dir().join(format!("wb-core-retags-{name}-{}", std::process::id()));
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
        for (count, tags) in [
            (5, vec!["plan"]),
            (3, vec!["pots", "plan"]),
            (2, vec!["plan", "crop"]),
            (2, vec!["pots"]),
            (1, vec![]),
        ] {
            for number in 0..count {
                garden.note(&format!("{} {number}", tags.join(" ")), &tags);
            }
        }
        garden
            .board
            .colour_tags(
                &[TagLook {
                    name: tag("plan"),
                    hue: Some(PLAN_HUE),
                }],
                &[],
            )
            .expect("coloured");
        garden
    }

    fn note(&self, title: &str, tags: &[&str]) {
        let draft = NoteDraft {
            title: title.to_owned(),
            section: DraftSection::NoSection,
            tags: tags.iter().map(ToString::to_string).collect(),
            ..NoteDraft::default()
        };
        self.board.apply(Op::AddNote { draft }).expect("note");
    }

    fn tags_on_disk(&self) -> BTreeMap<NoteId, Vec<Tag>> {
        crate::folder::scan(self.board.folder())
            .expect("scan")
            .notes
            .into_iter()
            .map(|found| (found.note.id, found.note.tags))
            .collect()
    }

    fn is_coloured(&self, name: &str) -> bool {
        self.board
            .config()
            .expect("config")
            .tag_colours()
            .iter()
            .any(|entry| entry.name == name)
    }
}

impl Drop for Garden {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn renamed(tags: &[Tag], from: &Tag, to: Option<&Tag>) -> Vec<Tag> {
    let mut out: Vec<Tag> = Vec::new();
    for now in tags
        .iter()
        .filter_map(|tag| if tag == from { to } else { Some(tag) })
    {
        if !out.contains(now) {
            out.push(now.clone());
        }
    }
    out
}

fn every_kill_point(name: &str, to: Option<&str>) {
    let (from, to) = (tag("plan"), to.map(tag));
    let mut kills = 0;
    for moment in [Moment::BeforeTheLastLook, Moment::AfterTheLastLook] {
        for point in 0.. {
            let garden = Garden::new(&format!("{name}-{point}"));
            let before = garden.tags_on_disk();
            killed_at(point, moment);
            let board = garden.board.clone();
            let applied = catch_unwind(AssertUnwindSafe(|| board.retag(&from, to.as_ref())));
            unarm(moment);
            garden.note("After", &[]);
            let config = garden.board.config().expect("config");
            assert!(
                config.retags.is_empty(),
                "point {point}: the next command left the record of the rename: {:?}",
                config.retags
            );
            let finished = !garden.is_coloured("plan");
            let mut after = garden.tags_on_disk();
            assert_eq!(
                after.len(),
                before.len() + 1,
                "point {point}: a note was lost"
            );
            after.retain(|id, _| before.contains_key(id));
            let expected: BTreeMap<NoteId, Vec<Tag>> = if finished {
                before
                    .iter()
                    .map(|(id, tags)| (id.clone(), renamed(tags, &from, to.as_ref())))
                    .collect()
            } else {
                before.clone()
            };
            assert_eq!(
                after, expected,
                "point {point}: tags are not as they belong"
            );
            if applied.is_ok() {
                assert!(finished, "the rename itself did not finish");
                break;
            }
            kills += 1;
        }
    }
    assert!(kills > 10, "only {kills} kill points were reached");
}

#[test]
fn a_tag_rename_killed_at_any_point_is_finished_by_the_next_writing_command() {
    every_kill_point("rename", Some("harvest"));
}

#[test]
fn a_tag_rename_onto_a_tag_notes_carry_killed_at_any_point_is_finished_by_the_next_writing_command()
{
    every_kill_point("merge", Some("crop"));
}

#[test]
fn a_tag_removal_killed_at_any_point_is_finished_by_the_next_writing_command() {
    every_kill_point("remove", None);
}

fn edited_meanwhile(path: &Path) {
    let text = fs::read_to_string(path).expect("a note");
    fs::write(path, format!("{}\n{EDITED_MEANWHILE}\n", text.trim_end())).expect("a note");
}

fn edit_each_note_once_as_it_is_retagged(done: Rc<RefCell<BTreeSet<PathBuf>>>) {
    at_the_next(Moment::BeforeTheLastLook, move |path| {
        let is_a_note = path.extension().is_some_and(|extension| extension == "md");
        if is_a_note && done.borrow_mut().insert(path.to_path_buf()) {
            edited_meanwhile(path);
        }
        edit_each_note_once_as_it_is_retagged(done);
    });
}

#[test]
fn a_tag_rename_racing_edits_of_the_same_notes_keeps_both() {
    let garden = Garden::new("racing-files");
    let (from, to) = (tag("plan"), tag("harvest"));
    let carried: BTreeSet<NoteId> = garden
        .tags_on_disk()
        .into_iter()
        .filter(|(_, tags)| tags.contains(&from))
        .map(|(id, _)| id)
        .collect();
    let done = Rc::new(RefCell::new(BTreeSet::new()));
    edit_each_note_once_as_it_is_retagged(Rc::clone(&done));
    let answered = garden.board.retag(&from, Some(&to)).expect("the rename");
    unarm(Moment::BeforeTheLastLook);
    assert_eq!(answered.into_iter().collect::<BTreeSet<_>>(), carried);
    assert_eq!(done.borrow().len(), carried.len());
    for id in &carried {
        let note = garden.board.note(id).expect("the note");
        assert!(
            note.tags.contains(&to) && !note.tags.contains(&from),
            "{note:?}"
        );
        assert!(note.body.ends_with(EDITED_MEANWHILE), "{note:?}");
    }
}

#[test]
fn a_tag_rename_racing_tag_changes_of_the_same_notes_keeps_both() {
    let garden = Garden::new("racing-commands");
    let (from, to) = (tag("plan"), tag("harvest"));
    let all: Vec<NoteId> = garden.tags_on_disk().into_keys().collect();
    let other = garden.impatient.clone();
    let edits = all.clone();
    let answers = Rc::new(RefCell::new(Vec::new()));
    let kept = Rc::clone(&answers);
    at_the_next(Moment::AfterANoteFollowed, move |_| {
        for note in edits {
            let keys = KeysEdit {
                tags: Some(TagsChange::Adjust {
                    add: vec![tag("watered")],
                    remove: Vec::new(),
                }),
                source: Some(Change {
                    base: None,
                    to: "garden diary".to_owned(),
                }),
                extra: None,
            };
            kept.borrow_mut()
                .push(other.apply(Op::SetKeys { note, keys }));
        }
    });
    garden.board.retag(&from, Some(&to)).expect("the rename");
    unarm(Moment::AfterANoteFollowed);
    assert_eq!(answers.borrow().len(), all.len());
    for answer in answers.borrow().iter() {
        assert!(answer.is_ok(), "{answer:?}");
    }
    let config = garden.board.config().expect("config");
    assert!(config.retags.is_empty(), "{:?}", config.retags);
    for (id, tags) in garden.tags_on_disk() {
        assert!(!tags.contains(&from), "{id} still carries plan: {tags:?}");
        assert!(
            tags.contains(&tag("watered")),
            "{id} lost its edit: {tags:?}"
        );
        let note = garden.board.note(&id).expect("the note");
        assert_eq!(note.source, "garden diary", "{id}");
    }
}

#[test]
fn readers_see_the_new_name_on_notes_a_killed_rename_has_not_reached() {
    let garden = Garden::new("seen");
    let (from, to) = (tag("plan"), tag("harvest"));
    at_the_next(Moment::AfterANoteFollowed, |_| panic!("killed"));
    let board = garden.board.clone();
    let killed = catch_unwind(AssertUnwindSafe(|| board.retag(&from, Some(&to))));
    assert!(killed.is_err());
    let on_disk = garden.tags_on_disk();
    assert!(on_disk.values().any(|tags| tags.contains(&from)));
    for file in garden.board.notes().expect("notes") {
        assert!(!file.note.tags.contains(&from), "{:?}", file.note);
    }
    let snapshot = garden.board.snapshot().expect("snapshot");
    assert!(snapshot.notes.iter().all(|card| !card.tags.contains(&from)));
    assert_eq!(
        snapshot
            .notes
            .iter()
            .filter(|card| card.tags.contains(&to))
            .count(),
        10
    );
}
