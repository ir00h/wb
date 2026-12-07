use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use wb_core::canonical;

const GIT_FOLDER: &str = ".git";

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
