use wb_model::{
    BoardConfig, Change, LayoutChange, LayoutKey, Refused, Role, SectionChange, SectionId,
    SectionSettings, change_sections, layout_setting, section_inverse,
};

const CASES: u64 = 3000;
const NAMES: [&str; 6] = ["Beds", "beds", "Raised", "Shed", "Pots", "Seed  trays"];
const IDS: [&str; 6] = [
    "s1aaaaa", "s2bbbbb", "s3ccccc", "s4ddddd", "s5eeeee", "s6fffff",
];

struct Dice(u64);

impl Dice {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, count: usize) -> usize {
        usize::try_from(self.next() % count as u64).expect("small")
    }

    fn id(&mut self) -> SectionId {
        SectionId::parse(IDS[self.below(IDS.len())]).expect("id")
    }
}

fn board(dice: &mut Dice) -> BoardConfig {
    let mut config = BoardConfig::default();
    let id = |at: usize| IDS[at].to_owned();
    for (at, id) in IDS.iter().enumerate() {
        let id = SectionId::parse(id).expect("id");
        let parent = (at > 0 && dice.below(3) > 0)
            .then(|| SectionId::parse(IDS[dice.below(at)]).expect("id"));
        let name = NAMES[dice.below(NAMES.len())];
        if config
            .add_section(&id, name, parent.as_ref(), "", None)
            .is_err()
        {
            config
                .add_section(&id, &format!("{name} {at}"), parent.as_ref(), "", None)
                .expect("a free name");
        }
    }
    config.default_section = Some(id(dice.below(IDS.len())));
    config.archive_section = Some(id(dice.below(IDS.len())));
    let mut written = serde_json::to_value(&config).expect("JSON");
    for entry in written["sections"]
        .as_array_mut()
        .expect("sections")
        .iter_mut()
    {
        let entry = entry.as_object_mut().expect("an entry");
        if dice.below(3) == 0 {
            entry.insert("alpha".to_owned(), serde_json::json!(true));
        }
        let next = id(dice.below(IDS.len()));
        if dice.below(2) == 0 && entry["id"] != next.as_str() {
            entry.insert("next".to_owned(), next.into());
        }
        if dice.below(3) == 0 {
            entry.insert("layout".to_owned(), serde_json::json!({ "view": "list" }));
        }
        if dice.below(3) == 0 {
            entry.insert("zeta".to_owned(), serde_json::json!(1));
        }
    }
    as_written(&serde_json::from_value(written).expect("a config"))
}

fn as_written(config: &BoardConfig) -> BoardConfig {
    BoardConfig::parse(&config.render().expect("text")).expect("a config")
}

fn change(dice: &mut Dice) -> SectionChange {
    let section = dice.id();
    if dice.below(4) == 0 {
        let role = if dice.below(2) == 0 {
            Role::Default
        } else {
            Role::Archive
        };
        return SectionChange::SetRole {
            role,
            section: Change {
                base: None,
                to: (dice.below(3) > 0).then(|| dice.id()),
            },
        };
    }
    if dice.below(3) == 0 {
        let keys = [
            (LayoutKey::View, "list"),
            (LayoutKey::Arrange, "grid"),
            (LayoutKey::Columns, "3"),
            (LayoutKey::MaxWidth, "900"),
            (LayoutKey::View, "none"),
        ];
        let settings = (0..dice.below(3))
            .map(|_| {
                let (key, text) = keys[dice.below(keys.len())];
                layout_setting(key, text).expect("a setting")
            })
            .collect::<Vec<_>>();
        return SectionChange::Set {
            section,
            settings: SectionSettings {
                layout: (!settings.is_empty()).then_some(LayoutChange::Adjust { settings }),
                next: (dice.below(2) == 0).then(|| Change {
                    base: None,
                    to: (dice.below(3) > 0).then(|| dice.id()),
                }),
            },
        };
    }
    if dice.below(3) == 0 {
        return SectionChange::Remove {
            section,
            recursive: dice.below(2) == 0,
            move_to: (dice.below(2) == 0).then(|| dice.id()),
        };
    }
    if dice.below(2) == 0 {
        SectionChange::Rename {
            section,
            name: Change {
                base: None,
                to: NAMES[dice.below(NAMES.len())].to_owned(),
            },
        }
    } else {
        SectionChange::Move {
            section,
            parent: Change {
                base: None,
                to: (dice.below(4) > 0).then(|| dice.id()),
            },
        }
    }
}

fn without_former_paths(config: &BoardConfig) -> BoardConfig {
    let mut config = config.clone();
    config.forget_former_paths();
    config
}

#[test]
fn every_section_change_followed_by_its_inverse_gives_the_config_back() {
    let mut dice = Dice(0x2545_f491_4f6c_dd1d);
    let mut applied = 0;
    for _ in 0..CASES {
        let before = board(&mut dice);
        let change = change(&mut dice);
        let mut after = before.clone();
        match change_sections(&mut after, &change) {
            Ok(_) => applied += 1,
            Err(Refused::Invalid(_)) => {
                assert_eq!(after, before, "a refused change wrote nothing: {change:?}");
                continue;
            }
            Err(other) => panic!("{change:?} answered {other:?}"),
        }
        let inverse = section_inverse(&change, &before, &after, &[]).expect("an inverse");
        let mut back = after.clone();
        change_sections(&mut back, &inverse)
            .unwrap_or_else(|refused| panic!("{inverse:?} of {change:?}: {refused:?}"));
        assert_eq!(
            without_former_paths(&back).render().expect("text"),
            without_former_paths(&before).render().expect("text"),
            "{change:?} then {inverse:?}"
        );
    }
    assert!(applied > CASES / 2, "only {applied} of {CASES} applied");
}

#[test]
fn an_inverse_is_refused_once_the_section_moved_on() {
    let mut config = BoardConfig::default();
    let beds = SectionId::parse(IDS[0]).expect("id");
    config
        .add_section(&beds, "Beds", None, "", None)
        .expect("Beds");
    let before = config.clone();
    let rename = |to: &str| SectionChange::Rename {
        section: beds.clone(),
        name: Change {
            base: None,
            to: to.to_owned(),
        },
    };
    change_sections(&mut config, &rename("Plots")).expect("renamed");
    let inverse = section_inverse(&rename("Plots"), &before, &config, &[]).expect("inverse");
    change_sections(&mut config, &rename("Rows")).expect("renamed again");
    let moved_on = config.clone();
    assert!(matches!(
        change_sections(&mut config, &inverse),
        Err(Refused::Stale(_))
    ));
    assert_eq!(config, moved_on);
}

#[test]
fn bringing_a_section_back_takes_no_role_another_section_got_meanwhile() {
    let mut config = BoardConfig::default();
    let (inbox, shed) = (
        SectionId::parse(IDS[0]).expect("id"),
        SectionId::parse(IDS[1]).expect("id"),
    );
    config
        .add_section(&inbox, "Inbox", None, "", None)
        .expect("Inbox");
    config
        .add_section(&shed, "Shed", None, "", None)
        .expect("Shed");
    config.default_section = Some(IDS[0].to_owned());
    let before = config.clone();
    let removal = SectionChange::Remove {
        section: inbox,
        recursive: false,
        move_to: None,
    };
    change_sections(&mut config, &removal).expect("removed");
    let inverse = section_inverse(&removal, &before, &config, &[]).expect("inverse");
    change_sections(
        &mut config,
        &SectionChange::SetRole {
            role: Role::Default,
            section: Change {
                base: None,
                to: Some(shed),
            },
        },
    )
    .expect("the role went to Shed");
    let meanwhile = config.clone();
    assert!(
        matches!(
            change_sections(&mut config, &inverse),
            Err(Refused::Stale(_))
        ),
        "{config:?}"
    );
    assert_eq!(config, meanwhile);
}
