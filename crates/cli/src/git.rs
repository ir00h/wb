use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use wb_core::canonical;

const GIT_FOLDER: &str = ".git";
const LOCAL_BRANCHES: &str = "refs/heads/";
const REMOTE_BRANCHES: &str = "refs/remotes/";
const HEAD: &str = "HEAD";
const ORIGIN_HEAD: &str = "refs/remotes/origin/HEAD";
const DEFAULT_BRANCHES: [&str; 2] = ["refs/heads/main", "refs/heads/master"];
const CHECKED_OUT: &str = "branch refs/heads/";

pub fn repository(dir: &Path) -> Option<PathBuf> {
    let common = PathBuf::from(git(
        dir,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?);
    let repository = if common.file_name().is_some_and(|name| name == GIT_FOLDER) {
        common.parent()?.to_path_buf()
    } else {
        common
    };
    Some(canonical(&repository))
}

pub fn current_branch(dir: &Path) -> Option<String> {
    git(dir, &["symbolic-ref", "--quiet", "--short", "HEAD"]).filter(|branch| !branch.is_empty())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Branch {
    pub name: String,
    pub reference: String,
    pub local: bool,
}

impl Branch {
    fn of(reference: &str) -> Option<Branch> {
        let (name, local) = match reference.strip_prefix(LOCAL_BRANCHES) {
            Some(name) => (name, true),
            None => (
                reference.strip_prefix(REMOTE_BRANCHES)?.split_once('/')?.1,
                false,
            ),
        };
        (!name.is_empty() && name != HEAD).then(|| Branch {
            name: name.to_owned(),
            reference: reference.to_owned(),
            local,
        })
    }
}

pub fn branches(repository: &Path) -> Option<Vec<Branch>> {
    let listed = git(
        repository,
        &[
            "for-each-ref",
            "--format=%(refname)",
            LOCAL_BRANCHES,
            REMOTE_BRANCHES,
        ],
    )?;
    Some(listed.lines().filter_map(Branch::of).collect())
}

pub fn default_branch(repository: &Path, branches: &[Branch]) -> Option<Branch> {
    let remote_head = git(repository, &["symbolic-ref", "--quiet", ORIGIN_HEAD]);
    let by_reference = |reference: &str| {
        branches
            .iter()
            .find(|branch| branch.reference == reference)
            .cloned()
    };
    remote_head
        .as_deref()
        .and_then(by_reference)
        .or_else(|| DEFAULT_BRANCHES.into_iter().find_map(by_reference))
}

pub fn is_merged(repository: &Path, commit: &str, into: &str) -> bool {
    Command::new("git")
        .arg("-C")
        .arg(repository)
        .args(["merge-base", "--is-ancestor", commit, into])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

pub fn was_committed_to(repository: &Path, branch: &Branch) -> bool {
    if !branch.local {
        return true;
    }
    git(
        repository,
        &["reflog", "show", "--format=%H", &branch.reference, "--"],
    )
    .is_none_or(|log| log.lines().filter(|line| !line.is_empty()).count() != 1)
}

pub fn checked_out(repository: &Path) -> Vec<String> {
    git(repository, &["worktree", "list", "--porcelain"])
        .unwrap_or_default()
        .lines()
        .filter_map(|line| line.strip_prefix(CHECKED_OUT))
        .map(str::to_owned)
        .collect()
}

fn git(dir: &Path, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_owned())
}
