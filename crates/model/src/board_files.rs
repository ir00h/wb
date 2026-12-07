use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};

use crate::hash::sha256_hex;

pub const ASSETS_FOLDER: &str = "assets";
const ATTACHMENTS_FOLDER: &str = "files";
const PICTURE_NAME_HEX_DIGITS: usize = 16;
const NAME_MARKS: &str = "._-";

struct PictureKind {
    written: &'static str,
    kept: &'static str,
    media: &'static str,
}

const PICTURE_EXTENSIONS: &[PictureKind] = &[
    PictureKind {
        written: "png",
        kept: "png",
        media: "image/png",
    },
    PictureKind {
        written: "jpg",
        kept: "jpg",
        media: "image/jpeg",
    },
    PictureKind {
        written: "jpeg",
        kept: "jpg",
        media: "image/jpeg",
    },
    PictureKind {
        written: "gif",
        kept: "gif",
        media: "image/gif",
    },
    PictureKind {
        written: "webp",
        kept: "webp",
        media: "image/webp",
    },
    PictureKind {
        written: "avif",
        kept: "avif",
        media: "image/avif",
    },
    PictureKind {
        written: "svg",
        kept: "svg",
        media: "image/svg+xml",
    },
];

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

fn picture_kind(extension: &str) -> Option<&'static PictureKind> {
    let wanted = extension
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase();
    PICTURE_EXTENSIONS
        .iter()
        .find(|kind| kind.written == wanted)
}

#[must_use]
pub fn picture_extension(extension: &str) -> Option<&'static str> {
    picture_kind(extension).map(|kind| kind.kept)
}

#[must_use]
pub fn picture_media_type(name: &str) -> Option<&'static str> {
    let (_, extension) = name.rsplit_once('.')?;
    picture_kind(extension).map(|kind| kind.media)
}

#[must_use]
pub fn picture_name(bytes: &[u8], extension: &str) -> Option<String> {
    let extension = picture_extension(extension)?;
    if bytes.is_empty() {
        return None;
    }
    let hash = sha256_hex(bytes);
    Some(format!("{}.{extension}", &hash[..PICTURE_NAME_HEX_DIGITS]))
}

#[must_use]
pub fn is_picture_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name
            .chars()
            .all(|letter| letter.is_ascii_alphanumeric() || NAME_MARKS.contains(letter))
        && name
            .rsplit_once('.')
            .is_some_and(|(_, extension)| picture_extension(extension).is_some())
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

    #[test]
    fn a_picture_is_named_by_its_bytes() {
        let name = picture_name(b"png bytes", "PNG").expect("a name");
        assert_eq!(name, picture_name(b"png bytes", "png").expect("a name"));
        assert_ne!(name, picture_name(b"other bytes", "png").expect("a name"));
        assert_eq!(name.rsplit_once('.').map(|(_, kept)| kept), Some("png"));
        assert_eq!(
            picture_name(b"x", "jpeg")
                .and_then(|name| name.rsplit_once('.').map(|(_, kept)| kept.to_owned()))
                .as_deref(),
            Some("jpg")
        );
        assert_eq!(picture_name(b"x", "exe"), None);
        assert_eq!(picture_name(b"", "png"), None);
    }

    #[test]
    fn a_picture_carries_the_media_type_of_its_extension() {
        assert_eq!(picture_media_type("0a1b.png"), Some("image/png"));
        assert_eq!(picture_media_type("0a1b.JPG"), Some("image/jpeg"));
        assert_eq!(picture_media_type("0a1b.svg"), Some("image/svg+xml"));
        assert_eq!(picture_media_type("0a1b.exe"), None);
        assert_eq!(picture_media_type("png"), None);
    }

    #[test]
    fn a_picture_name_never_leaves_its_folder() {
        assert!(is_picture_name("0a1b2c3d4e5f6a7b.png"));
        for name in ["../board.json", "a/b.png", ".hidden.png", "x.exe", "", "x"] {
            assert!(!is_picture_name(name), "{name}");
        }
    }
}
