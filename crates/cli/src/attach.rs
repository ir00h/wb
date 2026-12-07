use std::path::PathBuf;

use clap::Args;
use serde::Serialize;
use wb_core::{AttachFailure, AttachRefusal, Attached, Attaching};
use wb_model::{Error, NoteId};

use crate::context::Context;
use crate::error::{Failure, Result};
use crate::note::{not_found, note_ref};
use crate::output::emit;

pub const ABOUT: &str = "Copy files or folders into the board and link them from a note";

pub const LONG_ABOUT: &str = "Copy files or folders into the board, under files/<note id>/<name>, and link each from the note under a `## Attachments` heading (made once): `- [name](files/<id>/<name>)`. In the app a click on such a link opens the file with its program, or a folder in Finder; programs, app bundles and scripts are only shown in Finder.

An attachment of the same name is refused unless --force replaces it. Links inside an attached folder are left out of the copy. With --embed a picture (png, jpg, gif, webp, avif, svg) is also stored as the app stores pictures and shown in the note. Deleting, restoring and moving the note to another board (`wb note rm | restore | mv --to-board`) take its attachments along.

JSON: {id, board, note, files: [{name, link, path, folder, replaced, picture}], skipped: [path]}";

pub const EXAMPLES: &str = "Examples:
  wb --workspace boards --board garden attach n3 report.html
  wb --workspace boards --board garden attach n3 prototype/ screenshot.png --embed
  wb --workspace boards --board garden attach n3 report.html --force";

#[derive(Args)]
pub struct AttachArgs {
    #[arg(help = "The note: `id`, or `board#id`")]
    note: String,
    #[arg(
        required = true,
        value_name = "PATH",
        help = "The files and folders to attach"
    )]
    paths: Vec<PathBuf>,
    #[arg(long, help = "Replace an attachment of the same name")]
    force: bool,
    #[arg(long, help = "Also show attached pictures in the note")]
    embed: bool,
}

#[derive(Debug, Serialize)]
struct Answer {
    id: String,
    board: String,
    note: PathBuf,
    files: Vec<Copied>,
    skipped: Vec<PathBuf>,
}

#[derive(Debug, Serialize)]
struct Copied {
    name: String,
    link: String,
    path: PathBuf,
    folder: bool,
    replaced: bool,
    picture: Option<String>,
}

pub fn run(cx: &Context, args: &AttachArgs) -> Result<()> {
    emit(cx.json, &attach(cx, args)?, render)
}

fn attach(cx: &Context, args: &AttachArgs) -> Result<Answer> {
    let (board, id) = note_ref(cx, &args.note)?;
    let Ok(note) = NoteId::parse(&id) else {
        return Err(not_found(&board, &id));
    };
    let here = std::env::current_dir().unwrap_or_default();
    let attaching = Attaching {
        sources: args.paths.iter().map(|path| here.join(path)).collect(),
        replace: args.force,
        show_pictures: args.embed,
    };
    let Attached {
        note: path,
        files,
        skipped,
    } = board
        .board
        .attach(&note, &attaching)
        .map_err(|failure| match failure {
            AttachFailure::Failed(Error::NoteNotFound { .. }) => not_found(&board, &id),
            AttachFailure::Failed(other) => Failure::from(other),
            AttachFailure::Refused(refusal) => Failure(sentence(&note, &refusal)),
        })?;
    Ok(Answer {
        id,
        board: board.id.to_string(),
        note: path,
        files: files
            .into_iter()
            .map(|file| Copied {
                name: file.name,
                link: file.link,
                path: file.path,
                folder: file.folder,
                replaced: file.replaced,
                picture: file.picture,
            })
            .collect(),
        skipped,
    })
}

fn sentence(note: &NoteId, refusal: &AttachRefusal) -> String {
    match refusal {
        AttachRefusal::NothingAt { path } => format!("there is nothing at {}", path.display()),
        AttachRefusal::NoUsableName { path } => format!("{} has no usable name", path.display()),
        AttachRefusal::TwoNamed { name } => format!(
            "two of the paths are called {name}; attach them to the note one at a time, or rename one"
        ),
        AttachRefusal::HoldsTheBoard { path } => format!(
            "{} holds the board itself and cannot be attached to it",
            path.display()
        ),
        AttachRefusal::AttachedAlready { name } => format!(
            "the note has an attachment called {name} already (files/{note}/{name}); pass --force to replace it"
        ),
        AttachRefusal::NotAPicture { extension } => {
            format!("\"{extension}\" is not a supported image")
        }
        AttachRefusal::LeadsOutside { path } => format!(
            "{} leads outside the board, so nothing was attached",
            path.display()
        ),
        AttachRefusal::NoteWentAway { folder } => format!(
            "the note {note} went away while its attachments were copied; they are in {}",
            folder.display()
        ),
    }
}

fn render(answer: &Answer) -> String {
    let mut out = vec![format!("Attached to {}:", answer.id)];
    for file in &answer.files {
        let mut line = format!("  {}{}", file.link, if file.folder { "/" } else { "" });
        if file.replaced {
            line.push_str("  (replaced)");
        }
        if file.picture.is_some() {
            line.push_str("  (shown in the note)");
        }
        out.push(line);
    }
    if !answer.skipped.is_empty() {
        let skipped: Vec<String> = answer
            .skipped
            .iter()
            .map(|path| path.display().to_string())
            .collect();
        out.push(format!(
            "Left out, because they are links: {}",
            skipped.join(", ")
        ));
    }
    out.join("\n")
}
