use alloc::vec::Vec;

use serde::{Deserialize, Serialize};

const ATTACHMENTS_FOLDER: &str = "files";

const FOLDERS_THAT_RUN: &[&str] = &[
    "app",
    "appex",
    "bundle",
    "framework",
    "kext",
    "mpkg",
    "pkg",
    "plugin",
    "prefpane",
    "workflow",
    "xpc",
];
const FILES_THAT_RUN: &[&str] = &[
    "action",
    "app",
    "appimage",
    "applescript",
    "bash",
    "bat",
    "cmd",
    "com",
    "command",
    "cpl",
    "csh",
    "deb",
    "desktop",
    "dmg",
    "exe",
    "fileloc",
    "fish",
    "gadget",
    "hta",
    "inetloc",
    "jar",
    "jse",
    "ksh",
    "lnk",
    "mpkg",
    "msc",
    "msi",
    "msp",
    "osascript",
    "php",
    "pif",
    "pkg",
    "pl",
    "ps1",
    "psm1",
    "py",
    "pyc",
    "rb",
    "reg",
    "rpm",
    "run",
    "scf",
    "scpt",
    "scptd",
    "scr",
    "sh",
    "shortcut",
    "terminal",
    "tool",
    "url",
    "vbe",
    "vbs",
    "webloc",
    "wsf",
    "wsh",
    "zsh",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum FileOpening {
    Opened,
    Revealed,
    Unavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileKind {
    Folder,
    File { marked_executable: bool },
}

#[must_use]
pub fn runs_when_opened(name: &str, kind: FileKind) -> bool {
    let extension = name
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .unwrap_or_default();
    match kind {
        FileKind::Folder => FOLDERS_THAT_RUN.contains(&extension.as_str()),
        FileKind::File { marked_executable } => {
            marked_executable || FILES_THAT_RUN.contains(&extension.as_str())
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotAnAttachment {
    NotAPath,
    NotPlain,
    OutsideTheFiles,
}

pub fn attachment_parts(relative: &str) -> Result<Vec<&str>, NotAnAttachment> {
    let text = relative.trim();
    let text = text.strip_prefix("./").unwrap_or(text);
    if text.is_empty() || text.contains(['\\', '\0']) || text.starts_with('/') || text.contains(':')
    {
        return Err(NotAnAttachment::NotAPath);
    }
    let parts: Vec<&str> = text.trim_end_matches('/').split('/').collect();
    if parts
        .iter()
        .any(|part| part.is_empty() || *part == "." || *part == "..")
    {
        return Err(NotAnAttachment::NotPlain);
    }
    if parts.len() < 3 || parts[0] != ATTACHMENTS_FOLDER {
        return Err(NotAnAttachment::OutsideTheFiles);
    }
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use alloc::vec;

    use super::*;

    #[test]
    fn programs_scripts_and_bundles_run_when_opened() {
        let file = FileKind::File {
            marked_executable: false,
        };
        assert!(!runs_when_opened("report.html", file));
        assert!(runs_when_opened("setup.SH", file));
        assert!(runs_when_opened("Tool.app", FileKind::Folder));
        assert!(!runs_when_opened("prototype", FileKind::Folder));
        assert!(runs_when_opened(
            "notes",
            FileKind::File {
                marked_executable: true
            }
        ));
        assert_eq!(
            serde_json::to_value(FileOpening::Unavailable).expect("json"),
            serde_json::json!("unavailable")
        );
    }

    #[test]
    fn only_a_plain_path_inside_a_notes_files_is_an_attachment() {
        assert_eq!(
            attachment_parts("./files/n1abc/report.html"),
            Ok(vec!["files", "n1abc", "report.html"])
        );
        for (written, refusal) in [
            ("", NotAnAttachment::NotAPath),
            ("/etc/passwd", NotAnAttachment::NotAPath),
            ("files\\n1abc\\x", NotAnAttachment::NotAPath),
            ("C:/files/x", NotAnAttachment::NotAPath),
            ("files/n1abc/../../board.json", NotAnAttachment::NotPlain),
            ("files//x", NotAnAttachment::NotPlain),
            ("files/n1abc", NotAnAttachment::OutsideTheFiles),
            ("assets/n1abc/x.png", NotAnAttachment::OutsideTheFiles),
        ] {
            assert_eq!(attachment_parts(written), Err(refusal), "{written}");
        }
    }
}
