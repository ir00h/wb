use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, Emitter, State};
use wb_core::Workspace;
use wb_model::{
    ApplyOp, BOARD_EVENT, BOARD_HEALTH_EVENT, BoardHealth, BoardId, BoardSettings, BoardSnapshot,
    BoardUpdate, Boards, CallFailure, Change, CloseAnswer, CreateBoard, Error, FileOpening,
    Handler, NoteOfBoard, NoteTitles, OneBoard, Op, OpenBoard, OpenBoardFile, OpenLink, Outcome,
    RenameBoard, SaveBoard, StarterRules, UpdateConfig, WorkspaceOp, dispatch,
};

use crate::closing::Closing;
use crate::links::{self, Run};
use crate::watch::{BoardWatch, Publish};

const LOCK_DEADLINE: Duration = Duration::from_secs(2);

pub struct Host {
    workspace: Workspace,
    first_board: Option<BoardId>,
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
    pub fn new(
        workspace: Workspace,
        first_board: Option<BoardId>,
        app: AppHandle,
        closing: Arc<Closing>,
    ) -> Host {
        Host::serving(
            workspace,
            first_board,
            Window(app),
            Box::new(links::with_the_system),
            closing,
        )
    }

    fn serving(
        workspace: Workspace,
        first_board: Option<BoardId>,
        publisher: impl Publish,
        run: Box<Run>,
        closing: Arc<Closing>,
    ) -> Host {
        Host {
            workspace: workspace.with_lock_deadline(LOCK_DEADLINE),
            first_board,
            watch: BoardWatch::start(publisher),
            closing,
            run,
        }
    }
}

impl Handler for Host {
    fn list_boards(&self, (): ()) -> Result<Boards, Error> {
        Ok(Boards {
            boards: self.workspace.listed_boards()?,
        })
    }

    fn open_board(&self, args: OpenBoard) -> Result<BoardSnapshot, Error> {
        let id = match args.board.or_else(|| self.first_board.clone()) {
            Some(id) => id,
            None => self
                .workspace
                .boards()?
                .into_iter()
                .next()
                .map(|board| board.id)
                .ok_or(Error::NoBoardToOpen)?,
        };
        self.watch.open(self.workspace.board(&id)?)
    }

    fn apply(&self, args: ApplyOp) -> Result<Outcome, Error> {
        let _in_flight = self.closing.operation();
        #[cfg(feature = "automation")]
        let operation = crate::automation::Operation::of(&args.op);
        let outcome = self
            .workspace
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
        let board = self.workspace.board(&args.board)?;
        self.watch.open(board.clone())?;
        board.whole()
    }

    fn save_board(&self, args: SaveBoard) -> Result<(), Error> {
        let _in_flight = self.closing.operation();
        self.workspace.board(&args.board)?.save_whole(&args.content)
    }

    fn load_config(&self, args: OneBoard) -> Result<Option<Value>, Error> {
        self.workspace.board(&args.board)?.stored_config()
    }

    fn update_config(&self, args: UpdateConfig) -> Result<Value, Error> {
        let _in_flight = self.closing.operation();
        self.workspace.board(&args.board)?.update_config(&args.edit)
    }

    fn workspace_path(&self, (): ()) -> Result<String, Error> {
        let root = self.workspace.root();
        Ok(std::path::absolute(root)
            .unwrap_or_else(|_| root.to_path_buf())
            .display()
            .to_string())
    }

    fn create_board(&self, args: CreateBoard) -> Result<BoardId, Error> {
        let _in_flight = self.closing.operation();
        Ok(self
            .workspace
            .add_board(&args.name, args.parent.as_ref())?
            .id)
    }

    fn delete_board(&self, args: OneBoard) -> Result<(), Error> {
        let _in_flight = self.closing.operation();
        self.workspace.apply(WorkspaceOp::RemoveBoard {
            board: args.board,
            card: None,
        })?;
        Ok(())
    }

    fn duplicate_board(&self, args: OneBoard) -> Result<BoardId, Error> {
        let _in_flight = self.closing.operation();
        Ok(self.workspace.copy_board(&args.board)?.id)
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
        self.workspace
            .board(&args.board)?
            .apply(Op::SetBoard { settings })?;
        Ok(())
    }

    fn note_titles(&self, args: OneBoard) -> Result<NoteTitles, Error> {
        Ok(NoteTitles(
            self.workspace.board(&args.board)?.note_titles()?,
        ))
    }

    fn note_file(&self, args: NoteOfBoard) -> Result<Option<String>, Error> {
        Ok(self
            .workspace
            .board(&args.board)?
            .note_path(&args.note)?
            .map(|path| path.display().to_string()))
    }

    fn open_link(&self, args: OpenLink) -> Result<(), Error> {
        links::open(&args.address, &self.run)
    }

    fn open_board_file(&self, args: OpenBoardFile) -> Result<FileOpening, Error> {
        let opening = self.workspace.board(&args.board)?.board_file(&args.path)?;
        links::open_file(&opening, &self.run)
    }

    fn starter_rules(&self, args: OneBoard) -> Result<StarterRules, Error> {
        self.workspace.board(&args.board)?.starter_rules()
    }
}

#[tauri::command]
pub async fn call(
    host: State<'_, Arc<Host>>,
    call: String,
    args: Value,
) -> Result<Value, CallFailure> {
    let host = Arc::clone(&host);
    tauri::async_runtime::spawn_blocking(move || dispatch(host.as_ref(), &call, args))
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
    use wb_core::Workspace;
    use wb_model::{BoardHealth, BoardUpdate, dispatch};

    use super::Host;
    use crate::closing::Closing;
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
            let host = Host::serving(workspace, None, Quiet, Box::new(record), closing);
            Scratch { root, ran, host }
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

    fn file_of(root: &Path, note: &str) -> PathBuf {
        let folder = root.join("garden").join("files").join(note);
        fs::create_dir_all(&folder).expect("a files folder");
        folder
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
}
