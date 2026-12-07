use wb_core::NoteFile;
use wb_model::{BoardConfig, SectionId, SectionTree};

pub fn is_within(sections: &SectionTree, id: &SectionId, outer: &SectionId) -> bool {
    let mut at = Some(id);
    while let Some(section) = at {
        if section == outer {
            return true;
        }
        at = sections.parent_of(section);
    }
    false
}

pub struct Places {
    pub sections: SectionTree,
    pub archive: Option<SectionId>,
}

impl Places {
    pub fn new(config: &BoardConfig) -> Places {
        let sections = SectionTree::from_config(config);
        let archive = config
            .archive_section
            .as_deref()
            .and_then(|id| SectionId::parse(id).ok())
            .filter(|id| sections.contains(id));
        Places { sections, archive }
    }

    pub fn section_of(&self, file: &NoteFile) -> Option<SectionId> {
        file.note
            .placement
            .section
            .as_ref()
            .and_then(|path| self.sections.of_note_line(path))
            .cloned()
    }

    pub fn in_archive(&self, file: &NoteFile) -> bool {
        match (&self.archive, self.section_of(file)) {
            (Some(archive), Some(id)) => is_within(&self.sections, &id, archive),
            _ => false,
        }
    }
}
