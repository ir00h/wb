use std::fs;

use wb_model::{
    BoardId, CopiedNote, Error, HISTORY_FOLDER, Note, NoteContent, NoteCopy, NoteId,
    attachments_retargeted, copy_as, file_name, render, render_content,
};

use super::crossing::{copy_attachments, copy_pictures, hold_for_a_copy, names_in};
use super::{Board, as_written};
use crate::attachments::{self, ATTACHMENTS_FOLDER};
use crate::failure::{io_failure, kept_changing, lock_failure, not_recorded};
use crate::history::NoteHistory;
use crate::replace::{Created, Target, create_new};
use crate::workspace::Workspace;
use crate::{config, ids};

const COPY_CALL: &str = "copyNotes";

fn note_id(written: &str) -> Result<NoteId, Error> {
    NoteId::parse(written).map_err(|problem| Error::BadCall {
        call: COPY_CALL.to_owned(),
        message: format!("`{written}` is not a note id: {problem}"),
    })
}

impl Workspace {
    pub fn copy_notes(
        &self,
        from: &BoardId,
        to: &BoardId,
        copies: &[NoteCopy],
    ) -> Result<Vec<CopiedNote>, Error> {
        let source = self.board(from)?;
        let target = if from == to {
            source.clone()
        } else {
            self.board(to)?
        };
        copies
            .iter()
            .map(|copy| copy_one(self, &source, &target, copy))
            .collect()
    }
}

fn copy_one(
    workspace: &Workspace,
    source: &Board,
    target: &Board,
    request: &NoteCopy,
) -> Result<CopiedNote, Error> {
    let of = note_id(&request.of)?;
    let wanted = NoteId::parse(&request.id).ok();
    workspace.finish_moves_touching(&source.id)?.leaves(&of)?;
    workspace.finish_moves_touching(&target.id)?.leaves(&of)?;
    for _ in 0..config::ATTEMPTS {
        let mut taken = target.taken_note_ids()?;
        taken.extend(names_in(&target.folder().join(ATTACHMENTS_FOLDER)));
        taken.extend(names_in(&target.folder().join(HISTORY_FOLDER)));
        let copy_id = wanted
            .clone()
            .filter(|id| !taken.contains(id.as_str()))
            .unwrap_or_else(|| ids::new_note_id(|id| taken.contains(id.as_str())));
        let (held, other) = hold_for_a_copy(source, target, &of, &copy_id)
            .map_err(lock_failure(source.folder(), &format!("the note `{of}`")))?;
        let held_target = other.as_ref().unwrap_or(&held);
        let original: Note = match &request.note {
            Some(content) => content.as_note(of.clone()),
            None => source.find(&of)?.note,
        };
        let mut copy = copy_as(&original, copy_id.clone(), request.placement());
        let attached = attachments::on_the_board(source.folder(), &of);
        if attached.is_dir() {
            copy_attachments(
                &attached,
                &attachments::on_the_board(target.folder(), &copy_id),
            )?;
        }
        copy.body = attachments_retargeted(&copy.body, &of, &copy_id);
        if source.id != target.id {
            copy_pictures(source.folder(), target.folder(), &copy.body)?;
        }
        let (name, text) = (file_name(&copy), render(&copy));
        let path = target.folder().join(&name);
        let target_file = Target::Note {
            id: &copy_id,
            name: &name,
        };
        if create_new(held_target, target_file, text.as_bytes()).map_err(io_failure(&path))?
            == Created::Exists
        {
            let _ = fs::remove_dir_all(attachments::on_the_board(target.folder(), &copy_id));
            continue;
        }
        let copied_from = source
            .history(&of)?
            .head()
            .map(|head| format!("{}#{of}@{}", source.id, head.id.as_str()));
        NoteHistory::of(target.folder(), &copy_id)
            .record_copy(
                held_target,
                &render_content(&copy),
                &target.author,
                copied_from,
            )
            .map_err(not_recorded(&copy_id))?;
        return Ok(CopiedNote {
            of: request.of.clone(),
            id: copy_id.as_str().to_owned(),
            note: NoteContent::of(&as_written(&text, copy)),
        });
    }
    Err(kept_changing(target.folder()))
}
