use std::cell::Cell;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use wb_model::{
    Author, BodyChange, Change, Error, ExtraChange, ExtraKey, History, KeysEdit, NoteCard,
    NoteDraft, NoteEdit, NoteId, Op, Outcome, Place, SectionId, SectionRef, Tag, TagsChange,
    Version, render_content,
};

use crate::history::NoteHistory;
use crate::lock::{BoardLocks, LockKey};
use crate::replace::hook::{Moment, at_the_next, before_the_next_exchange};
use crate::{Board, Workspace};

const KILLED_WRITER: &str = "WB_TEST_KILLED_BEFORE_THE_RECORD";
const KILLED_WRITER_NOTE: &str = "WB_TEST_KILLED_BEFORE_THE_RECORD_NOTE";
const AT_ONCE: Duration = Duration::from_millis(50);
static SCRATCH_FOLDERS: AtomicU32 = AtomicU32::new(0);

struct Garden {
    root: PathBuf,
    board: Board,
}

impl Garden {
    fn new(name: &str, author: Author) -> Garden {
        let count = SCRATCH_FOLDERS.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!(
            "wb-core-versions-{name}-{}-{count}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("scratch folder");
        let workspace = Workspace::open(&root)
            .expect("workspace")
            .writing_as(author);
        let garden = workspace.add_board("Garden", None).expect("board");
        let board = workspace.board(&garden.id).expect("board handle");
        Garden { root, board }
    }

    fn folder(&self) -> PathBuf {
        self.root.join("garden")
    }

    fn add_note(&self, title: &str, body: &str) -> NoteCard {
        let draft = NoteDraft {
            title: title.to_owned(),
            body: body.to_owned(),
            ..NoteDraft::default()
        };
        match self.board.apply(Op::AddNote { draft }).expect("add note") {
            Outcome::Applied { note } => note,
            other => panic!("adding a note answered {other:?}"),
        }
    }

    fn file_of(&self, note: &NoteId) -> PathBuf {
        self.folder()
            .join(self.board.find(note).expect("note file").name)
    }

    fn history(&self, note: &NoteId) -> History {
        self.board.history(note).expect("history")
    }

    fn said(&self, note: &NoteId, version: &Version) -> String {
        NoteHistory::of(&self.folder(), note)
            .content(version)
            .expect("object")
    }

    fn says_now(&self, note: &NoteId) -> String {
        render_content(&self.board.note(note).expect("note"))
    }
}

impl Drop for Garden {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn append(note: &NoteId, text: &str) -> Op {
    Op::EditNote {
        note: note.clone(),
        edit: NoteEdit {
            title: None,
            body: Some(BodyChange::Append {
                text: text.to_owned(),
            }),
        },
    }
}

fn authors(history: &History) -> Vec<String> {
    history
        .versions()
        .iter()
        .map(|version| version.author.to_string())
        .collect()
}

fn die_as_the_writer_killed_before_its_record(root: &str) {
    let workspace = Workspace::open(Path::new(root))
        .expect("workspace")
        .writing_as(Author::Wb);
    let board = workspace
        .board(&"garden".parse().expect("board id"))
        .expect("board handle");
    let note = NoteId::parse(&std::env::var(KILLED_WRITER_NOTE).expect("note")).expect("note id");
    at_the_next(Moment::BeforeTheRecord, |_| std::process::abort());
    let _ = board.apply(append(&note, "Tuesday: kale."));
}

#[test]
fn an_edit_killed_between_the_note_and_its_version_is_recorded_by_the_next_write() {
    if let Ok(root) = std::env::var(KILLED_WRITER) {
        die_as_the_writer_killed_before_its_record(&root);
        return;
    }
    let garden = Garden::new("killed-before-the-record", Author::Wb);
    let note = garden.add_note("Harvest log", "Monday: peas.");
    let killed = Command::new(std::env::current_exe().expect("test binary"))
        .args([
            "recorded_versions::an_edit_killed_between_the_note_and_its_version_is_recorded_by_the_next_write",
            "--exact",
            "--nocapture",
        ])
        .env(KILLED_WRITER, &garden.root)
        .env(KILLED_WRITER_NOTE, note.id.as_str())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .expect("writer process");
    assert!(!killed.success(), "the writer was not killed");

    let snapshot = garden.board.snapshot().expect("the board opens");
    assert_eq!(snapshot.notes.len(), 1);
    assert_eq!(snapshot.notes[0].body, "Monday: peas.\n\nTuesday: kale.");
    let history = garden.history(&note.id);
    assert_eq!(
        history.versions().len(),
        1,
        "the killed writer recorded its version"
    );
    let unrecorded = garden.says_now(&note.id);

    garden
        .board
        .apply(append(&note.id, "Wednesday: beans."))
        .expect("the next write");
    let history = garden.history(&note.id);
    assert_eq!(authors(&history), ["wb", "outside", "wb"]);
    assert_eq!(garden.said(&note.id, &history.versions()[1]), unrecorded);
    assert_eq!(
        garden.said(&note.id, history.head().expect("head")),
        garden.says_now(&note.id)
    );
}

#[test]
fn a_text_written_from_outside_is_kept_as_a_version_before_the_next_one() {
    let garden = Garden::new("outside-edit", Author::Wb);
    let note = garden.add_note("Plant list", "Tomatoes.");
    let file = garden.file_of(&note.id);
    let by_hand = fs::read_to_string(&file)
        .expect("note file")
        .replace("Tomatoes.", "Tomatoes and basil.");
    fs::write(&file, by_hand).expect("edit by hand");
    let by_hand = garden.says_now(&note.id);

    garden
        .board
        .apply(append(&note.id, "Beans."))
        .expect("edit");

    let history = garden.history(&note.id);
    assert_eq!(authors(&history), ["wb", "outside", "wb"]);
    assert_eq!(garden.said(&note.id, &history.versions()[1]), by_hand);
    assert_eq!(
        history.versions()[2].parents,
        [history.versions()[1].id.clone()]
    );
    assert_eq!(history.head_label().as_deref(), Some("v3"));
}

#[test]
fn a_note_that_has_no_history_yet_is_captured_once_before_its_first_version() {
    let garden = Garden::new("no-history", Author::Wb);
    fs::write(
        garden.folder().join("seed-order-n0seeds.md"),
        "---\nid: n0seeds\n---\n\n# Seed order\n\nBeans.\n",
    )
    .expect("note written by another program");
    let note = NoteId::parse("n0seeds").expect("note id");
    let before = garden.says_now(&note);

    garden.board.apply(append(&note, "Peas.")).expect("edit");

    let history = garden.history(&note);
    assert_eq!(authors(&history), ["outside", "wb"]);
    assert_eq!(garden.said(&note, &history.versions()[0]), before);
    assert_eq!(
        garden.said(&note, &history.versions()[1]),
        garden.says_now(&note)
    );
}

#[test]
fn a_text_another_program_wrote_between_the_read_and_the_exchange_is_kept_as_a_version() {
    let garden = Garden::new("outside-at-the-last-moment", Author::Wb);
    let note = garden.add_note("Harvest log", "Monday: peas.");
    let file = garden.file_of(&note.id);
    let late = fs::read_to_string(&file)
        .expect("note file")
        .replace("Monday: peas.", "Monday: peas and kale.");
    at_the_next(Moment::BeforeTheLastLook, move |path| {
        fs::write(path, late).expect("late edit");
    });

    garden
        .board
        .apply(append(&note.id, "Tuesday: beans."))
        .expect("edit");

    let history = garden.history(&note.id);
    assert_eq!(authors(&history), ["wb", "outside", "wb"]);
    assert!(
        garden
            .said(&note.id, &history.versions()[1])
            .contains("Monday: peas and kale.\n")
    );
    assert!(
        garden
            .said(&note.id, &history.versions()[2])
            .ends_with("Monday: peas and kale.\n\nTuesday: beans.\n")
    );
}

#[test]
fn an_earlier_version_made_the_head_is_what_the_file_says_and_the_later_ones_stay() {
    let garden = Garden::new("set-head", Author::Wb);
    let note = garden.add_note("Plant list", "Tomatoes.");
    garden
        .board
        .apply(append(&note.id, "Basil."))
        .expect("edit");
    garden
        .board
        .apply(append(&note.id, "Beans."))
        .expect("edit");
    let first = garden.history(&note.id).versions()[0].clone();

    let outcome = garden.board.apply(head(&note.id, "v1")).expect("head");
    let Outcome::Applied { note: card } = outcome else {
        panic!("setting the head answered {outcome:?}");
    };
    assert_eq!(card.body, "Tomatoes.");
    assert_eq!(garden.says_now(&note.id), garden.said(&note.id, &first));
    let history = garden.history(&note.id);
    assert_eq!(history.versions().len(), 3);
    assert_eq!(history.head_label().as_deref(), Some("v1"));
    assert_eq!(
        fs::read_to_string(
            garden
                .folder()
                .join(".history")
                .join(note.id.as_str())
                .join("HEAD")
        )
        .expect("HEAD"),
        first.id.as_str()
    );

    garden.board.apply(append(&note.id, "Peas.")).expect("edit");
    let history = garden.history(&note.id);
    assert_eq!(history.versions().len(), 4);
    assert_eq!(history.versions()[3].parents, [first.id]);
    let third = history.versions()[2].id.to_string();
    garden
        .board
        .apply(head(&note.id, &third))
        .expect("head by id");
    assert_eq!(
        garden.board.note(&note.id).expect("note").body,
        "Tomatoes.\n\nBasil.\n\nBeans."
    );
}

#[test]
fn a_text_written_from_outside_is_kept_as_a_version_before_an_earlier_one_is_made_the_head() {
    let garden = Garden::new("set-head-after-outside", Author::Wb);
    let note = garden.add_note("Plant list", "Tomatoes.");
    garden
        .board
        .apply(append(&note.id, "Basil."))
        .expect("edit");
    let file = garden.file_of(&note.id);
    let mut by_hand = fs::read_to_string(&file).expect("note file");
    by_hand.push_str("\nWritten by an editor.\n");
    fs::write(&file, by_hand).expect("edit by hand");
    let by_hand = garden.says_now(&note.id);

    garden.board.apply(head(&note.id, "v1")).expect("head");

    let history = garden.history(&note.id);
    assert_eq!(authors(&history), ["wb", "wb", "outside"]);
    assert_eq!(garden.said(&note.id, &history.versions()[2]), by_hand);
    assert_eq!(history.head_label().as_deref(), Some("v1"));
    assert_eq!(
        garden.says_now(&note.id),
        garden.said(&note.id, &history.versions()[0])
    );
}

fn head(note: &NoteId, version: &str) -> Op {
    Op::SetHead {
        note: note.clone(),
        head: Change {
            base: None,
            to: version.to_owned(),
        },
    }
}

fn count_the_reads_of_logs(count: Rc<Cell<u32>>) {
    at_the_next(Moment::TheLogRead, move |_| {
        count.set(count.get() + 1);
        count_the_reads_of_logs(count);
    });
}

#[test]
fn an_edit_and_a_head_move_read_the_note_s_log_once() {
    let garden = Garden::new("one-read", Author::Wb);
    let note = garden.add_note("Plant list", "Tomatoes.");
    let reads = Rc::new(Cell::new(0));
    count_the_reads_of_logs(Rc::clone(&reads));

    garden
        .board
        .apply(append(&note.id, "Basil."))
        .expect("edit");
    assert_eq!(reads.get(), 1, "reads of the log by one edit");

    reads.set(0);
    garden.board.apply(head(&note.id, "v1")).expect("head");
    assert_eq!(reads.get(), 1, "reads of the log by one head move");
    assert_eq!(garden.history(&note.id).versions().len(), 2);
}

#[test]
fn setting_tags_and_keys_records_a_version_and_a_stale_base_writes_nothing() {
    let garden = Garden::new("set-keys", Author::Wb);
    let note = garden.add_note("Plant list", "Tomatoes.");
    let tags = |base: Option<&[&str]>, to: &[&str]| Op::SetKeys {
        note: note.id.clone(),
        keys: KeysEdit {
            tags: Some(TagsChange::Set(Change {
                base: base.map(Tag::list),
                to: Tag::list(to),
            })),
            extra: Some(ExtraChange::Put {
                keys: vec![ExtraKey {
                    key: "variety".to_owned(),
                    value: "San Marzano".to_owned(),
                }],
            }),
            ..KeysEdit::default()
        },
    };

    let outcome = garden
        .board
        .apply(tags(Some(&[]), &["plan", "watering"]))
        .expect("set");
    let Outcome::Applied { note: card } = outcome else {
        panic!("setting tags answered {outcome:?}");
    };
    assert_eq!(card.tags, Tag::list(&["plan", "watering"]));
    assert_eq!(
        fs::read_to_string(garden.file_of(&note.id)).expect("note file"),
        format!(
            "---\nid: {}\ntags: [plan, watering]\nvariety: San Marzano\n---\n\n# Plant list\n\nTomatoes.\n",
            note.id
        )
    );
    assert_eq!(authors(&garden.history(&note.id)), ["wb", "wb"]);

    let before = fs::read(garden.file_of(&note.id)).expect("note file");
    let outcome = garden
        .board
        .apply(tags(Some(&["plan"]), &["kale"]))
        .expect("set");
    assert!(matches!(outcome, Outcome::Conflict { .. }), "{outcome:?}");
    assert_eq!(
        fs::read(garden.file_of(&note.id)).expect("note file"),
        before
    );
    assert_eq!(garden.history(&note.id).versions().len(), 2);
}

#[test]
fn a_move_writes_only_the_placement_and_records_no_version() {
    let garden = Garden::new("move", Author::Wb);
    let beds = match garden
        .board
        .apply(Op::AddSection {
            name: "Beds".to_owned(),
            parent: None,
            note: String::new(),
            hue: None,
        })
        .expect("section")
    {
        Outcome::SectionAdded { section } => section.id,
        other => panic!("adding a section answered {other:?}"),
    };
    let note = garden.add_note("Plant list", "Tomatoes.");
    let move_to = |base: Option<Place>, section: Option<SectionRef>| Op::MoveNote {
        note: note.id.clone(),
        place: Change {
            base,
            to: Place {
                section,
                stack: Some("Pile".to_owned()),
                order: Some(1536.0),
            },
        },
    };

    let outcome = garden
        .board
        .apply(move_to(
            Some(Place::default()),
            Some(SectionRef::Id { id: beds.clone() }),
        ))
        .expect("move");
    let Outcome::Applied { note: card } = outcome else {
        panic!("a move answered {outcome:?}");
    };
    assert_eq!(card.section.as_ref(), Some(&beds));
    assert_eq!(
        fs::read_to_string(garden.file_of(&note.id)).expect("note file"),
        format!(
            "---\nid: {}\nsection: Beds\nstack: Pile\norder: 1536\n---\n\n# Plant list\n\nTomatoes.\n",
            note.id
        )
    );
    assert_eq!(garden.history(&note.id).versions().len(), 1);

    let before = fs::read(garden.file_of(&note.id)).expect("note file");
    let stale = garden
        .board
        .apply(move_to(Some(Place::default()), None))
        .expect("move");
    assert!(matches!(stale, Outcome::Conflict { .. }), "{stale:?}");
    let gone = SectionRef::Id {
        id: SectionId::parse("s9gone0").expect("id"),
    };
    assert_eq!(
        garden.board.apply(move_to(None, Some(gone.clone()))),
        Err(Error::SectionNotFound { section: gone })
    );
    assert_eq!(
        fs::read(garden.file_of(&note.id)).expect("note file"),
        before
    );
}

#[test]
fn a_head_move_based_on_a_head_that_moved_on_is_a_conflict_and_writes_nothing() {
    let garden = Garden::new("head-base", Author::Wb);
    let note = garden.add_note("Plant list", "Tomatoes.");
    garden
        .board
        .apply(append(&note.id, "Basil."))
        .expect("edit");
    let file = garden.file_of(&note.id);
    let before = fs::read(&file).expect("note file");
    let based_on = |base: &str| Op::SetHead {
        note: note.id.clone(),
        head: Change {
            base: Some(base.to_owned()),
            to: "v1".to_owned(),
        },
    };

    let outcome = garden.board.apply(based_on("v1")).expect("head");
    let Outcome::Conflict { current } = outcome else {
        panic!("a head move from a stale head answered {outcome:?}");
    };
    assert_eq!(current.body, "Tomatoes.\n\nBasil.");
    assert_eq!(fs::read(&file).expect("note file"), before);
    assert_eq!(garden.history(&note.id).head_label().as_deref(), Some("v2"));

    let outcome = garden.board.apply(based_on("v2")).expect("head");
    assert!(matches!(outcome, Outcome::Applied { .. }), "{outcome:?}");
    assert_eq!(garden.history(&note.id).head_label().as_deref(), Some("v1"));
}

#[test]
fn a_version_the_history_lacks_is_refused_and_nothing_is_written() {
    let garden = Garden::new("no-such-version", Author::Wb);
    let note = garden.add_note("Plant list", "Tomatoes.");
    let file = garden.file_of(&note.id);
    let before = fs::read(&file).expect("note file");
    let log = garden
        .folder()
        .join(".history")
        .join(note.id.as_str())
        .join("log.jsonl");
    let log_before = fs::read(&log).expect("log");

    assert_eq!(
        garden.board.apply(head(&note.id, "v9")),
        Err(Error::VersionNotFound {
            note: note.id.clone(),
            version: "v9".to_owned()
        })
    );
    assert_eq!(fs::read(&file).expect("note file"), before);
    assert_eq!(fs::read(&log).expect("log"), log_before);
}

#[test]
fn the_app_amends_its_own_open_version_and_wb_makes_one_per_change() {
    let garden = Garden::new("app-amends", Author::App);
    let note = garden.add_note("Plant list", "Tomatoes.");
    garden
        .board
        .apply(append(&note.id, "Basil."))
        .expect("edit");
    let history = garden.history(&note.id);
    assert_eq!(authors(&history), ["app"]);
    assert!(!history.versions()[0].sealed);
    assert_eq!(
        garden.said(&note.id, &history.versions()[0]),
        garden.says_now(&note.id)
    );

    let wb = Workspace::open(&garden.root)
        .expect("workspace")
        .writing_as(Author::Wb)
        .board(&"garden".parse().expect("board id"))
        .expect("board");
    wb.apply(append(&note.id, "Beans.")).expect("edit");
    garden.board.apply(append(&note.id, "Peas.")).expect("edit");
    assert_eq!(authors(&garden.history(&note.id)), ["app", "wb", "app"]);
}

#[test]
fn a_version_is_never_recorded_without_the_lock_of_its_note() {
    let garden = Garden::new("history-without-lock", Author::Wb);
    let note = garden.add_note("Plant list", "Tomatoes.");
    let other = garden.add_note("Seed order", "Beans.");
    let held = BoardLocks::of_board(&garden.folder())
        .acquire(&[LockKey::Note(other.id.clone())], AT_ONCE)
        .expect("lock");
    let history = NoteHistory::of(&garden.folder(), &note.id);

    assert!(history.record(&held, "anything", &Author::Wb).is_err());
    assert!(history.capture(&held, "anything", None).is_err());
    assert_eq!(garden.history(&note.id).versions().len(), 1);
}

#[test]
fn an_edit_never_reaches_the_history_before_its_note_file() {
    let garden = Garden::new("note-first", Author::Wb);
    let note = garden.add_note("Plant list", "Tomatoes.");
    let folder = garden.folder();
    let id = note.id.clone();
    before_the_next_exchange(move |_| {
        let history = NoteHistory::of(&folder, &id).read().expect("history");
        assert_eq!(history.versions().len(), 1, "a version was recorded first");
    });
    garden
        .board
        .apply(append(&note.id, "Basil."))
        .expect("edit");
    assert_eq!(garden.history(&note.id).versions().len(), 2);
}

#[test]
fn a_log_line_cut_off_by_a_crash_is_passed_over_and_the_next_line_starts_on_its_own() {
    let garden = Garden::new("torn-line", Author::Wb);
    let note = garden.add_note("Plant list", "Tomatoes.");
    let log = garden
        .folder()
        .join(".history")
        .join(note.id.as_str())
        .join("log.jsonl");
    let mut torn = fs::read_to_string(&log).expect("log");
    torn.push_str("{\"id\":\"1a1f");
    fs::write(&log, &torn).expect("torn line");

    garden
        .board
        .apply(append(&note.id, "Basil."))
        .expect("edit");

    let history = garden.history(&note.id);
    assert_eq!(history.versions().len(), 2);
    let written = fs::read_to_string(&log).expect("log");
    assert!(
        written.starts_with(&format!("{torn}\n{{\"id\":")),
        "{written}"
    );
}
