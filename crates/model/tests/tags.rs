use wb_model::{BoardConfig, Invalid, LookAlike, Tag, TagLook, first_look_alike};

fn tag(name: &str) -> Tag {
    Tag::new(name).expect("a tag")
}

fn tags(names: &[&str]) -> Vec<Tag> {
    Tag::list(names)
}

fn close(name: &str, known: &[&str]) -> Option<String> {
    tag(name).resembles(&tags(known)).map(ToString::to_string)
}

#[test]
fn a_tag_resembles_a_known_one_spelled_nearly_the_same() {
    let board = [
        "plan",
        "follow-up",
        "story",
        "fix",
        "review",
        "todo",
        "ticket/abc-1",
    ];
    for (typed, known) in [
        ("plans", Some("plan")),
        ("followup", Some("follow-up")),
        ("follow_ups", Some("follow-up")),
        ("stories", Some("story")),
        ("fixes", Some("fix")),
        ("reviews", Some("review")),
        ("revie", Some("review")),
        ("toda", Some("todo")),
        ("reveiw", None),
        ("pan", None),
        ("plan", None),
        ("ticket/abc-2", None),
        ("ticket/plans", None),
        ("decision", None),
    ] {
        assert_eq!(close(typed, &board).as_deref(), known, "{typed}");
    }
}

#[test]
fn tags_of_branches_never_resemble_each_other() {
    assert_eq!(close("branch/feature-b", &["branch/feature-a"]), None);
    assert_eq!(close("branch/plans", &["branch/plan"]), None);
}

#[test]
fn a_tag_earlier_in_the_same_list_counts_as_known() {
    assert_eq!(
        first_look_alike(&tags(&["crops", "crop"]), &tags(&["plan"])),
        Some(LookAlike {
            tag: tag("crop"),
            known: tag("crops"),
        })
    );
    assert_eq!(
        first_look_alike(&tags(&["seed", "seedss"]), &tags(&["seeds"])),
        Some(LookAlike {
            tag: tag("seed"),
            known: tag("seeds"),
        })
    );
    assert_eq!(first_look_alike(&tags(&["crop"]), &tags(&["plan"])), None);
}

#[test]
fn a_branch_becomes_a_tag_by_the_tag_rules() {
    assert_eq!(
        Tag::of_branch("Feature/Retry_Queue").map(|tag| tag.to_string()),
        Some("branch/feature/retry_queue".to_owned())
    );
    assert_eq!(
        Tag::of_branch("hotfix 12").map(|tag| tag.to_string()),
        Some("branch/hotfix-12".to_owned())
    );
    assert_eq!(Tag::of_branch("  "), None);
}

fn colours(config: &BoardConfig) -> Vec<(String, Option<f64>)> {
    config
        .tag_colours()
        .into_iter()
        .map(|entry| (entry.name, entry.hue.and_then(|hue| hue.as_f64())))
        .collect()
}

fn look(name: &str, hue: Option<f64>) -> TagLook {
    TagLook {
        name: tag(name),
        hue,
    }
}

#[test]
fn a_config_without_tags_colours_the_default_tags() {
    let config = BoardConfig::default();
    assert_eq!(
        colours(&config),
        [
            ("idea".to_owned(), None),
            ("feature".to_owned(), Some(201.0)),
            ("decision".to_owned(), Some(140.0)),
            ("question".to_owned(), Some(36.0)),
            ("lesson".to_owned(), Some(0.0)),
            ("session".to_owned(), None),
        ]
    );
    let hues: Vec<String> = config
        .tag_hues()
        .iter()
        .map(|hue| format!("{} {}", hue.tag, hue.hue))
        .collect();
    assert_eq!(
        hues,
        ["feature 201", "decision 140", "question 36", "lesson 0"]
    );
}

#[test]
fn colouring_tags_keeps_the_defaults_replaces_in_place_and_adds_at_the_end() {
    let mut config = BoardConfig::default();
    config
        .colour_tags(&[look("watering", Some(200.0))], &[])
        .expect("coloured");
    config
        .colour_tags(
            &[look("idea", Some(90.0)), look("sowing", None)],
            &[tag("lesson")],
        )
        .expect("coloured");
    let names: Vec<String> = colours(&config)
        .into_iter()
        .map(|(name, hue)| format!("{name} {hue:?}"))
        .collect();
    assert_eq!(
        names,
        [
            "idea Some(90.0)",
            "feature Some(201.0)",
            "decision Some(140.0)",
            "question Some(36.0)",
            "session None",
            "watering Some(200.0)",
            "sowing None",
        ]
    );
    assert_eq!(
        config.colour_tags(&[look("pots", Some(400.0))], &[]),
        Err(Invalid::HueOutOfRange)
    );
}

#[test]
fn colouring_nothing_leaves_a_config_without_tags_as_it_is() {
    let mut config = BoardConfig::default();
    config.colour_tags(&[], &[]).expect("nothing");
    assert_eq!(config.tags, None);
}

#[test]
fn a_rename_carries_the_colour_over_and_is_recorded_until_the_notes_follow() {
    let mut config = BoardConfig::default();
    config.retag(&tag("idea"), Some(&tag("thought")));
    let names: Vec<String> = colours(&config).into_iter().map(|(name, _)| name).collect();
    assert_eq!(
        names,
        [
            "feature", "decision", "question", "lesson", "session", "thought"
        ]
    );
    assert_eq!(
        config.retagged(&tags(&["idea", "plan", "thought"])),
        tags(&["thought", "plan"])
    );
    let text = config.render().expect("text");
    assert!(
        text.contains(
            "\"retags\": [\n    {\n      \"from\": \"idea\",\n      \"to\": \"thought\"\n    }\n  ]"
        ),
        "{text}"
    );
    assert_eq!(BoardConfig::parse(&text).expect("config"), config);
}

#[test]
fn a_rename_onto_a_coloured_tag_keeps_that_colour() {
    let mut config = BoardConfig::default();
    config.retag(&tag("idea"), Some(&tag("feature")));
    assert_eq!(
        colours(&config).first(),
        Some(&("feature".to_owned(), Some(201.0)))
    );
    assert_eq!(colours(&config).len(), 5);
}

#[test]
fn a_tag_that_colours_nothing_is_renamed_without_touching_the_colours() {
    let mut config = BoardConfig::default();
    config.retag(&tag("plan"), None);
    assert_eq!(config.tags, None);
    assert_eq!(config.retagged(&tags(&["plan", "pots"])), tags(&["pots"]));
}

#[test]
fn renames_not_yet_followed_compose_so_every_note_ends_at_the_last_name() {
    let mut config = BoardConfig::default();
    config.retag(&tag("plan"), Some(&tag("crop")));
    config.retag(&tag("crop"), Some(&tag("harvest")));
    assert_eq!(config.retagged(&tags(&["plan"])), tags(&["harvest"]));
    assert_eq!(config.retagged(&tags(&["crop"])), tags(&["harvest"]));
    config.retag(&tag("harvest"), Some(&tag("plan")));
    assert_eq!(config.retagged(&tags(&["plan"])), tags(&["plan"]));
    assert_eq!(config.retagged(&tags(&["crop"])), tags(&["plan"]));
    assert_eq!(config.retagged(&tags(&["harvest"])), tags(&["plan"]));
}
