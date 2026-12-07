use std::path::{Path, PathBuf};
use std::sync::{PoisonError, RwLock};
use std::time::Duration;

use wb_core::{Machine, Workspace, canonical};
use wb_model::{BoardId, Error};

const LOCK_DEADLINE: Duration = Duration::from_secs(2);

struct Shown {
    workspace: Workspace,
    first_board: Option<BoardId>,
}

pub struct Current {
    shown: RwLock<Shown>,
    machine: Option<Machine>,
}

fn opened(root: &Path) -> Result<Workspace, Error> {
    Ok(Workspace::open(root)?.with_lock_deadline(LOCK_DEADLINE))
}

pub fn within_workspace(root: &Path, message: &str) -> String {
    [root.to_path_buf(), canonical(root)]
        .iter()
        .fold(message.to_owned(), |shown, root| {
            shown.replace(&format!("{}/", root.display()), "")
        })
}

fn absolute(path: &Path) -> PathBuf {
    std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf())
}

impl Current {
    pub fn new(
        root: &Path,
        first_board: Option<BoardId>,
        machine: Option<Machine>,
    ) -> Result<Current, Error> {
        Ok(Current {
            shown: RwLock::new(Shown {
                workspace: opened(root)?,
                first_board,
            }),
            machine,
        })
    }

    pub fn workspace(&self) -> Workspace {
        self.read(|shown| shown.workspace.clone())
    }

    pub fn first_board(&self) -> Option<BoardId> {
        self.read(|shown| shown.first_board.clone())
    }

    pub fn foreign(&self) -> Option<String> {
        let shown = self.read(|shown| shown.workspace.root().to_path_buf());
        let own = self.machine.as_ref().map(Machine::workspace);
        let same = own.is_some_and(|own| own == shown || canonical(&own) == canonical(&shown));
        (!same).then(|| absolute(&shown).display().to_string())
    }

    pub fn choose(&self, folder: &Path) -> Result<String, Error> {
        let machine = self.machine.as_ref().ok_or_else(|| Error::Io {
            path: folder.display().to_string(),
            message: "no home folder is known, so the chosen workspace cannot be remembered"
                .to_owned(),
        })?;
        let workspace = opened(folder)?;
        machine.remember_workspace(folder)?;
        let mut shown = self.shown.write().unwrap_or_else(PoisonError::into_inner);
        *shown = Shown {
            workspace,
            first_board: None,
        };
        Ok(absolute(folder).display().to_string())
    }

    fn read<T>(&self, read: impl FnOnce(&Shown) -> T) -> T {
        read(&self.shown.read().unwrap_or_else(PoisonError::into_inner))
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use wb_core::Machine;
    use wb_model::BoardId;

    use super::Current;

    fn scratch(name: &str) -> PathBuf {
        let path =
            std::env::temp_dir().join(format!("wb-shell-current-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("scratch folder");
        path.canonicalize().expect("scratch path")
    }

    #[test]
    fn the_workspace_is_foreign_only_when_it_is_not_the_one_wb_opens_by_itself() {
        let scratch = scratch("foreign");
        let machine = Machine::of_home(&scratch.join("house"));
        let own = machine.default_workspace();
        fs::create_dir_all(&own).expect("the documents workspace");
        let elsewhere = scratch.join("elsewhere");
        fs::create_dir_all(&elsewhere).expect("another workspace");

        let at_home = Current::new(&own, None, Some(machine.clone())).expect("opened");
        assert_eq!(at_home.foreign(), None);
        let away = Current::new(&elsewhere, None, Some(machine)).expect("opened");
        assert_eq!(away.foreign(), Some(elsewhere.display().to_string()));
        let homeless = Current::new(&own, None, None).expect("opened");
        assert_eq!(homeless.foreign(), Some(own.display().to_string()));
        fs::remove_dir_all(&scratch).expect("cleaned up");
    }

    #[test]
    fn a_chosen_workspace_is_remembered_and_shown_from_then_on() {
        let scratch = scratch("choose");
        let machine = Machine::of_home(&scratch.join("house"));
        let named = scratch.join("named");
        let chosen = scratch.join("chosen");
        for folder in [&named, &chosen] {
            fs::create_dir_all(folder).expect("a workspace");
        }
        let garden = BoardId::parse("garden").expect("board id");
        let current = Current::new(&named, Some(garden), Some(machine.clone())).expect("opened");
        assert!(current.foreign().is_some());

        assert_eq!(current.choose(&chosen), Ok(chosen.display().to_string()));
        assert_eq!(current.workspace().root(), chosen.as_path());
        assert_eq!(current.first_board(), None);
        assert_eq!(current.foreign(), None);
        assert_eq!(machine.workspace(), chosen);

        let missing = scratch.join("missing");
        assert!(current.choose(&missing).is_err());
        assert_eq!(current.workspace().root(), chosen.as_path());
        assert_eq!(machine.workspace(), chosen);
        fs::remove_dir_all(&scratch).expect("cleaned up");
    }
}
