use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::process;

pub const DEFAULT_BASE: &str = "origin/main";
const NOTES: usize = 2000;
const EDITS: usize = 60;
const WARM_UP_ROUNDS: usize = 1;
const ALLOWED_SLOWDOWN: f64 = 1.25;
const BODY_LINES: usize = 40;
const SPEED_FOLDER: &str = "target/speed";
const BUILT_WB: &str = "release/wb";

struct Timings {
    label: String,
    took: Vec<Duration>,
}

impl Timings {
    fn median(&self) -> Duration {
        let mut sorted = self.took.clone();
        sorted.sort();
        sorted[sorted.len() / 2]
    }

    fn least(&self) -> Duration {
        self.took.iter().min().copied().unwrap_or_default()
    }

    fn line(&self) -> String {
        let most = self.took.iter().max().copied().unwrap_or_default();
        format!(
            "{:<28} least {:>7.1} ms  median {:>7.1} ms  max {:>7.1} ms",
            self.label,
            milliseconds(self.least()),
            milliseconds(self.median()),
            milliseconds(most)
        )
    }
}

fn milliseconds(took: Duration) -> f64 {
    took.as_secs_f64() * 1000.0
}

pub fn edit(root: &Path, base: &str) -> ExitCode {
    match measure_edit(root, base) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(report) => {
            eprintln!("{report}");
            ExitCode::FAILURE
        }
    }
}

fn measure_edit(root: &Path, base: &str) -> Result<bool, String> {
    let commit = process::output(
        root,
        &[
            "git",
            "rev-parse",
            "--verify",
            &format!("{base}^{{commit}}"),
        ],
    )?
    .trim()
    .to_owned();
    let speed = root.join(SPEED_FOLDER);
    let base_wb = build_at_commit(root, &speed, &commit)?;
    let head_wb = build(root, &root.join("target"))?;
    let scratch = std::env::temp_dir().join(format!("wb-speed-{}", std::process::id()));
    let _ = fs::remove_dir_all(&scratch);
    let short = &commit[..commit.len().min(7)];
    let measured = (|| {
        let (template, note) = synthetic_board(&head_wb, &scratch.join("template"))?;
        println!(
            "one `wb note edit --append` on a board of {NOTES} notes, least of {EDITS}, base and head in turn, the first of each round swapped every round; load {}",
            load()
        );
        let workspaces = [scratch.join("base"), scratch.join("head")];
        for workspace in &workspaces {
            copy_folder(&template, workspace)?;
        }
        let mut took = [Vec::with_capacity(EDITS), Vec::with_capacity(EDITS)];
        let rounds = WARM_UP_ROUNDS + EDITS;
        let binaries = [&base_wb, &head_wb];
        for round in 0..rounds {
            let first = round % 2;
            for side in [first, 1 - first] {
                let edit_took = time_edit(binaries[side], &workspaces[side], &note, round)?;
                if round >= WARM_UP_ROUNDS {
                    took[side].push(edit_took);
                }
            }
        }
        for (binary, workspace) in binaries.into_iter().zip(&workspaces) {
            every_edit_landed(binary, workspace, &note, rounds)?;
        }
        let [base_took, head_took] = took;
        let base = Timings {
            label: format!("base {base} ({short})"),
            took: base_took,
        };
        let head = Timings {
            label: "head (the working tree)".to_owned(),
            took: head_took,
        };
        println!("{}", base.line());
        println!("{}", head.line());
        Ok::<_, String>((base, head))
    })();
    let _ = fs::remove_dir_all(&scratch);
    let (base, head) = measured?;
    let (ratio, passes) = verdict(&base, &head);
    println!(
        "least head / least base {ratio:.2}, limit {ALLOWED_SLOWDOWN:.2}: {}; load {}",
        if passes { "pass" } else { "FAIL" },
        load()
    );
    Ok(passes)
}

fn verdict(base: &Timings, head: &Timings) -> (f64, bool) {
    let ratio = milliseconds(head.least()) / milliseconds(base.least());
    (ratio, ratio <= ALLOWED_SLOWDOWN)
}

fn build(source: &Path, target: &Path) -> Result<PathBuf, String> {
    let status = Command::new("cargo")
        .args(["build", "--release", "--locked", "--quiet", "-p", "wb"])
        .env("CARGO_TARGET_DIR", target)
        .current_dir(source)
        .status()
        .map_err(|error| format!("cargo could not start: {error}"))?;
    if !status.success() {
        return Err(format!("building wb in {} failed", source.display()));
    }
    Ok(target.join(BUILT_WB))
}

fn build_at_commit(root: &Path, speed: &Path, commit: &str) -> Result<PathBuf, String> {
    let source = speed.join(format!("source-{commit}"));
    if !source.exists() {
        let unpacking = speed.join(format!("unpacking-{}", std::process::id()));
        let _ = fs::remove_dir_all(&unpacking);
        fs::create_dir_all(&unpacking).map_err(|error| error.to_string())?;
        let archive = Command::new("git")
            .args(["archive", "--format=tar", commit])
            .current_dir(root)
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|error| format!("git archive could not start: {error}"))?;
        let unpacked = Command::new("tar")
            .args(["-x", "-f", "-", "-C"])
            .arg(&unpacking)
            .stdin(archive.stdout.ok_or("git archive gave no output")?)
            .status()
            .map_err(|error| format!("tar could not start: {error}"))?;
        if !unpacked.success() {
            return Err(format!("unpacking {commit} failed"));
        }
        fs::rename(&unpacking, &source).map_err(|error| error.to_string())?;
    }
    build(&source, &build_folder(speed, commit))
}

fn build_folder(speed: &Path, commit: &str) -> PathBuf {
    speed.join(format!("build-{commit}"))
}

fn wb(binary: &Path, workspace: &Path, args: &[&str]) -> Result<String, String> {
    let output = Command::new(binary)
        .arg("--workspace")
        .arg(workspace)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|error| format!("{} could not start: {error}", binary.display()))?;
    if !output.status.success() {
        return Err(format!(
            "`wb {}` failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn synthetic_board(binary: &Path, workspace: &Path) -> Result<(PathBuf, String), String> {
    wb(binary, workspace, &["board", "add", "Garden"])?;
    let body: Vec<String> = (1..=BODY_LINES)
        .map(|line| format!("Row {line}: beans, peas, kale and chard along the south fence."))
        .collect();
    let added = wb(
        binary,
        workspace,
        &[
            "--board",
            "garden",
            "note",
            "add",
            "--title",
            "Harvest log",
            "--body",
            &body.join("\n\n"),
            "--json",
        ],
    )?;
    let added: Value = serde_json::from_str(&added).map_err(|error| error.to_string())?;
    let (Some(id), Some(path)) = (added["id"].as_str(), added["path"].as_str()) else {
        return Err(format!("`wb note add --json` gave no id and path: {added}"));
    };
    let text = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let board = workspace.join("garden");
    for number in 1..NOTES {
        let filler = format!("nf{number:05}");
        fs::write(
            board.join(format!("harvest-log-{filler}.md")),
            text.replace(id, &filler),
        )
        .map_err(|error| error.to_string())?;
    }
    Ok((workspace.to_path_buf(), id.to_owned()))
}

fn copy_folder(from: &Path, to: &Path) -> Result<(), String> {
    fs::create_dir_all(to).map_err(|error| error.to_string())?;
    for entry in fs::read_dir(from).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let target = to.join(entry.file_name());
        if entry.path().is_dir() {
            copy_folder(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn appended_line(round: usize) -> String {
    format!("Edit {round}: water the beds.")
}

fn every_edit_landed(
    binary: &Path,
    workspace: &Path,
    note: &str,
    rounds: usize,
) -> Result<(), String> {
    let shown = wb(
        binary,
        workspace,
        &["--board", "garden", "note", "show", note, "--json"],
    )?;
    let shown: Value = serde_json::from_str(&shown).map_err(|error| error.to_string())?;
    let body = shown["body"].as_str().unwrap_or_default();
    let missing: Vec<usize> = (0..rounds)
        .filter(|round| !body.contains(&appended_line(*round)))
        .collect();
    if missing.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "{} answered every edit, but the note lacks the lines of rounds {missing:?}",
            binary.display()
        ))
    }
}

fn time_edit(
    binary: &Path,
    workspace: &Path,
    note: &str,
    round: usize,
) -> Result<Duration, String> {
    let body = appended_line(round);
    let started = Instant::now();
    wb(
        binary,
        workspace,
        &[
            "--board", "garden", "note", "edit", note, "--append", "--body", &body,
        ],
    )?;
    Ok(started.elapsed())
}

fn load() -> String {
    process::output(Path::new("."), &["uptime"]).map_or_else(
        |_| "unknown".to_owned(),
        |uptime| {
            uptime
                .rsplit_once(':')
                .map_or(uptime.trim(), |(_, averages)| averages.trim())
                .to_owned()
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn timings(label: &str, took_ms: &[u64]) -> Timings {
        Timings {
            label: label.to_owned(),
            took: took_ms.iter().copied().map(Duration::from_millis).collect(),
        }
    }

    #[test]
    fn edits_slowed_by_the_machine_but_not_by_wb_pass() {
        let base = timings("base", &[28, 29, 30, 31, 32, 33, 34]);
        let head = timings("head", &[28, 90, 120, 160, 200, 31, 250]);
        assert!(
            verdict(&base, &head).1,
            "slowed by the machine alone, yet it failed\n{}\n{}",
            base.line(),
            head.line()
        );
    }

    #[test]
    fn each_base_commit_is_built_in_a_folder_of_its_own() {
        let speed = Path::new("target/speed");
        assert_ne!(
            build_folder(speed, "c79d9526374a42b4c3c3214590c41c8f61822821"),
            build_folder(speed, "f5ccfa6e416d7468d5657e8c8dd4050c273b081f"),
        );
    }

    #[test]
    fn a_wb_slower_at_every_edit_fails() {
        let base = timings("base", &[28, 90, 120, 160, 200, 31, 250]);
        let head = timings("head", &[68, 69, 70, 71, 72, 73, 74]);
        assert!(
            !verdict(&base, &head).1,
            "40 ms slower at every edit, yet it passed\n{}\n{}",
            base.line(),
            head.line()
        );
    }
}
