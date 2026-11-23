use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use wb_model::{
    Author, BodyChange, Error, NoteCard, NoteDraft, NoteEdit, NoteId, NoteState, Op, Outcome,
    inverse,
};

use crate::replace::hook::{Moment, at_the_next};
use crate::{ATTACHMENTS_FOLDER, Board, TRASH_FOLDER, Workspace};

static SCRATCH_FOLDERS: AtomicU32 = AtomicU32::new(0);

struct Garden {
    root: PathBuf,
    board: Board,
}

impl Garden {
    fn new(name: &str) -> Garden {
        let count = SCRATCH_FOLDERS.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!(
            "wb-core-removed-{name}-{}-{count}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("scratch folder");
        let workspace = Workspace::open(&root)
            .expect("workspace")
            .writing_as(Author::Wb);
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

    fn file_name(&self, note: &NoteId) -> String {
        self.board.note_file(note).expect("note file").name
    }

    fn files(&self) -> Vec<String> {
        let mut files = Vec::new();
        let mut folders = vec![self.folder()];
        while let Some(folder) = folders.pop() {
            for entry in fs::read_dir(&folder).expect("folder").flatten() {
                let path = entry.path();
                let name = path
                    .strip_prefix(self.folder())
                    .expect("inside the board")
                    .display()
                    .to_string();
                if name.starts_with(".locks") || name.starts_with(".history") {
                    continue;
                }
                if path.is_dir() {
                    folders.push(path);
                } else {
                    files.push(format!(
                        "{name}: {}",
                        fs::read_to_string(&path).unwrap_or_default()
                    ));
                }
            }
        }
        files.sort();
        files
    }
}

impl Drop for Garden {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn state(board: &Board, note: &NoteId) -> Option<NoteState> {
    let note = board.note(note).ok()?;
    let head = board
        .history(&note.id)
        .ok()?
        .head()
        .map(|head| head.id.clone());
    Some(NoteState { note, head })
}

#[test]
fn a_removed_note_and_its_attachments_come_back_as_they_were() {
    let garden = Garden::new("round-trip");
    let note = garden.add_note("Plant list", "Tomatoes.");
    let attachments = garden
        .folder()
        .join(ATTACHMENTS_FOLDER)
        .join(note.id.as_str());
    fs::create_dir_all(&attachments).expect("attachments");
    fs::write(attachments.join("bed map.txt"), "map\n").expect("attachment");
    let name = garden.file_name(&note.id);
    let before = garden.files();
    let before_state = state(&garden.board, &note.id);

    let remove = Op::RemoveNote {
        note: note.id.clone(),
    };
    let outcome = garden.board.apply(remove.clone()).expect("remove");
    assert!(matches!(outcome, Outcome::Applied { .. }), "{outcome:?}");
    assert!(!garden.folder().join(&name).exists());
    assert!(garden.folder().join(TRASH_FOLDER).join(&name).is_file());
    assert!(
        garden
            .folder()
            .join(TRASH_FOLDER)
            .join(ATTACHMENTS_FOLDER)
            .join(note.id.as_str())
            .join("bed map.txt")
            .is_file()
    );

    let undo = inverse(&remove, before_state.as_ref(), None).expect("an inverse");
    assert_eq!(
        undo,
        Op::RestoreNote {
            note: note.id.clone()
        }
    );
    garden.board.apply(undo.clone()).expect("restore");
    assert_eq!(garden.files(), before);

    let again = inverse(&undo, None, state(&garden.board, &note.id).as_ref()).expect("inverse");
    assert_eq!(again, remove);
}

#[test]
fn an_edit_after_a_removal_finds_no_note_and_leaves_the_trash_alone() {
    let garden = Garden::new("edit-after-remove");
    let note = garden.add_note("Plant list", "Tomatoes.");
    garden
        .board
        .apply(Op::RemoveNote {
            note: note.id.clone(),
        })
        .expect("remove");
    let before = garden.files();

    let edit = Op::EditNote {
        note: note.id.clone(),
        edit: NoteEdit {
            title: None,
            body: Some(BodyChange::Append {
                text: "Basil.".to_owned(),
            }),
        },
    };
    assert_eq!(
        garden.board.apply(edit),
        Err(Error::NoteNotFound {
            note: note.id.clone()
        })
    );
    assert_eq!(garden.files(), before);
}

#[test]
fn a_restore_onto_a_file_name_in_use_keeps_both_files() {
    let garden = Garden::new("restore-race");
    let note = garden.add_note("Plant list", "Tomatoes.");
    let name = garden.file_name(&note.id);
    garden
        .board
        .apply(Op::RemoveNote {
            note: note.id.clone(),
        })
        .expect("remove");
    let trashed =
        fs::read_to_string(garden.folder().join(TRASH_FOLDER).join(&name)).expect("trashed file");
    let written_meanwhile = "---\nid: nother1\n---\n\n# Plant list\n";
    at_the_next(Moment::BeforeTheRename, move |from| {
        let board = from
            .parent()
            .and_then(|trash| trash.parent())
            .expect("board");
        fs::write(board.join(name), written_meanwhile).expect("written meanwhile");
    });

    let refused = garden.board.apply(Op::RestoreNote {
        note: note.id.clone(),
    });
    assert!(
        matches!(refused, Err(Error::FileExists { .. })),
        "{refused:?}"
    );
    let name = garden.file_name(&NoteId::parse("nother1").expect("id"));
    assert_eq!(
        fs::read_to_string(garden.folder().join(&name)).expect("the other file"),
        written_meanwhile
    );
    assert_eq!(
        fs::read_to_string(garden.folder().join(TRASH_FOLDER).join(&name))
            .expect("still in the trash"),
        trashed
    );
}

#[test]
fn a_restore_refuses_a_note_on_the_board_and_one_the_trash_lacks() {
    let garden = Garden::new("restore-refusals");
    let note = garden.add_note("Plant list", "Tomatoes.");
    let before = garden.files();
    assert_eq!(
        garden.board.apply(Op::RestoreNote {
            note: note.id.clone()
        }),
        Err(Error::NoteOnBoard {
            note: note.id.clone()
        })
    );
    let missing = NoteId::parse("nmissing").expect("id");
    assert_eq!(
        garden.board.apply(Op::RestoreNote {
            note: missing.clone()
        }),
        Err(Error::NotInTrash { note: missing })
    );
    assert_eq!(garden.files(), before);
}

#[test]
fn a_trash_that_is_a_file_or_cannot_be_read_holds_no_notes() {
    use std::os::unix::fs::PermissionsExt;

    let garden = Garden::new("broken-trash");
    let note = garden.add_note("Plant list", "Tomatoes.");
    let trash = garden.folder().join(TRASH_FOLDER);
    let listed = |board: &Board| -> Vec<NoteId> {
        board
            .notes()
            .expect("the board lists")
            .into_iter()
            .map(|file| file.note.id)
            .collect()
    };

    fs::write(&trash, "not a folder").expect("a file where the trash goes");
    assert_eq!(listed(&garden.board), vec![note.id.clone()]);
    assert_eq!(garden.board.trashed().map(|files| files.len()), Ok(0));
    fs::remove_file(&trash).expect("the file goes");

    fs::create_dir(&trash).expect("trash folder");
    fs::set_permissions(&trash, fs::Permissions::from_mode(0o000)).expect("unreadable");
    let notes = listed(&garden.board);
    let trashed = garden.board.trashed().map(|files| files.len());
    fs::set_permissions(&trash, fs::Permissions::from_mode(0o755)).expect("readable again");
    assert_eq!(notes, vec![note.id]);
    assert_eq!(trashed, Ok(0));
}

fn failed_path(answer: Result<Outcome, Error>) -> String {
    match answer {
        Err(Error::Io { path, .. }) => path,
        other => panic!("expected an input or output failure, got {other:?}"),
    }
}

#[test]
fn a_removal_or_restore_that_fails_names_what_could_not_be_moved() {
    use std::os::unix::fs::PermissionsExt;

    let garden = Garden::new("failed-moves");
    let board = garden.folder();
    let note = garden.add_note("Plant list", "Tomatoes.");
    let attachments = board.join(ATTACHMENTS_FOLDER).join(note.id.as_str());
    fs::create_dir_all(&attachments).expect("attachments");
    fs::write(attachments.join("map.txt"), "map").expect("attachment");
    let remove = || {
        garden.board.apply(Op::RemoveNote {
            note: note.id.clone(),
        })
    };
    let restore = || {
        garden.board.apply(Op::RestoreNote {
            note: note.id.clone(),
        })
    };
    let lock = |folder: &PathBuf, mode: u32| {
        fs::set_permissions(folder, fs::Permissions::from_mode(mode)).expect("permissions");
    };

    let trash = board.join(TRASH_FOLDER);
    fs::write(&trash, "not a folder").expect("a file where the trash goes");
    assert_eq!(failed_path(remove()), trash.display().to_string());
    fs::remove_file(&trash).expect("the file goes");

    let trashed_files = trash.join(ATTACHMENTS_FOLDER);
    fs::create_dir_all(&trashed_files).expect("trashed attachments");
    lock(&trashed_files, 0o555);
    let answer = remove();
    lock(&trashed_files, 0o755);
    assert_eq!(failed_path(answer), attachments.display().to_string());

    assert!(matches!(restore(), Ok(Outcome::Applied { .. })));
    assert!(attachments.join("map.txt").is_file());
    assert!(matches!(remove(), Ok(Outcome::Applied { .. })));

    let board_files = board.join(ATTACHMENTS_FOLDER);
    lock(&board_files, 0o555);
    let answer = restore();
    lock(&board_files, 0o755);
    assert_eq!(
        failed_path(answer),
        trashed_files.join(note.id.as_str()).display().to_string()
    );

    let name = garden.file_name(&note.id);
    assert!(matches!(remove(), Ok(Outcome::Applied { .. })));
    lock(&board, 0o555);
    let answer = restore();
    lock(&board, 0o755);
    assert_eq!(failed_path(answer), trash.join(name).display().to_string());
}

#[test]
fn a_restore_of_a_note_that_never_was_leaves_no_trace_on_the_board() {
    let garden = Garden::new("restore-never-was");
    garden.add_note("Plant list", "Tomatoes.");
    let locks = || -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(garden.folder().join(".locks"))
            .map(|entries| {
                entries
                    .flatten()
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names
    };
    let before = locks();
    let missing = NoteId::parse("nmissing").expect("id");
    assert_eq!(
        garden.board.apply(Op::RestoreNote {
            note: missing.clone()
        }),
        Err(Error::NotInTrash { note: missing })
    );
    assert_eq!(locks(), before);
}
