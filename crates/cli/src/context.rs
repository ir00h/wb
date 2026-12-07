use std::env;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use wb_core::{Board, Machine, WORKSPACE_VARIABLE, Workspace, canonical};
use wb_model::{Author, BoardId, Error, SectionTree};

use crate::error::{Failure, Result, fail};
use crate::git;

pub const WORKSPACE_ENV: &str = WORKSPACE_VARIABLE;
pub const BOARD_ENV: &str = "WB_BOARD";
const BOARD_ID_EXAMPLE: &str = "kitchen/recipes";

pub struct Context {
    pub root: PathBuf,
    pub json: bool,
    board: Option<String>,
    cwd: PathBuf,
    machine: Option<Machine>,
}

pub struct BoardRef {
    pub id: BoardId,
    pub board: Board,
}

impl BoardRef {
    pub fn sections(&self) -> Result<SectionTree> {
        Ok(SectionTree::from_config(&self.board.config()?))
    }
}

fn board_text(text: &str) -> &str {
    text.trim().trim_matches('/')
}

fn given(value: Option<OsString>) -> Option<OsString> {
    value.filter(|value| !value.is_empty())
}

impl Context {
    pub fn new(workspace: Option<PathBuf>, board: Option<String>, json: bool) -> Result<Context> {
        let machine = Machine::from_environment();
        let Some(workspace) = given(workspace.map(OsString::from))
            .or_else(|| given(env::var_os(WORKSPACE_ENV)))
            .or_else(|| machine.as_ref().map(|machine| machine.workspace().into()))
        else {
            fail!(
                "no workspace given and no home folder known: pass --workspace or set {WORKSPACE_ENV}"
            )
        };
        let cwd = env::current_dir().unwrap_or_default();
        let root = cwd.join(workspace);
        let board = board
            .or_else(|| env::var(BOARD_ENV).ok())
            .filter(|board| !board_text(board).is_empty());
        Ok(Context {
            root,
            json,
            board,
            cwd,
            machine,
        })
    }

    pub fn cwd(&self) -> &Path {
        &self.cwd
    }

    pub fn explicit_board(&self) -> Option<&str> {
        self.board.as_deref()
    }

    pub fn machine(&self) -> Result<&Machine> {
        self.machine.as_ref().ok_or_else(|| {
            Failure(
                "no home folder is known, so there is nowhere to keep links to repositories; set HOME"
                    .to_owned(),
            )
        })
    }

    pub fn repository(&self) -> Result<PathBuf> {
        git::repository(&self.cwd).ok_or_else(|| {
            Failure(format!(
                "{} is not inside a git repository",
                self.cwd.display()
            ))
        })
    }

    pub fn linked_repositories(&self, board: &BoardRef) -> Result<Vec<String>> {
        let mut repos = board
            .board
            .config()
            .unwrap_or_default()
            .repos
            .unwrap_or_default();
        let linked = match &self.machine {
            Some(machine) => machine.repositories_of(&self.root, &board.id)?,
            None => Vec::new(),
        };
        for repository in linked {
            let known = repos
                .iter()
                .any(|written| canonical(Path::new(written)) == canonical(&repository));
            if !known {
                repos.push(repository.display().to_string());
            }
        }
        Ok(repos)
    }

    pub fn boards_linked_to(&self, repository: &Path) -> Result<Vec<BoardId>> {
        let workspace = self.workspace()?;
        let through_machine = match &self.machine {
            Some(machine) => machine.boards_linked_to(&self.root, repository)?,
            None => Vec::new(),
        };
        let mut linked = Vec::new();
        for info in workspace.boards().unwrap_or_default() {
            let Ok(board) = workspace.board(&info.id) else {
                continue;
            };
            let written = board.config().unwrap_or_default().repos.unwrap_or_default();
            let in_config = written
                .iter()
                .any(|written| canonical(Path::new(written)) == repository);
            if in_config || through_machine.contains(&info.id) {
                linked.push(info.id);
            }
        }
        Ok(linked)
    }

    pub fn workspace(&self) -> Result<Workspace> {
        Workspace::open(&self.root)
            .map(|workspace| workspace.writing_as(Author::Wb))
            .map_err(|error| match error {
            Error::WorkspaceNotFound { .. } => Failure(format!(
                "there is no workspace at {}; pass --workspace, set {WORKSPACE_ENV}, or create a board with `wb board add`",
                self.root.display()
            )),
            other => Failure::from(other),
        })
    }

    pub fn board_named(&self, text: &str) -> Result<BoardRef> {
        let workspace = self.workspace()?;
        let text = board_text(text);
        let Ok(id) = BoardId::parse(text) else {
            fail!(
                "\"{text}\" is not a board id; ids are folder paths like {BOARD_ID_EXAMPLE}{}",
                known_boards(&workspace)
            )
        };
        let board = workspace.board(&id).map_err(|error| match error {
            Error::BoardNotFound { .. } => Failure(format!(
                "there is no board {id}{}",
                known_boards(&workspace)
            )),
            other => Failure::from(other),
        })?;
        Ok(BoardRef { id, board })
    }

    pub fn board(&self) -> Result<BoardRef> {
        if let Some(id) = &self.board {
            return self.board_named(id);
        }
        let workspace = self.workspace()?;
        let Some(repository) = git::repository(&self.cwd) else {
            fail!(
                "no board given: pass --board <id> or set {BOARD_ENV}, or run inside a git repository linked to a board{}",
                known_boards(&workspace)
            )
        };
        match self.boards_linked_to(&repository)?.as_slice() {
            [one] => self.board_named(one.as_str()),
            [] => fail!(
                "no board is linked to the repository at {}: pass --board <id>, set {BOARD_ENV}, or link it with `wb board link --board <id>`{}",
                repository.display(),
                known_boards(&workspace)
            ),
            several => fail!(
                "several boards are linked to the repository at {} ({}): pass --board <id>",
                repository.display(),
                several
                    .iter()
                    .map(BoardId::as_str)
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        }
    }

    pub fn known_boards(&self) -> String {
        self.workspace()
            .map(|workspace| known_boards(&workspace))
            .unwrap_or_default()
    }
}

fn known_boards(workspace: &Workspace) -> String {
    let ids: Vec<String> = workspace
        .boards()
        .unwrap_or_default()
        .into_iter()
        .map(|board| board.id.to_string())
        .collect();
    if ids.is_empty() {
        "; the workspace has no boards yet".to_owned()
    } else {
        format!("; boards: {}", ids.join(", "))
    }
}
