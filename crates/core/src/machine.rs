use std::ffi::OsString;
use std::fs::{self, OpenOptions};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};
use wb_model::{BoardId, Error};

use crate::failure::{io_failure, malformed, not_text};

pub const WORKSPACE_VARIABLE: &str = "WHITEBOARD_WORKSPACE";
pub const APP_IDENTIFIER: &str = "dev.whiteboard.app";
const HOME_VARIABLES: [&str; 2] = ["HOME", "USERPROFILE"];
const DOCUMENTS_FOLDER: &str = "Documents";
const DEFAULT_WORKSPACE_FOLDER: &str = "Whiteboard";
const SETTINGS_FILE: &str = "settings.json";
const LINKS_FILE: &str = "links.json";
const LINKS_LOCK: &str = "links.lock";
const WORKSPACE_KEY: &str = "workspace";
const LINKS_KEY: &str = "links";
const REPOSITORY_KEY: &str = "repository";
const BOARD_KEY: &str = "board";
const UNFINISHED_SUFFIX: &str = "writing";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Machine {
    home: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Link {
    workspace: PathBuf,
    repository: PathBuf,
    board: String,
}

fn settings_base(home: &Path) -> PathBuf {
    if cfg!(target_os = "macos") {
        home.join("Library").join("Application Support")
    } else if cfg!(windows) {
        home.join("AppData").join("Roaming")
    } else {
        home.join(".config")
    }
}

#[must_use]
pub fn canonical(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

fn read_object(path: &Path) -> Result<Option<Map<String, Value>>, Error> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(io_failure(path)(error)),
    };
    let text = std::str::from_utf8(&bytes).map_err(not_text(path))?;
    if text.trim().is_empty() {
        return Ok(None);
    }
    match serde_json::from_str::<Value>(text).map_err(malformed(path))? {
        Value::Object(object) => Ok(Some(object)),
        _ => Err(Error::Malformed {
            path: path.display().to_string(),
            message: "the file holds no JSON object".to_owned(),
        }),
    }
}

fn write_object(path: &Path, object: &Map<String, Value>) -> Result<(), Error> {
    let folder = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(folder).map_err(io_failure(folder))?;
    let text = serde_json::to_string_pretty(object).map_err(malformed(path))? + "\n";
    let unfinished = path.with_extension(format!("{}.{UNFINISHED_SUFFIX}", std::process::id()));
    fs::write(&unfinished, text).map_err(io_failure(&unfinished))?;
    fs::rename(&unfinished, path).map_err(|error| {
        let _ = fs::remove_file(&unfinished);
        io_failure(path)(error)
    })
}

fn path_text(path: &Path) -> String {
    path.display().to_string()
}

impl Link {
    fn of(value: &Value) -> Option<Link> {
        let text = |key| {
            value
                .get(key)
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty())
        };
        Some(Link {
            workspace: PathBuf::from(text(WORKSPACE_KEY)?),
            repository: PathBuf::from(text(REPOSITORY_KEY)?),
            board: text(BOARD_KEY)?.to_owned(),
        })
    }

    fn value(&self) -> Value {
        json!({
            WORKSPACE_KEY: path_text(&self.workspace),
            REPOSITORY_KEY: path_text(&self.repository),
            BOARD_KEY: self.board,
        })
    }

    fn in_workspace(&self, workspace: &Path) -> bool {
        canonical(&self.workspace) == workspace
    }
}

impl Machine {
    #[must_use]
    pub fn of_home(home: &Path) -> Machine {
        Machine {
            home: home.to_path_buf(),
        }
    }

    #[must_use]
    pub fn from_environment() -> Option<Machine> {
        HOME_VARIABLES
            .iter()
            .filter_map(std::env::var_os)
            .find(|home: &OsString| !home.is_empty())
            .map(|home| Machine::of_home(Path::new(&home)))
    }

    #[must_use]
    pub fn settings_folder(&self) -> PathBuf {
        settings_base(&self.home).join(APP_IDENTIFIER)
    }

    #[must_use]
    pub fn default_workspace(&self) -> PathBuf {
        self.home
            .join(DOCUMENTS_FOLDER)
            .join(DEFAULT_WORKSPACE_FOLDER)
    }

    #[must_use]
    pub fn remembered_workspace(&self) -> Option<PathBuf> {
        read_object(&self.settings_folder().join(SETTINGS_FILE))
            .ok()
            .flatten()?
            .get(WORKSPACE_KEY)?
            .as_str()
            .filter(|text| !text.is_empty())
            .map(PathBuf::from)
    }

    #[must_use]
    pub fn workspace(&self) -> PathBuf {
        self.remembered_workspace()
            .unwrap_or_else(|| self.default_workspace())
    }

    pub fn remember_workspace(&self, folder: &Path) -> Result<(), Error> {
        let path = self.settings_folder().join(SETTINGS_FILE);
        let mut settings = read_object(&path).ok().flatten().unwrap_or_default();
        settings.insert(
            WORKSPACE_KEY.to_owned(),
            Value::from(path_text(&canonical(folder))),
        );
        write_object(&path, &settings)
    }

    fn links(&self) -> Result<Vec<Link>, Error> {
        let path = self.settings_folder().join(LINKS_FILE);
        Ok(read_object(&path)?
            .and_then(|mut object| object.remove(LINKS_KEY))
            .and_then(|links| match links {
                Value::Array(links) => Some(links.iter().filter_map(Link::of).collect()),
                _ => None,
            })
            .unwrap_or_default())
    }

    fn change_links(&self, change: impl FnOnce(&mut Vec<Link>)) -> Result<(), Error> {
        let folder = self.settings_folder();
        fs::create_dir_all(&folder).map_err(io_failure(&folder))?;
        let lock_path = folder.join(LINKS_LOCK);
        let lock = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&lock_path)
            .map_err(io_failure(&lock_path))?;
        lock.lock().map_err(io_failure(&lock_path))?;
        let mut links = self.links()?;
        let before = links.clone();
        change(&mut links);
        if links == before {
            return Ok(());
        }
        let mut object = Map::new();
        object.insert(
            LINKS_KEY.to_owned(),
            Value::Array(links.iter().map(Link::value).collect()),
        );
        write_object(&folder.join(LINKS_FILE), &object)
    }

    pub fn boards_linked_to(
        &self,
        workspace: &Path,
        repository: &Path,
    ) -> Result<Vec<BoardId>, Error> {
        let (workspace, repository) = (canonical(workspace), canonical(repository));
        Ok(self
            .links()?
            .into_iter()
            .filter(|link| {
                link.in_workspace(&workspace) && canonical(&link.repository) == repository
            })
            .filter_map(|link| BoardId::parse(&link.board).ok())
            .collect())
    }

    pub fn repositories_of(
        &self,
        workspace: &Path,
        board: &BoardId,
    ) -> Result<Vec<PathBuf>, Error> {
        let workspace = canonical(workspace);
        Ok(self
            .links()?
            .into_iter()
            .filter(|link| link.in_workspace(&workspace) && link.board == board.as_str())
            .map(|link| link.repository)
            .collect())
    }

    pub fn link(&self, workspace: &Path, repository: &Path, board: &BoardId) -> Result<(), Error> {
        let link = Link {
            workspace: canonical(workspace),
            repository: canonical(repository),
            board: board.to_string(),
        };
        self.change_links(|links| {
            if !links.contains(&link) {
                links.push(link);
            }
        })
    }

    pub fn unlink(
        &self,
        workspace: &Path,
        repository: &Path,
        board: &BoardId,
    ) -> Result<(), Error> {
        let (workspace, repository) = (canonical(workspace), canonical(repository));
        self.change_links(|links| {
            links.retain(|link| {
                !(link.in_workspace(&workspace)
                    && canonical(&link.repository) == repository
                    && link.board == board.as_str())
            });
        })
    }
}
