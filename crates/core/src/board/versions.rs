use wb_model::{
    Change, Error, Event, MergeDraft, MergeRefusal, Note, NoteContent, NoteId, Op, ShownHistory,
    Version, VersionId, has_conflicts, merge_lines, render, render_content, sha256_hex,
    with_content,
};

use super::{Board, as_written};
use crate::config;
use crate::failure::{kept_changing, not_recorded};
use crate::history::{Moment, NoteHistory, new_version_id};
use crate::lock::{Held, LockKey};
use crate::replace::Flush;

const MERGE_DRAFT_CALL: &str = "mergeDraft";
const MERGE_CALL: &str = "mergeVersions";

fn merge_refused(note: &NoteId, call: &str, refusal: MergeRefusal) -> Error {
    match refusal {
        MergeRefusal::NoVersion(version) => Error::VersionNotFound {
            note: note.clone(),
            version,
        },
        MergeRefusal::OneVersion(label) => Error::BadCall {
            call: call.to_owned(),
            message: format!("{label} and {label} are one version; a merge needs two"),
        },
    }
}

impl NoteHistory {
    fn seal(&self, held: &Held, version: &VersionId) -> Result<(), Error> {
        self.check(held)?;
        self.append(&Event::Seal {
            seal: version.clone(),
            at: Moment::now().at(),
        })
    }

    fn record_merge(&self, held: &Held, merge: Version, content: &str) -> Result<(), Error> {
        self.check(held)?;
        self.store_object(&merge.hash, content)?;
        let id = merge.id.clone();
        self.append(&Event::Version(merge))?;
        self.write_head(&id)
    }
}

impl Board {
    pub fn note_history(&self, id: &NoteId) -> Result<ShownHistory, Error> {
        self.find_for_a_reader(id)?;
        Ok(self.history(id)?.shown())
    }

    pub fn note_version(&self, id: &NoteId, version: &str) -> Result<NoteContent, Error> {
        let history = self.history(id)?;
        let found = history
            .find(version)
            .ok_or_else(|| Error::VersionNotFound {
                note: id.clone(),
                version: version.to_owned(),
            })?;
        let content = NoteHistory::of(&self.folder, id).content(found)?;
        Ok(NoteContent::of(&with_content(
            &Note::new(id.clone()),
            &content,
        )))
    }

    pub fn seal_note(&self, id: &NoteId) -> Result<bool, Error> {
        let held = self.lock(&LockKey::Note(id.clone()), &format!("the note `{id}`"))?;
        self.find(id)?;
        let history = NoteHistory::of(&self.folder, id);
        let Some(unsealed) = history
            .read()?
            .unsealed_head()
            .map(|version| version.id.clone())
        else {
            return Ok(false);
        };
        history.seal(&held, &unsealed)?;
        Ok(true)
    }

    pub fn set_head_to(&self, id: &NoteId, version: &str) -> Result<NoteContent, Error> {
        self.apply(Op::SetHead {
            note: id.clone(),
            head: Change {
                base: None,
                to: version.to_owned(),
            },
        })?;
        Ok(NoteContent::of(&self.note(id)?))
    }

    pub fn merge_draft(&self, id: &NoteId, a: &str, b: &str) -> Result<MergeDraft, Error> {
        self.find_for_a_reader(id)?;
        let history = self.history(id)?;
        let store = NoteHistory::of(&self.folder, id);
        let (ours, theirs) = history
            .two_versions(a, b)
            .map_err(|refusal| merge_refused(id, MERGE_DRAFT_CALL, refusal))?;
        let base = history.common_ancestor(a, b);
        let base_text = match base {
            Some(base) => store.content(base)?,
            None => String::new(),
        };
        let (our_text, their_text) = (store.content(ours)?, store.content(theirs)?);
        let (a, b) = (history.label(&ours.id), history.label(&theirs.id));
        let merged = merge_lines(&base_text, &our_text, &their_text, &a, &b);
        Ok(MergeDraft {
            base: base.map(|base| history.label(&base.id)),
            a,
            b,
            ours: our_text,
            theirs: their_text,
            text: merged.text,
            conflicts: merged.conflicts,
        })
    }

    pub fn merge_versions(
        &self,
        id: &NoteId,
        a: &str,
        b: &str,
        text: &str,
    ) -> Result<NoteContent, Error> {
        if has_conflicts(text) {
            return Err(Error::ConflictLeft { note: id.clone() });
        }
        let held = self.lock(&LockKey::Note(id.clone()), &format!("the note `{id}`"))?;
        let history = NoteHistory::of(&self.folder, id);
        for _ in 0..config::ATTEMPTS {
            let found = self.find(id)?;
            let versions = self.capture(&held, &history, &found)?;
            let merged = with_content(&found.note, text);
            let content = render_content(&merged);
            let moment = Moment::now();
            let merge = versions
                .merge_of(
                    a,
                    b,
                    &sha256_hex(content.as_bytes()),
                    &self.author,
                    moment.at(),
                    new_version_id(moment),
                )
                .map_err(|refusal| merge_refused(id, MERGE_CALL, refusal))?;
            let written = render(&merged);
            if self.replace_note(&held, &found, &merged, &written, Flush::Now)? {
                history
                    .record_merge(&held, merge, &content)
                    .map_err(not_recorded(id))?;
                return Ok(NoteContent::of(&as_written(&written, merged)));
            }
        }
        Err(kept_changing(&self.folder))
    }
}
