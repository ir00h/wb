use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use wb_model::{Author, Error, NoteDraft, NoteId, Op, Outcome};

use crate::replace::hook::{Moment, at_the_next};
use crate::{
    ATTACHMENTS_FOLDER, AttachFailure, AttachRefusal, Attached, Attaching, Board, TRASH_FOLDER,
    Workspace,
};

static SCRATCH_FOLDERS: AtomicU32 = AtomicU32::new(0);
const KILLED: &str = "killed halfway";

struct Garden {
    root: PathBuf,
    board: Board,
    note: NoteId,
}

impl Garden {
    fn new(name: &str) -> Garden {
        let count = SCRATCH_FOLDERS.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!(
            "wb-core-attached-{name}-{}-{count}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("ws")).expect("scratch folder");
        let root = root.canonicalize().expect("a real path");
        let workspace = Workspace::open(&root.join("ws"))
            .expect("workspace")
            .writing_as(Author::Wb);
        let garden = workspace.add_board("Garden", None).expect("board");
        let board = workspace.board(&garden.id).expect("board handle");
        let draft = NoteDraft {
            title: "Plant list".to_owned(),
            body: "Beans.".to_owned(),
            ..NoteDraft::default()
        };
        let Ok(Outcome::Applied { note }) = board.apply(Op::AddNote { draft }) else {
            panic!("the note was not added");
        };
        let garden = Garden {
            root,
            board,
            note: note.id,
        };
        garden.write("report.html", "<p>report</p>\n");
        garden.write("proto/index.html", "index\n");
        garden.write("proto/css/site.css", "body{}\n");
        std::os::unix::fs::symlink("/etc", garden.outside("proto/css/etc")).expect("a link");
        garden
    }

    fn outside(&self, relative: &str) -> PathBuf {
        self.root.join("src").join(relative)
    }

    fn write(&self, relative: &str, text: &str) {
        let path = self.outside(relative);
        fs::create_dir_all(path.parent().expect("a folder")).expect("folder");
        fs::write(path, text).expect("written");
    }

    fn files(&self) -> PathBuf {
        self.board
            .folder()
            .join(ATTACHMENTS_FOLDER)
            .join(self.note.as_str())
    }

    fn attach(&self, relative: &[&str], replace: bool) -> Result<Attached, AttachFailure> {
        let attaching = Attaching {
            sources: relative.iter().map(|path| self.outside(path)).collect(),
            replace,
            show_pictures: false,
        };
        self.board.attach(&self.note, &attaching)
    }

    fn body(&self) -> String {
        self.board.note(&self.note).expect("the note").body
    }

    fn links_to_missing_files(&self) -> Vec<String> {
        self.body()
            .split("](")
            .skip(1)
            .filter_map(|rest| rest.split(')').next())
            .filter(|link| link.starts_with("files/"))
            .filter(|link| !self.board.folder().join(link).exists())
            .map(str::to_owned)
            .collect()
    }
}

impl Drop for Garden {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn names_in(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(folder)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

fn killed_at(garden: &Garden, moment: Moment, relative: &[&str], replace: bool) {
    at_the_next(moment, |_| panic!("{KILLED}"));
    let killed = catch_unwind(AssertUnwindSafe(|| garden.attach(relative, replace)));
    assert!(killed.is_err(), "the attach ran past {moment:?}");
}

#[test]
fn a_file_and_a_folder_are_copied_under_the_note_and_linked_once() {
    let garden = Garden::new("copied");
    let attached = garden
        .attach(&["report.html", "proto"], false)
        .expect("attached");
    assert_eq!(
        attached.skipped,
        [PathBuf::from("proto/css/etc")],
        "a link inside a folder is left out"
    );
    assert_eq!(names_in(&garden.files()), ["proto", "report.html"]);
    assert!(!garden.files().join("proto/css/etc").exists());
    assert_eq!(
        fs::read_to_string(garden.files().join("proto/css/site.css")).expect("copied"),
        "body{}\n"
    );
    let id = garden.note.as_str();
    assert_eq!(
        garden.body(),
        format!(
            "Beans.\n\n## Attachments\n\n- [report.html](files/{id}/report.html)\n- [proto](files/{id}/proto)"
        )
    );
    assert_eq!(
        names_in(&garden.board.folder().join(ATTACHMENTS_FOLDER)),
        [id],
        "nothing is left besides the note's folder"
    );
}

#[test]
fn an_attachment_of_the_same_name_is_kept_unless_it_is_replaced() {
    let garden = Garden::new("same-name");
    garden.attach(&["report.html"], false).expect("attached");
    garden.write("report.html", "<p>second</p>\n");
    assert_eq!(
        garden.attach(&["report.html"], false),
        Err(AttachFailure::Refused(AttachRefusal::AttachedAlready {
            name: "report.html".to_owned()
        }))
    );
    let replaced = garden.attach(&["report.html"], true).expect("replaced");
    assert!(replaced.files[0].replaced);
    assert_eq!(
        fs::read_to_string(garden.files().join("report.html")).expect("the new copy"),
        "<p>second</p>\n"
    );
    assert_eq!(garden.body().matches("report.html](").count(), 1);
}

#[test]
fn a_folder_replaced_by_a_file_of_its_name_is_never_missing() {
    let garden = Garden::new("folder-by-file");
    garden.attach(&["proto"], false).expect("attached");
    fs::remove_dir_all(garden.outside("proto")).expect("the folder goes");
    garden.write("proto", "now a file\n");
    garden.attach(&["proto"], true).expect("replaced");
    assert_eq!(
        fs::read_to_string(garden.files().join("proto")).expect("a file now"),
        "now a file\n"
    );
}

#[test]
fn a_note_s_own_attachment_attached_again_with_replace_is_kept() {
    let garden = Garden::new("own-attachment");
    garden.attach(&["report.html"], false).expect("attached");
    let own = garden.files().join("report.html");
    let attaching = Attaching {
        sources: vec![own.clone()],
        replace: true,
        show_pictures: false,
    };
    garden
        .board
        .attach(&garden.note, &attaching)
        .expect("attached again");
    assert_eq!(
        fs::read_to_string(&own).expect("still there"),
        "<p>report</p>\n"
    );
    assert!(garden.links_to_missing_files().is_empty());
}

#[test]
fn the_note_s_own_folder_is_copied_once_and_does_not_run_away() {
    let garden = Garden::new("own-folder");
    garden.attach(&["report.html"], false).expect("attached");
    let attaching = Attaching {
        sources: vec![garden.files()],
        ..Attaching::default()
    };
    garden
        .board
        .attach(&garden.note, &attaching)
        .expect("attached");
    let copy = garden.files().join(garden.note.as_str());
    assert_eq!(names_in(&copy), ["report.html"]);

    let all_attachments = garden.board.folder().join(ATTACHMENTS_FOLDER);
    let attaching = Attaching {
        sources: vec![all_attachments.clone()],
        ..Attaching::default()
    };
    garden
        .board
        .attach(&garden.note, &attaching)
        .expect("attached");
    let copy = garden.files().join(ATTACHMENTS_FOLDER);
    assert_eq!(names_in(&copy), [garden.note.as_str()]);
    assert_eq!(
        names_in(&copy.join(garden.note.as_str())),
        [garden.note.as_str(), "report.html"]
    );
    assert_eq!(names_in(&all_attachments), [garden.note.as_str()]);
}

#[test]
fn a_path_that_leaves_the_board_is_refused() {
    let garden = Garden::new("leaves");
    let elsewhere = garden.root.join("elsewhere");
    fs::create_dir_all(&elsewhere).expect("a folder outside");
    fs::create_dir_all(garden.board.folder().join(ATTACHMENTS_FOLDER)).expect("files");
    std::os::unix::fs::symlink(&elsewhere, garden.files()).expect("a link out");
    assert_eq!(
        garden.attach(&["report.html"], false),
        Err(AttachFailure::Refused(AttachRefusal::LeadsOutside {
            path: garden.files()
        }))
    );
    assert!(
        names_in(&elsewhere).is_empty(),
        "nothing was written outside"
    );
    assert_eq!(garden.body(), "Beans.");

    fs::remove_file(garden.files()).expect("the link goes");
    let attaching = Attaching {
        sources: vec![garden.board.folder().to_path_buf()],
        ..Attaching::default()
    };
    assert_eq!(
        garden.board.attach(&garden.note, &attaching),
        Err(AttachFailure::Refused(AttachRefusal::HoldsTheBoard {
            path: garden.board.folder().to_path_buf()
        }))
    );
}

#[test]
fn an_attach_killed_halfway_leaves_no_link_to_a_missing_file() {
    let garden = Garden::new("killed");
    killed_at(
        &garden,
        Moment::AfterTheCopy,
        &["report.html", "proto"],
        false,
    );
    assert_eq!(garden.body(), "Beans.");
    assert!(names_in(&garden.files()).is_empty());

    killed_at(
        &garden,
        Moment::AfterTheAttachmentsPlaced,
        &["report.html"],
        false,
    );
    assert_eq!(
        garden.body(),
        "Beans.",
        "the copy is there, the link is not"
    );
    assert!(garden.files().join("report.html").is_file());

    garden
        .attach(&["report.html"], false)
        .expect_err("named already");
    garden
        .attach(&["proto"], false)
        .expect("attached after the kills");
    assert!(garden.links_to_missing_files().is_empty());
    assert_eq!(
        names_in(&garden.board.folder().join(ATTACHMENTS_FOLDER)),
        [garden.note.as_str()],
        "the next attach clears what a killed one copied"
    );
}

#[test]
fn a_replacement_killed_halfway_keeps_the_linked_file() {
    let garden = Garden::new("killed-replace");
    garden.attach(&["proto"], false).expect("attached");
    killed_at(&garden, Moment::AfterTheCopy, &["proto"], true);
    assert!(garden.links_to_missing_files().is_empty());
    killed_at(&garden, Moment::AfterTheAttachmentsPlaced, &["proto"], true);
    assert!(garden.links_to_missing_files().is_empty());
    assert!(garden.files().join("proto/index.html").is_file());
}

#[test]
fn a_removed_note_takes_its_attachments_along_and_brings_them_back() {
    let garden = Garden::new("removed");
    garden
        .attach(&["report.html", "proto"], false)
        .expect("attached");
    let note = garden.note.clone();
    garden
        .board
        .apply(Op::RemoveNote { note: note.clone() })
        .expect("removed");
    let trashed = garden
        .board
        .folder()
        .join(TRASH_FOLDER)
        .join(ATTACHMENTS_FOLDER)
        .join(note.as_str());
    assert_eq!(names_in(&trashed), ["proto", "report.html"]);
    assert!(!garden.files().exists());
    assert!(matches!(
        garden.attach(&["report.html"], true),
        Err(AttachFailure::Failed(Error::NoteNotFound { .. }))
    ));

    garden
        .board
        .apply(Op::RestoreNote { note })
        .expect("restored");
    assert_eq!(names_in(&garden.files()), ["proto", "report.html"]);
    assert!(!trashed.exists());
    assert!(garden.links_to_missing_files().is_empty());
    assert_eq!(garden.body().matches("](files/").count(), 2);
}
