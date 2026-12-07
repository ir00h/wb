mod common;

use std::fs;

use common::{Scratch, add_note, add_section};
use wb_model::{BUILT_IN_TEMPLATES, NoteKind, Outcome, Template, parse_template};

fn template(name: &str) -> Template {
    let (_, text) = BUILT_IN_TEMPLATES
        .iter()
        .find(|(built_in, _)| *built_in == name)
        .expect("a built-in template");
    parse_template(text).expect("a usable template")
}

#[test]
fn a_template_writes_its_sections_tags_and_roles_into_the_config_once() {
    let scratch = Scratch::new("template-apply");
    let board = scratch.garden();
    let applied = board
        .apply_template(&template("kanban"), false)
        .expect("applied");
    assert_eq!(applied.sections, ["To do", "Doing", "Done"]);
    assert_eq!(applied.default_section.as_deref(), Some("To do"));
    let config = board.config().expect("a config");
    let names: Vec<&str> = config
        .section_entries()
        .iter()
        .map(|entry| entry.name.as_str())
        .collect();
    assert_eq!(names, ["To do", "Doing", "Done"]);
    assert_eq!(
        config.default_section.as_deref(),
        Some(config.section_entries()[0].id.as_str())
    );
    let written = fs::read(board.folder().join("board.config.json")).expect("the config");
    assert!(
        board
            .apply_template(&template("kanban"), true)
            .expect("applied again")
            .is_empty()
    );
    assert_eq!(
        fs::read(board.folder().join("board.config.json")).expect("the config"),
        written
    );
}

#[test]
fn a_section_the_board_has_keeps_its_id_and_colour() {
    let scratch = Scratch::new("template-keeps");
    let board = scratch.garden();
    let Outcome::SectionAdded { section } = board.apply(add_section("DOING")).expect("a section")
    else {
        panic!("no section added");
    };
    let applied = board
        .apply_template(&template("kanban"), false)
        .expect("applied");
    assert_eq!(applied.sections, ["To do", "Done"]);
    let config = board.config().expect("a config");
    let doing = config
        .section_entries()
        .iter()
        .find(|entry| entry.name == "DOING")
        .expect("kept");
    assert_eq!(
        (doing.id.as_str(), doing.hue.as_ref()),
        (section.id.as_str(), None)
    );
}

#[test]
fn the_rules_note_names_no_section_and_carries_no_tags() {
    let scratch = Scratch::new("template-rules");
    let board = scratch.garden();
    board
        .apply_template(&template("dev-project"), false)
        .expect("applied");
    add_note(&board, "Plant list", "Beans.");
    let rules = board
        .add_rules("How we work", "- Plans go to Draft first.")
        .expect("rules");
    assert_eq!(rules.name, format!("rules-{}.md", rules.note.id));
    assert_eq!(rules.note.kind, NoteKind::Rules);
    assert!(rules.note.is_rules());
    assert_eq!(rules.note.placement.section, None);
    assert!(rules.note.tags.is_empty());
    assert_eq!(
        fs::read_to_string(&rules.path).expect("the file"),
        format!(
            "---\nid: {}\nkind: rules\n---\n\n# How we work\n\n- Plans go to Draft first.\n",
            rules.note.id
        )
    );
}
