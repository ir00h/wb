use serde_json::json;
use wb_model::{BoardConfig, Invalid, Placed, SectionId, SectionPath, SectionRef, SectionTree};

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
    tree.of_note_line(&SectionPath::parse(path)?)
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
    assert_eq!(tree.current("s4"), Some(&id("s4")));
    assert_eq!(tree.current("Beds / Raised beds"), Some(&id("s2")));
    assert_eq!(tree.current(""), None);
    assert_eq!(tree.current_ref(&SectionRef::Id { id: id("s9") }), None);
}

#[test]
fn a_path_only_a_former_list_knows_is_a_note_line_and_never_a_section_name() {
    let tree = SectionTree::from_config(&config(&json!([
        { "id": "s1", "name": "Shed", "formerPaths": ["Beds", "Beds / Raised"] },
        { "id": "s2", "name": "Tools" }
    ])));
    let beds = SectionRef::Path {
        path: SectionPath::parse("Beds").expect("path"),
    };
    assert_eq!(resolved(&tree, "Beds").as_deref(), Some("s1"));
    assert_eq!(resolved(&tree, "beds / raised").as_deref(), Some("s1"));
    assert_eq!(tree.current("Beds"), None);
    assert_eq!(tree.current("Beds / Raised"), None);
    assert_eq!(tree.current_ref(&beds), None);
    assert_eq!(tree.current("shed"), Some(&id("s1")));
    assert_eq!(tree.current("s2"), Some(&id("s2")));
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

fn with_former(sections: &serde_json::Value, dropped: &[&str]) -> SectionTree {
    SectionTree::from_config(
        &serde_json::from_value(json!({ "sections": sections, "formerPaths": dropped }))
            .expect("config"),
    )
}

fn placed(tree: &SectionTree, path: &str) -> Placed {
    tree.place(&SectionPath::parse(path).expect("a path"))
}

#[test]
fn a_path_a_section_had_before_resolves_to_the_section_under_its_current_name() {
    let tree = with_former(
        &json!([
            { "id": "s1", "name": "Plots", "formerPaths": ["Beds"] },
            { "id": "s2", "name": "High", "parent": "s1", "formerPaths": ["Plots / Raised"] },
            { "id": "s3", "name": "Shed" },
            { "id": "s4", "name": "Pots", "parent": "s3", "formerPaths": ["Plots / Pots"] }
        ]),
        &[],
    );
    assert_eq!(placed(&tree, "Plots"), Placed::Current(id("s1")));
    assert_eq!(placed(&tree, "beds"), Placed::Former(id("s1")));
    assert_eq!(placed(&tree, "Beds / Raised"), Placed::Former(id("s2")));
    assert_eq!(placed(&tree, "Plots / Raised"), Placed::Former(id("s2")));
    assert_eq!(placed(&tree, "Beds / Pots"), Placed::Former(id("s4")));
    assert_eq!(placed(&tree, "Beds / Nothing"), Placed::Unknown);
    assert_eq!(placed(&tree, "Elsewhere"), Placed::Unknown);
    assert_eq!(resolved(&tree, "Beds / Raised").as_deref(), Some("s2"));
    assert_eq!(
        tree.seen(SectionPath::parse("beds / raised").as_ref())
            .map(String::from)
            .as_deref(),
        Some("Plots / High")
    );
    assert_eq!(
        tree.seen(SectionPath::parse("plots").as_ref())
            .map(String::from)
            .as_deref(),
        Some("plots"),
        "a path that resolves by the current names is shown as written"
    );
    assert!(tree.has_former_paths());
    assert!(!sample().has_former_paths());
}

#[test]
fn a_current_name_wins_over_a_former_one_and_a_dropped_path_means_no_section() {
    let tree = with_former(
        &json!([
            { "id": "s1", "name": "Plots", "formerPaths": ["Beds"] },
            { "id": "s2", "name": "Beds" },
            { "id": "s3", "name": "Raised", "parent": "s1" }
        ]),
        &["Shed"],
    );
    assert_eq!(placed(&tree, "Beds"), Placed::Current(id("s2")));
    assert_eq!(placed(&tree, "Beds / Raised"), Placed::Former(id("s3")));
    assert_eq!(placed(&tree, "Shed"), Placed::Dropped);
    assert_eq!(placed(&tree, "Shed / Pots"), Placed::Dropped);
    assert_eq!(tree.seen(SectionPath::parse("Shed / Pots").as_ref()), None);
    assert_eq!(resolved(&tree, "Shed"), None);
}

#[test]
fn former_paths_that_lead_round_in_a_circle_resolve_to_nothing() {
    let tree = with_former(
        &json!([
            { "id": "s1", "name": "A", "formerPaths": ["B"] },
            { "id": "s2", "name": "B", "formerPaths": ["A"] }
        ]),
        &[],
    );
    assert_eq!(placed(&tree, "A"), Placed::Current(id("s1")));
    assert_eq!(placed(&tree, "A / Y"), Placed::Unknown);
    assert_eq!(placed(&tree, "B / Y / Z"), Placed::Unknown);
}

#[test]
fn former_paths_are_kept_in_the_entry_and_left_out_when_empty() {
    let text = r#"{"version":1,"sections":[{"id":"s1","name":"Plots","formerPaths":["Beds"],"layout":{"view":"list"}},{"id":"s2","name":"Shed"}],"formerPaths":["Gone"]}"#;
    let config = BoardConfig::parse(text).expect("config");
    assert_eq!(config.section_entries()[0].former_paths, vec!["Beds"]);
    assert_eq!(config.former_paths, vec!["Gone"]);
    let written = config.render().expect("rendered");
    assert!(
        written.contains(
            "\"layout\": {\n        \"view\": \"list\"\n      },\n      \"formerPaths\": [\n        \"Beds\"\n      ]"
        ),
        "{written}"
    );
    let mut config = config;
    config.former_paths.clear();
    config.sections.as_mut().expect("sections")[0]
        .former_paths
        .clear();
    assert!(!config.render().expect("rendered").contains("formerPaths"));
}
