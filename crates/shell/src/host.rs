use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, Emitter, State};
use wb_core::Workspace;
use wb_model::{
    ApplyOp, BOARD_EVENT, BOARD_HEALTH_EVENT, BoardHealth, BoardId, BoardSettings, BoardSnapshot,
    BoardUpdate, Boards, CallFailure, Change, CloseAnswer, CreateBoard, Error, Handler,
    NoteOfBoard, NoteTitles, OneBoard, Op, OpenBoard, OpenLink, Outcome, RenameBoard, SaveBoard,
    UpdateConfig, WorkspaceOp, dispatch,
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
