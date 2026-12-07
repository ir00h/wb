use std::collections::BTreeSet;

use wb_model::{
    Applied, DraftSection, Error, NoteDraft, NoteKind, SectionTree, Tag, Template, apply_template,
};

use super::{Board, NoteFile, Placing, read_board_file};
use crate::lock::LockKey;
use crate::{config, ids};

impl Board {
    pub fn apply_template(&self, template: &Template, force: bool) -> Result<Applied, Error> {
        self.workspace.finish_moves_touching(&self.id)?;
        let mut in_use: Vec<Tag> = Vec::new();
        for tag in self.notes()?.into_iter().flat_map(|file| file.note.tags) {
            if !in_use.contains(&tag) {
                in_use.push(tag);
            }
        }
        let swept = self.sweep(None);
        self.once_no_former_list_holds_it(swept, || {
            self.apply_template_once(template, &in_use, force)
        })
    }

    fn apply_template_once(
        &self,
        template: &Template,
        in_use: &[Tag],
        force: bool,
    ) -> Result<Placing<Applied>, Error> {
        let held = self.lock(&LockKey::Config, "the board's sections")?;
        let drawn: BTreeSet<String> = read_board_file(&self.folder)
            .map(|file| file.section_ids().map(str::to_owned).collect())
            .unwrap_or_default();
        config::change(&held, |config| {
            let mut applied_to = config.clone();
            let applied = apply_template(template, &mut applied_to, in_use, force, &mut |now| {
                ids::new_section_id(|id| {
                    drawn.contains(id.as_str())
                        || now
                            .section_entries()
                            .iter()
                            .any(|entry| entry.id == id.as_str())
                })
            });
            if let Some(path) = SectionTree::from_config(config)
                .path_a_former_list_holds(&SectionTree::from_config(&applied_to))
            {
                return Ok(Placing::HeldByAFormerList(path));
            }
            *config = applied_to;
            Ok(Placing::Done(applied))
        })
    }

    pub fn add_rules(&self, title: &str, body: &str) -> Result<NoteFile, Error> {
        let draft = NoteDraft {
            title: title.to_owned(),
            body: body.to_owned(),
            section: DraftSection::NoSection,
            ..NoteDraft::default()
        };
        let card = self.add_note(&draft, &NoteKind::Rules, None)?;
        self.note_file(&card.id)
    }
}
