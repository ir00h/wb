use serde_json::json;
use wb_model::{BoardConfig, Invalid, SectionId, SectionPath, SectionRef, SectionTree};

fn id(text: &str) -> SectionId {
    SectionId::parse(text).expect("section id")
}

fn config(sections: &serde_json::Value) -> BoardConfig {
    serde_json::from_value(json!({ "sections": sections })).expect("config")
}

fn sample() -> SectionTree {
    SectionTree::from_config(&config(&json!([
        { "id": "s1", "name": "Beds", "hue": 120 },
        { "id": "s2", "name": "Raised beds", "parent": "s1" },
        { "id": "s3", "name": "North / South", "parent": "s2" },
        { "id": "s4", "name": "Harvest" }
    ])))
}

fn resolved(tree: &SectionTree, path: &str) -> Option<String> {
    tree.resolve(&SectionPath::parse(path)?)
        .map(ToString::to_string)
}

#[test]
fn paths_are_built_from_the_outside_in() {
    let tree = sample();
    assert_eq!(
        tree.path_of(&id("s3")).map(String::from).as_deref(),
        Some("Beds / Raised beds / North/South")
    );
    assert_eq!(tree.path_of(&id("s9")), None);
}

#[test]
fn sections_are_found_by_path_without_regard_to_case_or_spacing() {
    let tree = sample();
    assert_eq!(
        resolved(&tree, "beds /  RAISED BEDS").as_deref(),
        Some("s2")
    );
    assert_eq!(
        resolved(&tree, "Beds / Raised beds / north/south").as_deref(),
        Some("s3")
    );
    assert_eq!(resolved(&tree, "Raised beds"), None);
    assert_eq!(tree.lookup("s4"), Some(&id("s4")));
    assert_eq!(tree.lookup("Beds / Raised beds"), Some(&id("s2")));
    assert_eq!(tree.lookup(""), None);
    assert_eq!(tree.find(&SectionRef::Id { id: id("s9") }), None);
}

#[test]
fn the_tree_nests_children_in_listed_order() {
    let nodes = sample().nodes();
    assert_eq!(nodes.len(), 2);
    assert_eq!(
        (nodes[0].name.as_str(), nodes[0].hue),
        ("Beds", Some(120.0))
    );
    assert_eq!(nodes[0].children[0].children[0].name, "North / South");
    assert_eq!(nodes[1].id, id("s4"));
}

#[test]
fn loops_and_missing_parents_make_top_level_sections() {
    let tree = SectionTree::from_config(&config(&json!([
        { "id": "x", "name": "X", "parent": "y" },
        { "id": "y", "name": "Y", "parent": "x" },
        { "id": "z", "name": "Z", "parent": "gone" },
        { "id": "w", "name": "W", "parent": "w" },
        { "id": "not an id", "name": "Skipped" }
    ])));
    let top: Vec<String> = tree.nodes().into_iter().map(|node| node.name).collect();
    assert_eq!(top, ["X", "Y", "Z", "W"]);
}

#[test]
fn the_first_listed_of_two_sections_with_one_name_is_found() {
    let tree = SectionTree::from_config(&config(&json!([
        { "id": "a", "name": "Beds" },
        { "id": "b", "name": "beds" }
    ])));
    assert_eq!(resolved(&tree, "BEDS").as_deref(), Some("a"));
}

#[test]
fn a_section_is_added_at_the_end_under_its_parent() {
    let mut config = config(&json!([{ "id": "s1", "name": "Beds" }]));
    config
        .add_section(&id("s2"), "  Raised   beds ", Some(&id("s1")), "", None)
        .expect("added");
    assert_eq!(
        serde_json::to_value(&config).expect("json")["sections"][1],
        json!({ "id": "s2", "name": "Raised beds", "parent": "s1" })
    );
}

#[test]
fn a_second_section_with_the_same_name_in_the_same_place_is_refused() {
    let mut config = config(&json!([{ "id": "s1", "name": "Beds" }]));
    assert_eq!(
        config.add_section(&id("s2"), "beds", None, "", None),
        Err(Invalid::SectionNameTaken {
            name: "beds".to_owned()
        })
    );
    assert_eq!(
        config.add_section(&id("s2"), " \t", None, "", None),
        Err(Invalid::EmptySectionName)
    );
    assert!(
        config
            .add_section(&id("s2"), "Beds", Some(&id("s1")), "", None)
            .is_ok()
    );
}

#[test]
fn a_section_is_added_with_its_note_and_its_hue() {
    let mut config = config(&json!([]));
    config
        .add_section(&id("s1"), "Beds", None, "  Two by one metre. ", Some(120.0))
        .expect("added");
    config
        .add_section(&id("s2"), "Paths", None, "", Some(210.5))
        .expect("added");
    assert_eq!(
        config.render().expect("text"),
        "{\n  \"version\": 1,\n  \"sections\": [\n    {\n      \"id\": \"s1\",\n      \"name\": \"Beds\",\n      \"note\": \"Two by one metre.\",\n      \"hue\": 120\n    },\n    {\n      \"id\": \"s2\",\n      \"name\": \"Paths\",\n      \"hue\": 210.5\n    }\n  ]\n}\n"
    );
    assert_eq!(
        SectionTree::from_config(&config).nodes()[0].hue,
        Some(120.0)
    );
}

#[test]
fn a_hue_outside_the_colour_circle_is_refused() {
    let mut config = config(&json!([]));
    for hue in [-0.5, 360.5, 400.0, f64::NAN, f64::INFINITY] {
        assert_eq!(
            config.add_section(&id("s1"), "Beds", None, "", Some(hue)),
            Err(Invalid::HueOutOfRange),
            "the hue {hue} was accepted"
        );
    }
    assert!(config.section_entries().is_empty());
    for hue in [0.0, 360.0] {
        config
            .add_section(
                &id(&format!("s{hue}")),
                &format!("Bed {hue}"),
                None,
                "",
                Some(hue),
            )
            .expect("added");
    }
}

#[test]
fn cards_keep_their_place_unless_the_layout_of_their_section_makes_them_flow() {
    let config: BoardConfig = serde_json::from_value(json!({
        "layout": { "view": "compact" },
        "sections": [
            { "id": "s1", "name": "Beds", "layout": { "view": "cards" } },
            { "id": "s2", "name": "Raised beds", "parent": "s1" },
            { "id": "s3", "name": "Harvest" },
            { "id": "s4", "name": "Seeds", "layout": { "view": "cards", "cardOrder": "title" } },
            { "id": "s5", "name": "Packets", "parent": "s4", "layout": { "cardOrder": "manual" } },
            { "id": "s6", "name": "Shed", "layout": { "view": "cards", "cardColumns": 2 } },
            { "id": "s7", "name": "Tools", "layout": { "view": "cards", "height": { "max": 400 } } },
            { "id": "s8", "name": "Pots", "parent": "s7" },
            { "id": "s9", "name": "Odd", "layout": { "view": "poster", "cardOrder": "random" } }
        ]
    }))
    .expect("config");
    let tree = SectionTree::from_config(&config);
    let free: Vec<(&str, bool)> = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9"]
        .into_iter()
        .map(|section| (section, tree.lets_cards_keep_their_place(&id(section))))
        .collect();
    assert_eq!(
        free,
        [
            ("s1", true),
            ("s2", true),
            ("s3", false),
            ("s4", false),
            ("s5", true),
            ("s6", false),
            ("s7", false),
            ("s8", true),
            ("s9", true),
        ]
    );
    assert!(
        SectionTree::from_config(&BoardConfig::default())
            .nodes()
            .is_empty()
    );
    assert!(sample().nodes().iter().all(|node| node.free_cards));
}
