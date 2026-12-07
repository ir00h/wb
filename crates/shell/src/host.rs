use std::path::Path;
use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, Emitter, State};
use wb_model::{
    ApplyOp, BOARD_EVENT, BOARD_HEALTH_EVENT, Backlink, Base64Bytes, BoardHealth, BoardId,
    BoardSettings, BoardSnapshot, BoardUpdate, Boards, CallFailure, Change, CloseAnswer,
    CopiedNote, CopyNotes, CreateBoard, Error, FileOpening, Handler, MergeDraft, MergeVersions,
    NoteContent, NoteOfBoard, NoteTitles, OneBoard, Op, OpenBoard, OpenBoardFile, OpenLink,
    Outcome, Picture, ReadImage, RenameBoard, SaveBoard, SaveImage, SearchNotes, ShownHistory,
    StarterRules, TwoVersions, UpdateConfig, VersionOfNote, WorkspaceHit, WorkspaceOp, dispatch,
    picture_media_type,
};

use crate::closing::Closing;
use crate::current::{Current, within_workspace};
use crate::links::{self, Run};
use crate::watch::{BoardWatch, Publish};

const CHOOSE_WORKSPACE_TITLE: &str = "Choose the workspace folder";

pub struct Host {
    current: Current,
    watch: BoardWatch,
    closing: Arc<Closing>,
    run: Box<Run>,
}

struct Window(AppHandle);

impl Publish for Window {
    fn publish(&self, update: BoardUpdate) {
        let _ = self.0.emit(BOARD_EVENT, update);
    }

    fn health(&self, health: BoardHealth) {
        let _ = self.0.emit(BOARD_HEALTH_EVENT, health);
    }
}

impl Host {
    pub fn new(current: Current, app: AppHandle, closing: Arc<Closing>) -> Host {
        Host::serving(
            current,
            Window(app),
            Box::new(links::with_the_system),
            closing,
        )
    }

    fn serving(
        current: Current,
        publisher: impl Publish,
        run: Box<Run>,
        closing: Arc<Closing>,
    ) -> Host {
        Host {
            current,
            watch: BoardWatch::start(publisher),
            closing,
            run,
        }
    }

    fn answer(&self, call: &str, args: Value) -> Result<Value, CallFailure> {
        #[cfg(feature = "automation")]
        let write = crate::automation::Operation::of_call(call);
        let answer = dispatch(self, call, args).map_err(|failure| CallFailure {
            message: within_workspace(self.current.workspace().root(), &failure.message),
            ..failure
        });
        #[cfg(feature = "automation")]
        if let Some(write) = write {
            write.record_call(&answer);
        }
        answer
    }

    fn show_workspace(&self, folder: &Path) -> Result<String, Error> {
        let _in_flight = self.closing.operation();
        let chosen = self.current.choose(folder)?;
        self.watch.close();
        Ok(chosen)
    }
}

impl Handler for Host {
    fn list_boards(&self, (): ()) -> Result<Boards, Error> {
        Ok(Boards {
            boards: self.current.workspace().listed_boards()?,
        })
    }

    fn open_board(&self, args: OpenBoard) -> Result<BoardSnapshot, Error> {
        let workspace = self.current.workspace();
        let id = match args.board.or_else(|| self.current.first_board()) {
            Some(id) => id,
            None => workspace
                .boards()?
                .into_iter()
                .next()
                .map(|board| board.id)
                .ok_or(Error::NoBoardToOpen)?,
        };
        self.watch.open(workspace.board(&id)?, workspace.root())
    }

    fn apply(&self, args: ApplyOp) -> Result<Outcome, Error> {
        let _in_flight = self.closing.operation();
        #[cfg(feature = "automation")]
        let operation = crate::automation::Operation::of(&args.op);
        let outcome = self
            .current
            .workspace()
            .board(&args.board)
            .and_then(|board| board.apply(args.op));
        #[cfg(feature = "automation")]
        operation.record(&outcome);
        outcome
    }

    fn answer_close(&self, answer: CloseAnswer) -> Result<(), Error> {
        self.closing.answer(answer);
        Ok(())
    }

    fn load_board(&self, args: OneBoard) -> Result<Value, Error> {
        let workspace = self.current.workspace();
        let board = workspace.board(&args.board)?;
        self.watch.open(board.clone(), workspace.root())?;
        board.whole()
    }

    fn save_board(&self, args: SaveBoard) -> Result<(), Error> {
        let _in_flight = self.closing.operation();
        self.current
            .workspace()
            .board(&args.board)?
            .save_whole(&args.content)
    }

    fn load_config(&self, args: OneBoard) -> Result<Option<Value>, Error> {
        self.current.workspace().board(&args.board)?.stored_config()
    }

    fn update_config(&self, args: UpdateConfig) -> Result<Value, Error> {
        let _in_flight = self.closing.operation();
        self.current
            .workspace()
            .board(&args.board)?
            .update_config(&args.edit)
    }

    fn workspace_path(&self, (): ()) -> Result<String, Error> {
        let workspace = self.current.workspace();
        let root = workspace.root();
        Ok(std::path::absolute(root)
            .unwrap_or_else(|_| root.to_path_buf())
            .display()
            .to_string())
    }

    fn create_board(&self, args: CreateBoard) -> Result<BoardId, Error> {
        let _in_flight = self.closing.operation();
        Ok(self
            .current
            .workspace()
            .add_board(&args.name, args.parent.as_ref())?
            .id)
    }

    fn delete_board(&self, args: OneBoard) -> Result<(), Error> {
        let _in_flight = self.closing.operation();
        self.current.workspace().apply(WorkspaceOp::RemoveBoard {
            board: args.board,
            card: None,
        })?;
        Ok(())
    }

    fn duplicate_board(&self, args: OneBoard) -> Result<BoardId, Error> {
        let _in_flight = self.closing.operation();
        Ok(self.current.workspace().copy_board(&args.board)?.id)
    }

    fn rename_board(&self, args: RenameBoard) -> Result<(), Error> {
        let _in_flight = self.closing.operation();
        let settings = BoardSettings {
            name: Some(Change {
                base: None,
                to: args.name,
            }),
            hue: None,
            layout: None,
        };
        self.current
            .workspace()
            .board(&args.board)?
            .apply(Op::SetBoard { settings })?;
        Ok(())
    }

    fn note_titles(&self, args: OneBoard) -> Result<NoteTitles, Error> {
        Ok(NoteTitles(
            self.current.workspace().board(&args.board)?.note_titles()?,
        ))
    }

    fn note_file(&self, args: NoteOfBoard) -> Result<Option<String>, Error> {
        Ok(self
            .current
            .workspace()
            .board(&args.board)?
            .note_path(&args.note)?
            .map(|path| path.display().to_string()))
    }

    fn open_link(&self, args: OpenLink) -> Result<(), Error> {
        links::open(&args.address, &self.run)
    }

    fn note_history(&self, args: NoteOfBoard) -> Result<ShownHistory, Error> {
        self.current
            .workspace()
            .board(&args.board)?
            .note_history(&args.note)
    }

    fn note_version(&self, args: VersionOfNote) -> Result<NoteContent, Error> {
        self.current
            .workspace()
            .board(&args.board)?
            .note_version(&args.note, &args.v)
    }

    fn seal_note(&self, args: NoteOfBoard) -> Result<bool, Error> {
        let _in_flight = self.closing.operation();
        self.current
            .workspace()
            .board(&args.board)?
            .seal_note(&args.note)
    }

    fn move_head(&self, args: VersionOfNote) -> Result<NoteContent, Error> {
        let _in_flight = self.closing.operation();
        self.current
            .workspace()
            .board(&args.board)?
            .set_head_to(&args.note, &args.v)
    }

    fn merge_draft(&self, args: TwoVersions) -> Result<MergeDraft, Error> {
        self.current
            .workspace()
            .board(&args.board)?
            .merge_draft(&args.note, &args.a, &args.b)
    }

    fn merge_versions(&self, args: MergeVersions) -> Result<NoteContent, Error> {
        let _in_flight = self.closing.operation();
        self.current
            .workspace()
            .board(&args.board)?
            .merge_versions(&args.note, &args.a, &args.b, &args.text)
    }

    fn backlinks(&self, args: NoteOfBoard) -> Result<Vec<Backlink>, Error> {
        self.current.workspace().backlinks(&args.board, &args.note)
    }

    fn search_notes(&self, args: SearchNotes) -> Result<Vec<WorkspaceHit>, Error> {
        self.current.workspace().search_notes(
            &args.text,
            args.except.as_ref(),
            usize::try_from(args.limit).unwrap_or(usize::MAX),
        )
    }

    fn save_image(&self, args: SaveImage) -> Result<String, Error> {
        let _in_flight = self.closing.operation();
        self.current
            .workspace()
            .board(&args.board)?
            .save_image(&args.extension, &args.bytes.0)
    }

    fn read_image(&self, args: ReadImage) -> Result<Picture, Error> {
        let bytes = self
            .current
            .workspace()
            .board(&args.board)?
            .read_image(&args.name)?;
        let media_type = picture_media_type(&args.name).ok_or_else(|| Error::BadCall {
            call: "readImage".to_owned(),
            message: format!("`{}` is not the name of a picture", args.name),
        })?;
        Ok(Picture {
            media_type: media_type.to_owned(),
            bytes: Base64Bytes(bytes),
        })
    }

    fn open_board_file(&self, args: OpenBoardFile) -> Result<FileOpening, Error> {
        let opening = self
            .current
            .workspace()
            .board(&args.board)?
            .board_file(&args.path)?;
        links::open_file(&opening, &self.run)
    }

    fn starter_rules(&self, args: OneBoard) -> Result<StarterRules, Error> {
        self.current.workspace().board(&args.board)?.starter_rules()
    }

    fn copy_notes(&self, args: CopyNotes) -> Result<Vec<CopiedNote>, Error> {
        let _in_flight = self.closing.operation();
        self.current
            .workspace()
            .copy_notes(&args.board, &args.to, &args.copies)
    }

    fn foreign_workspace(&self, (): ()) -> Result<Option<String>, Error> {
        Ok(self.current.foreign())
    }

    fn named_board(&self, (): ()) -> Result<Option<BoardId>, Error> {
        Ok(self.current.first_board())
    }

    fn choose_workspace(&self, (): ()) -> Result<Option<String>, Error> {
        let Some(folder) = rfd::FileDialog::new()
            .set_title(CHOOSE_WORKSPACE_TITLE)
            .pick_folder()
        else {
            return Ok(None);
        };
        self.show_workspace(&folder).map(Some)
    }
}

#[tauri::command]
pub async fn call(
    host: State<'_, Arc<Host>>,
    call: String,
    args: Value,
) -> Result<Value, CallFailure> {
    let host = Arc::clone(&host);
    tauri::async_runtime::spawn_blocking(move || host.answer(&call, args))
        .await
        .map_err(|error| {
            CallFailure::from(Error::Io {
                path: String::new(),
                message: format!("the call stopped before it answered: {error}"),
            })
        })?
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use std::fs;
    use std::os::unix::process::ExitStatusExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, ExitStatus};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex, PoisonError};
    use std::time::Duration;

    use serde_json::{Value, json};
    use wb_core::{Board, Machine, Workspace};
    use wb_model::{
        BoardHealth, BoardId, BoardUpdate, BodyChange, Change, NoteDraft, NoteEdit, NoteId, Op,
        Outcome, dispatch, picture_media_type,
    };

    use super::Host;
    use crate::closing::Closing;
    use crate::current::Current;
    use crate::watch::Publish;

    static SCRATCH_FOLDERS: AtomicUsize = AtomicUsize::new(0);

    struct Quiet;

    impl Publish for Quiet {
        fn publish(&self, _: BoardUpdate) {}

        fn health(&self, _: BoardHealth) {}
    }

    type Ran = Arc<Mutex<Vec<Vec<String>>>>;

    struct Scratch {
        root: PathBuf,
        ran: Ran,
        host: Host,
    }

    impl Scratch {
        fn new(name: &str) -> Scratch {
            Scratch::naming(name, None)
        }

        fn naming(name: &str, named: Option<&str>) -> Scratch {
            let count = SCRATCH_FOLDERS.fetch_add(1, Ordering::Relaxed);
            let root =
                std::env::temp_dir().join(format!("wb-host-{name}-{}-{count}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).expect("a scratch folder");
            let workspace = Workspace::open(&root).expect("a workspace");
            workspace.add_board("Garden", None).expect("a board");
            workspace.add_board("Kitchen", None).expect("a board");
            let ran = Ran::default();
            let seen = Arc::clone(&ran);
            let record = move |command: &mut Command| {
                let mut line = vec![command.get_program().to_string_lossy().into_owned()];
                line.extend(
                    command
                        .get_args()
                        .map(|arg| arg.to_string_lossy().into_owned()),
                );
                seen.lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push(line);
                Ok(ExitStatus::from_raw(0))
            };
            let closing = Closing::new(|| {}, |_| {}, Duration::from_secs(1));
            let machine = Machine::of_home(&root.join("house"));
            let named = named.map(|board| BoardId::parse(board).expect("a board id"));
            let current = Current::new(&root, named, Some(machine)).expect("the shown workspace");
            let host = Host::serving(current, Quiet, Box::new(record), closing);
            Scratch { root, ran, host }
        }

        fn board(&self, name: &str) -> Board {
            let workspace = Workspace::open(&self.root).expect("a workspace");
            workspace
                .board(&BoardId::parse(name).expect("a board id"))
                .expect("a board")
        }

        fn answered(&self, call: &str, args: Value) -> Value {
            dispatch(&self.host, call, args).unwrap_or_else(|failure| {
                panic!("{call} failed: {}", failure.message);
            })
        }

        fn failure(&self, call: &str, args: Value) -> (String, String) {
            let failure = dispatch(&self.host, call, args).expect_err("the call fails");
            let written = serde_json::to_value(&failure).expect("json");
            (
                written["error"]["type"]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned(),
                failure.message,
            )
        }

        fn ran(&self) -> Vec<Vec<String>> {
            self.ran
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone()
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn add_note(board: &Board, title: &str, body: &str) -> NoteId {
        let draft = NoteDraft {
            title: title.to_owned(),
            body: body.to_owned(),
            ..NoteDraft::default()
        };
        match board.apply(Op::AddNote { draft }).expect("a note") {
            Outcome::Applied { note } => note.id,
            other => panic!("adding a note answered {other:?}"),
        }
    }

    fn write_body(board: &Board, note: &NoteId, body: &str) {
        let edit = NoteEdit {
            title: None,
            body: Some(BodyChange::Set(Change {
                base: None,
                to: body.to_owned(),
            })),
        };
        board
            .apply(Op::EditNote {
                note: note.clone(),
                edit,
            })
            .expect("a body");
    }

    fn file_of(root: &Path, note: &str) -> PathBuf {
        let folder = root.join("garden").join("files").join(note);
        fs::create_dir_all(&folder).expect("a files folder");
        folder
    }

    #[test]
    fn the_version_calls_read_seal_move_and_merge_a_notes_history() {
        let scratch = Scratch::new("versions");
        let garden = scratch.board("garden");
        let note = add_note(&garden, "Plan", "a\nb\nc");
        let of = |more: Value| {
            let mut args = json!({ "board": "garden", "note": note.as_str() });
            if let (Some(args), Some(more)) = (args.as_object_mut(), more.as_object()) {
                args.extend(more.clone());
            }
            args
        };
        let shown = scratch.answered("noteHistory", of(json!({})));
        assert_eq!(shown["head"], "v1");
        assert_eq!(shown["versions"][0]["sealed"], false);
        assert_eq!(scratch.answered("sealNote", of(json!({}))), json!(true));
        assert_eq!(scratch.answered("sealNote", of(json!({}))), json!(false));
        write_body(&garden, &note, "a\nmine\nc");
        let back = scratch.answered("moveHead", of(json!({ "v": "v1" })));
        assert_eq!(
            (back["title"].as_str(), back["body"].as_str()),
            (Some("Plan"), Some("a\nb\nc"))
        );
        write_body(&garden, &note, "a\nb\nc\nd");
        assert_eq!(
            scratch.answered("noteVersion", of(json!({ "v": "v2" })))["body"],
            "a\nmine\nc"
        );
        let draft = scratch.answered("mergeDraft", of(json!({ "a": "v2", "b": "v3" })));
        assert_eq!(
            (draft["base"].as_str(), draft["conflicts"].as_u64()),
            (Some("v1"), Some(0))
        );
        let text = draft["text"].as_str().expect("the merged text").to_owned();
        assert!(text.ends_with("a\nmine\nc\nd\n"), "{text}");
        assert_eq!(
            scratch.failure(
                "mergeVersions",
                of(json!({ "a": "v2", "b": "v3", "text": "<<<<<<< v2\nmine\n=======\nb\n>>>>>>> v3\n" }))
            ),
            (
                "conflictLeft".to_owned(),
                format!("the merged text of `{note}` still has a conflict marked (<<<<<<< … >>>>>>>); settle it first")
            )
        );
        let merged = scratch.answered(
            "mergeVersions",
            of(json!({ "a": "v2", "b": "v3", "text": text })),
        );
        assert_eq!(merged["body"], "a\nmine\nc\nd");
        let shown = scratch.answered("noteHistory", of(json!({})));
        assert_eq!(shown["head"], "v4");
        assert_eq!(shown["versions"][3]["parents"], json!(["v2", "v3"]));
        assert_eq!(
            scratch.failure("noteVersion", of(json!({ "v": "v9" }))).0,
            "versionNotFound"
        );
    }

    #[test]
    fn backlinks_and_search_reach_the_other_boards() {
        let scratch = Scratch::new("finding");
        let beds = add_note(&scratch.board("garden"), "Beds", "tomatoes in rows");
        let soup = add_note(
            &scratch.board("kitchen"),
            "Soup",
            &format!("two tomatoes from [[garden#{beds}|the beds]]"),
        );
        assert_eq!(
            scratch.answered(
                "backlinks",
                json!({ "board": "garden", "note": beds.as_str() })
            ),
            json!([{ "board": "kitchen", "id": soup.as_str(), "title": "Soup", "section": null, "label": "the beds" }])
        );
        let hits = scratch.answered(
            "searchNotes",
            json!({ "text": "tomatoes", "except": "garden", "limit": 10 }),
        );
        assert_eq!(hits.as_array().map(Vec::len), Some(1), "{hits}");
        assert_eq!(
            (hits[0]["id"].as_str(), hits[0]["boardName"].as_str()),
            (Some(soup.as_str()), Some("Kitchen"))
        );
        let everywhere = scratch.answered(
            "searchNotes",
            json!({ "text": "tomatoes", "except": null, "limit": 1 }),
        );
        assert_eq!(everywhere.as_array().map(Vec::len), Some(1));
    }

    #[test]
    fn a_picture_crosses_as_base64_and_reads_back_with_its_type() {
        let scratch = Scratch::new("pictures");
        let saved = scratch.answered(
            "saveImage",
            json!({ "board": "garden", "extension": "png", "bytes": "iVBORw0KGgo=" }),
        );
        let name = saved.as_str().expect("a picture name").to_owned();
        assert!(
            name.starts_with("assets/") && picture_media_type(&name) == Some("image/png"),
            "{name}"
        );
        assert_eq!(
            fs::read(scratch.root.join("garden").join(&name)).expect("the picture"),
            b"\x89PNG\r\n\x1a\n"
        );
        assert_eq!(
            scratch.answered("readImage", json!({ "board": "garden", "name": name })),
            json!({ "mediaType": "image/png", "bytes": "iVBORw0KGgo=" })
        );
        assert_eq!(
            scratch.failure(
                "saveImage",
                json!({ "board": "garden", "extension": "exe", "bytes": "TVo=" })
            ),
            (
                "pictureRefused".to_owned(),
                "a picture is kept only as png, jpg, gif, webp, avif or svg and not empty; this one is `exe` with 2 bytes".to_owned()
            )
        );
        assert_eq!(
            scratch
                .failure(
                    "saveImage",
                    json!({ "board": "garden", "extension": "png", "bytes": "not base64" })
                )
                .0,
            "badCall"
        );
    }

    #[test]
    fn a_board_file_is_opened_or_revealed_by_the_system() {
        let scratch = Scratch::new("files");
        let folder = file_of(&scratch.root, "n1abc");
        fs::write(folder.join("report.html"), "x").expect("a report");
        fs::write(folder.join("setup.sh"), "x").expect("a script");
        let folder = folder.canonicalize().expect("a real folder");
        let opened = |path: &str| {
            scratch.answered("openBoardFile", json!({ "board": "garden", "path": path }))
        };
        assert_eq!(opened("files/n1abc/report.html"), json!("opened"));
        assert_eq!(opened("files/n1abc/setup.sh"), json!("revealed"));
        assert_eq!(
            scratch.failure(
                "openBoardFile",
                json!({ "board": "garden", "path": "files/n1abc/../../board.json" })
            ),
            (
                "outsideBoardFiles".to_owned(),
                "\"files/n1abc/../../board.json\" is not a file in a note's folder of this board's files, so it was not opened".to_owned()
            )
        );
        let path = |name: &str| folder.join(name).display().to_string();
        assert_eq!(
            scratch.ran(),
            [
                vec!["open".to_owned(), path("report.html")],
                vec!["open".to_owned(), "-R".to_owned(), path("setup.sh")],
            ]
        );
    }

    #[test]
    fn starter_rules_and_copies_answer_for_the_named_boards() {
        let scratch = Scratch::new("copies");
        let rules = scratch.answered("starterRules", json!({ "board": "garden" }));
        assert_eq!(rules["title"], "Rules for this board");
        let plan = add_note(&scratch.board("garden"), "Plant list", "tomatoes");
        let copied = scratch.answered(
            "copyNotes",
            json!({ "board": "garden", "to": "kitchen", "copies": [{ "of": plan.as_str(), "id": "ncopied" }] }),
        );
        assert_eq!(
            (
                copied[0]["of"].as_str(),
                copied[0]["id"].as_str(),
                copied[0]["title"].as_str()
            ),
            (Some(plan.as_str()), Some("ncopied"), Some("Plant list"))
        );
        let titles = scratch.answered("noteTitles", json!({ "board": "kitchen" }));
        assert_eq!(titles, json!({ "ncopied": "Plant list" }));
    }

    #[test]
    fn every_call_serves_the_workspace_chosen_last() {
        let scratch = Scratch::new("chosen");
        add_note(&scratch.board("garden"), "Beds", "tomatoes in rows");
        let boards = |scratch: &Scratch| {
            scratch.answered("listBoards", Value::Null)["boards"]
                .as_array()
                .expect("boards")
                .iter()
                .map(|board| board["id"].as_str().unwrap_or_default().to_owned())
                .collect::<Vec<_>>()
        };
        assert_eq!(boards(&scratch), ["garden", "kitchen"]);
        scratch.answered("loadBoard", json!({ "board": "garden" }));

        let chosen = scratch.root.join("chosen");
        fs::create_dir_all(&chosen).expect("a chosen folder");
        let shed = Workspace::open(&chosen).expect("a workspace");
        let tools = shed.add_board("Tools", None).expect("a board");
        add_note(
            &shed.board(&tools.id).expect("a board"),
            "Spade",
            "tomatoes need a spade",
        );

        let shown = scratch.host.show_workspace(&chosen).expect("chosen");
        assert_eq!(shown, chosen.display().to_string());
        assert_eq!(boards(&scratch), ["tools"]);
        assert_eq!(scratch.answered("workspacePath", Value::Null), json!(shown));
        assert_eq!(
            scratch.answered("loadBoard", json!({ "board": "tools" }))["name"],
            "Tools"
        );
        assert_eq!(
            scratch.failure("loadBoard", json!({ "board": "garden" })).0,
            "boardNotFound"
        );
        let hits = scratch.answered(
            "searchNotes",
            json!({ "text": "tomatoes", "except": null, "limit": 10 }),
        );
        assert_eq!(hits.as_array().map(Vec::len), Some(1), "{hits}");
        assert_eq!(hits[0]["title"], "Spade");
        assert_eq!(
            scratch.answered("foreignWorkspace", Value::Null),
            Value::Null
        );
    }

    #[test]
    fn the_named_board_is_the_one_the_shell_was_started_with_until_another_workspace_is_shown() {
        let unnamed = Scratch::new("unnamed");
        assert_eq!(unnamed.answered("namedBoard", Value::Null), Value::Null);
        let named = Scratch::naming("named", Some("kitchen"));
        assert_eq!(named.answered("namedBoard", Value::Null), json!("kitchen"));
        let elsewhere = named.root.join("elsewhere");
        fs::create_dir_all(&elsewhere).expect("another workspace");
        named.host.show_workspace(&elsewhere).expect("shown");
        assert_eq!(named.answered("namedBoard", Value::Null), Value::Null);
    }

    #[test]
    fn a_board_that_cannot_be_opened_is_named_by_its_path_inside_the_workspace() {
        let scratch = Scratch::new("unreadable");
        fs::write(
            scratch.board("garden").folder().join("board.config.json"),
            "{ not json",
        )
        .expect("config broken");
        let failure = scratch
            .host
            .answer("loadBoard", json!({ "board": "garden" }))
            .expect_err("the board cannot be opened");
        assert!(
            failure
                .message
                .starts_with("`garden/board.config.json` cannot be read as written"),
            "{}",
            failure.message
        );
    }
}
