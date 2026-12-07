use wb_model::{LookAlike, Tag, first_look_alike};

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
