use alloc::borrow::ToOwned;
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};
use serde_json::Number;

use crate::config::{BoardConfig, HUE_MAX, HUE_MIN, TagColour, written_hue};
use crate::config_edit::starting_tag_colours;
use crate::id::SectionId;
use crate::section_path::{SECTION_SEPARATOR, SectionPath, same_section_name, section_name};
use crate::sections::{SectionRef, SectionTree};
use crate::tag::Tag;
use crate::text;

pub const BUILT_IN_TEMPLATES: [(&str, &str); 2] = [
    ("dev-project", include_str!("../templates/dev-project.json")),
    ("kanban", include_str!("../templates/kanban.json")),
];
const MOST_TEMPLATE_NAME_BYTES: usize = 64;
const MOST_SECTION_DEPTH: usize = 8;
const TOP_LEVEL: &str = "at the top level";

#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Template {
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub tags: Vec<TemplateTag>,
    #[serde(default)]
    pub sections: Vec<TemplateSection>,
    #[serde(default)]
    pub default_section: Option<String>,
    #[serde(default)]
    pub archive_section: Option<String>,
    #[serde(default)]
    pub auto_tags: Vec<String>,
    #[serde(default)]
    pub hue: Option<f64>,
    #[serde(default)]
    pub rules: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TemplateTag {
    pub name: String,
    #[serde(default)]
    pub hue: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TemplateSection {
    pub name: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub hue: Option<f64>,
    #[serde(default)]
    pub sections: Vec<TemplateSection>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    pub sections: Vec<String>,
    pub tags: Vec<String>,
    pub default_section: Option<String>,
    pub archive_section: Option<String>,
    pub auto_tags: Option<Vec<String>>,
    pub hue: Option<f64>,
}

impl Applied {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.sections.is_empty()
            && self.tags.is_empty()
            && self.default_section.is_none()
            && self.archive_section.is_none()
            && self.auto_tags.is_none()
            && self.hue.is_none()
    }
}

#[must_use]
pub fn is_template_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MOST_TEMPLATE_NAME_BYTES
        && !name.starts_with('-')
        && name.chars().all(|character| {
            character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
        })
}

pub fn parse_template(text: &str) -> Result<Template, String> {
    let template: Template = serde_json::from_str(text)
        .map_err(|error| format!("it is not a valid template: {error}"))?;
    let problems = template.problems();
    if problems.is_empty() {
        Ok(template)
    } else {
        Err(problems.join("; "))
    }
}

impl Template {
    #[must_use]
    pub fn problems(&self) -> Vec<String> {
        let mut out = Vec::new();
        let mut seen: Vec<&str> = Vec::new();
        for tag in &self.tags {
            if !is_written_well(&tag.name) {
                out.push(format!(
                    "the tag \"{}\" is not well-formed: use lowercase words joined by -, with / for a namespace",
                    tag.name
                ));
            } else if seen.contains(&tag.name.as_str()) {
                out.push(format!("the tag \"{}\" is listed twice", tag.name));
            }
            seen.push(&tag.name);
            check_hue(tag.hue, &format!("the tag \"{}\"", tag.name), &mut out);
        }
        check_sections(&self.sections, &[], &mut out);
        for (key, path) in [
            ("defaultSection", &self.default_section),
            ("archiveSection", &self.archive_section),
        ] {
            if let Some(path) = path
                && self.find(path).is_none()
            {
                out.push(format!(
                    "{key} is \"{path}\", which is not a section of the template"
                ));
            }
        }
        for automatic in &self.auto_tags {
            if !Tag::new(automatic).is_some_and(|tag| tag.is_well_formed()) {
                out.push(format!(
                    "the automatic tag \"{automatic}\" is not well-formed"
                ));
            }
        }
        check_hue(self.hue, "the board", &mut out);
        if self
            .rules
            .as_deref()
            .is_some_and(|rules| text::trim(rules).is_empty())
        {
            out.push(
                "the rules are empty; leave the key out for a template without rules".to_owned(),
            );
        }
        out
    }

    #[must_use]
    pub fn find(&self, path: &str) -> Option<&TemplateSection> {
        let path = SectionPath::parse(path)?;
        let mut level = &self.sections;
        let mut found = None;
        for name in path.names() {
            let section = level
                .iter()
                .find(|section| same_section_name(&section.name, name))?;
            level = &section.sections;
            found = Some(section);
        }
        found
    }

    fn sections_in_order(&self) -> Vec<(Vec<String>, &TemplateSection)> {
        fn walk<'template>(
            level: &'template [TemplateSection],
            above: &[String],
            out: &mut Vec<(Vec<String>, &'template TemplateSection)>,
        ) {
            for section in level {
                out.push((above.to_vec(), section));
                let mut path = above.to_vec();
                path.push(section.name.clone());
                walk(&section.sections, &path, out);
            }
        }
        let mut out = Vec::new();
        walk(&self.sections, &[], &mut out);
        out
    }
}

fn is_written_well(name: &str) -> bool {
    Tag::new(name).is_some_and(|tag| tag.is_well_formed() && tag.as_str() == name)
}

fn check_hue(hue: Option<f64>, what: &str, out: &mut Vec<String>) {
    if let Some(hue) = hue
        && !(HUE_MIN..=HUE_MAX).contains(&hue)
    {
        out.push(format!(
            "{what} has the hue {hue}; a hue is a number from 0 to 360"
        ));
    }
}

fn check_sections(level: &[TemplateSection], above: &[String], out: &mut Vec<String>) {
    let place = if above.is_empty() {
        TOP_LEVEL.to_owned()
    } else {
        format!("in \"{}\"", above.join(SECTION_SEPARATOR))
    };
    if above.len() >= MOST_SECTION_DEPTH && !level.is_empty() {
        out.push(format!(
            "sections {place} nest deeper than {MOST_SECTION_DEPTH} levels"
        ));
        return;
    }
    for (at, section) in level.iter().enumerate() {
        let name = section_name(&section.name);
        if name.is_empty() {
            out.push(format!("a section {place} has no name"));
            continue;
        }
        if level[..at]
            .iter()
            .any(|before| same_section_name(&before.name, &section.name))
        {
            out.push(format!(
                "there are two sections called \"{}\" {place}",
                text::trim(&section.name)
            ));
        }
        let mut path = above.to_vec();
        path.push(name);
        check_hue(
            section.hue,
            &format!("the section \"{}\"", path.join(SECTION_SEPARATOR)),
            out,
        );
        check_sections(&section.sections, &path, out);
    }
}

pub fn apply_template(
    template: &Template,
    config: &mut BoardConfig,
    in_use: &[Tag],
    force: bool,
    fresh_id: &mut dyn FnMut(&BoardConfig) -> SectionId,
) -> Applied {
    let mut applied = Applied {
        sections: add_sections(template, config, fresh_id),
        ..Applied::default()
    };
    if !template.tags.is_empty() {
        let tags = config.tags.get_or_insert_with(|| {
            starting_tag_colours()
                .into_iter()
                .filter(|colour| in_use.iter().any(|tag| tag.as_str() == colour.name))
                .collect()
        });
        for tag in &template.tags {
            if !tags.iter().any(|existing| existing.name == tag.name) {
                tags.push(TagColour {
                    name: tag.name.clone(),
                    hue: tag.hue.and_then(written_hue),
                    extra: serde_json::Map::new(),
                });
                applied.tags.push(tag.name.clone());
            }
        }
    }
    let tree = SectionTree::from_config(config);
    applied.default_section = take_role(
        &tree,
        template.default_section.as_deref(),
        &mut config.default_section,
        force,
    );
    applied.archive_section = take_role(
        &tree,
        template.archive_section.as_deref(),
        &mut config.archive_section,
        force,
    );
    if !template.auto_tags.is_empty() {
        let wanted: Vec<String> = Tag::list(&template.auto_tags)
            .into_iter()
            .map(String::from)
            .collect();
        let unset = config.auto_tags.as_ref().is_none_or(Vec::is_empty);
        if (unset || force) && config.auto_tags.as_ref() != Some(&wanted) {
            config.auto_tags = Some(wanted.clone());
            applied.auto_tags = Some(wanted);
        }
    }
    if let Some(hue) = template.hue {
        let current = config.hue.as_ref().and_then(Number::as_f64);
        if (current.is_none() || force) && current != Some(hue) {
            config.hue = written_hue(hue);
            applied.hue = Some(hue);
        }
    }
    applied
}

fn add_sections(
    template: &Template,
    config: &mut BoardConfig,
    fresh_id: &mut dyn FnMut(&BoardConfig) -> SectionId,
) -> Vec<String> {
    let mut added = Vec::new();
    for (above, section) in template.sections_in_order() {
        let tree = SectionTree::from_config(config);
        let parent = match SectionPath::from_names(&above) {
            None => None,
            Some(path) => match tree.current_ref(&SectionRef::Path { path }) {
                Some(id) => Some(id.clone()),
                None => continue,
            },
        };
        let mut names = above.clone();
        names.push(section.name.clone());
        let Some(path) = SectionPath::from_names(&names) else {
            continue;
        };
        if tree
            .current_ref(&SectionRef::Path { path: path.clone() })
            .is_some()
        {
            continue;
        }
        let id = fresh_id(config);
        let written = config.add_section(
            &id,
            &section.name,
            parent.as_ref(),
            &section.note,
            section.hue,
        );
        if written.is_ok()
            && let Some(path) = SectionTree::from_config(config).path_of(&id)
        {
            added.push(path.to_string());
        }
    }
    added
}

fn take_role(
    tree: &SectionTree,
    wanted: Option<&str>,
    current: &mut Option<String>,
    force: bool,
) -> Option<String> {
    let id = tree.current_ref(&SectionRef::Path {
        path: SectionPath::parse(wanted?)?,
    })?;
    let unset = current
        .as_deref()
        .and_then(|current| SectionId::parse(current).ok())
        .is_none_or(|current| !tree.contains(&current));
    if (unset || force) && current.as_deref() != Some(id.as_str()) {
        *current = Some(id.as_str().to_owned());
        return tree.path_of(id).map(|path| path.to_string());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = r#"{
      "description": "Statuses",
      "tags": [{ "name": "plan", "hue": 210 }, { "name": "session" }],
      "sections": [
        { "name": "Inbox", "note": "New notes land here", "hue": 200 },
        { "name": "Plans", "sections": [{ "name": "In review", "hue": 30 }] },
        { "name": "Archive" }
      ],
      "defaultSection": "inbox",
      "archiveSection": "Archive",
      "autoTags": ["branch"]
    }"#;

    fn counter() -> impl FnMut(&BoardConfig) -> SectionId {
        let mut next = 0;
        move |_| {
            next += 1;
            SectionId::parse(&format!("s{next}")).expect("an id")
        }
    }

    fn apply(template: &Template, config: &mut BoardConfig, force: bool) -> Applied {
        apply_template(template, config, &[], force, &mut counter())
    }

    #[test]
    fn a_broken_template_is_refused_with_every_problem_named() {
        let bad = r#"{
          "tags": [{ "name": "Plan" }, { "name": "plan" }, { "name": "plan" }, { "name": "x", "hue": 400 }],
          "sections": [{ "name": "Inbox" }, { "name": "inbox" }, { "name": " " }],
          "defaultSection": "Nowhere",
          "autoTags": ["a,b"],
          "rules": " "
        }"#;
        let message = parse_template(bad).expect_err("refused");
        for part in [
            "the tag \"Plan\" is not well-formed",
            "the tag \"plan\" is listed twice",
            "the tag \"x\" has the hue 400",
            "two sections called \"inbox\" at the top level",
            "a section at the top level has no name",
            "defaultSection is \"Nowhere\"",
            "the automatic tag \"a,b\"",
            "the rules are empty",
        ] {
            assert!(message.contains(part), "{part} in {message}");
        }
        assert!(
            parse_template(r#"{ "sectons": [] }"#)
                .expect_err("refused")
                .contains("unknown field `sectons`")
        );
        assert_eq!(parse_template("{}"), Ok(Template::default()));
    }

    #[test]
    fn template_names_are_plain() {
        assert!(is_template_name("dev-project") && is_template_name("kanban2"));
        for bad in ["", "Dev", "../x", "a b", "-x", "a.json"] {
            assert!(!is_template_name(bad), "{bad}");
        }
    }

    #[test]
    fn applying_adds_what_is_missing_and_twice_changes_nothing() {
        let template = parse_template(EXAMPLE).expect("a template");
        let mut config = BoardConfig::default();
        let applied = apply(&template, &mut config, false);
        assert_eq!(
            applied.sections,
            ["Inbox", "Plans", "Plans / In review", "Archive"]
        );
        assert_eq!(applied.tags, ["plan", "session"]);
        assert_eq!(applied.default_section.as_deref(), Some("Inbox"));
        assert_eq!(applied.archive_section.as_deref(), Some("Archive"));
        assert_eq!(applied.auto_tags, Some(alloc::vec!["branch".to_owned()]));
        let entries = config.section_entries();
        assert_eq!(entries[2].parent.as_deref(), Some(entries[1].id.as_str()));
        assert_eq!(
            config.default_section.as_deref(),
            Some(entries[0].id.as_str())
        );
        let before = config.clone();
        assert!(apply(&template, &mut config, false).is_empty());
        assert_eq!(config, before);
    }

    #[test]
    fn what_the_board_has_is_kept_unless_forced() {
        let template = parse_template(EXAMPLE).expect("a template");
        let mut config = BoardConfig::parse(
            r#"{ "sections": [{ "id": "sa", "name": "INBOX", "hue": 10 }, { "id": "sb", "name": "Mine" }],
                 "tags": [{ "name": "plan", "hue": 5 }], "defaultSection": "sb", "autoTags": ["mine"] }"#,
        )
        .expect("a config");
        let applied = apply(&template, &mut config, false);
        assert_eq!(applied.sections, ["Plans", "Plans / In review", "Archive"]);
        assert_eq!(applied.tags, ["session"]);
        assert_eq!((applied.default_section, applied.auto_tags), (None, None));
        assert_eq!(config.default_section.as_deref(), Some("sb"));
        let forced = apply(&template, &mut config, true);
        assert_eq!(forced.default_section.as_deref(), Some("INBOX"));
        assert_eq!(config.default_section.as_deref(), Some("sa"));
        assert!(apply(&template, &mut config, true).is_empty());
    }

    #[test]
    fn a_board_without_tag_colours_keeps_the_starting_colours_its_notes_use() {
        let template = parse_template(EXAMPLE).expect("a template");
        let mut config = BoardConfig::default();
        let in_use = Tag::list(&["feature", "other"]);
        apply_template(&template, &mut config, &in_use, false, &mut counter());
        let names: Vec<&str> = config
            .tags
            .iter()
            .flatten()
            .map(|tag| tag.name.as_str())
            .collect();
        assert_eq!(names, ["feature", "plan", "session"]);
    }

    #[test]
    fn the_built_in_templates_can_be_used_and_bring_rules() {
        for (name, text) in BUILT_IN_TEMPLATES {
            let template =
                parse_template(text).unwrap_or_else(|problem| panic!("{name}: {problem}"));
            assert!(!template.description.is_empty(), "{name}");
            assert!(template.default_section.is_some(), "{name}");
            let (title, body) =
                crate::starter_rules::rules_heading(template.rules.as_deref().unwrap_or_default());
            assert!(
                title.is_some() && body.contains("Never delete a note"),
                "{name}"
            );
        }
    }
}
