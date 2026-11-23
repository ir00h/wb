use serde_json::json;
use wb_model::{
    BoardConfig, BoardFile, BoardId, BoardSettings, BoardState, Change, Invalid, LayoutChange,
    LayoutKey, Op, Refused, board_inverse, layout_setting, set_board,
};

const NAMES: [&str; 3] = ["Garden", "Back garden", "  Back   garden "];
const HUES: [Option<f64>; 3] = [None, Some(120.0), Some(30.5)];

fn garden() -> BoardId {
    BoardId::parse("garden").expect("id")
}

fn state(file: &BoardFile, config: &BoardConfig) -> BoardState {
    BoardState::of(&garden(), file, config)
}

fn layouts() -> Vec<Option<LayoutChange>> {
    let setting = |key, text| layout_setting(key, text).expect("a setting");
    vec![
        None,
        Some(LayoutChange::Adjust {
            settings: vec![setting(LayoutKey::Arrange, "row")],
        }),
        Some(LayoutChange::Adjust {
            settings: vec![
                setting(LayoutKey::Arrange, "none"),
                setting(LayoutKey::View, "list"),
            ],
        }),
        Some(LayoutChange::Set {
            layout: Change {
                base: None,
                to: None,
            },
        }),
    ]
}

fn starts() -> Vec<(BoardFile, BoardConfig)> {
    let mut plain = BoardFile::new("Garden");
    plain.extra.insert("view".to_owned(), json!({"zoom": 2}));
    let mut coloured = BoardConfig {
        hue: Some(120.into()),
        layout: Some(json!({"arrange": "grid", "columns": 2})),
        ..BoardConfig::default()
    };
    coloured.extra.insert("own".to_owned(), json!([1]));
    vec![(plain.clone(), BoardConfig::default()), (plain, coloured)]
}

#[test]
fn every_board_setting_followed_by_its_inverse_gives_the_board_back() {
    let mut applied = 0;
    for (file, config) in starts() {
        for name in [None].into_iter().chain(NAMES.map(Some)) {
            for hue in [None].into_iter().chain(HUES.map(Some)) {
                for layout in layouts() {
                    let settings = BoardSettings {
                        name: name.map(|to| Change {
                            base: None,
                            to: to.to_owned(),
                        }),
                        hue: hue.map(|to| Change { base: None, to }),
                        layout,
                    };
                    let (mut after_file, mut after_config) = (file.clone(), config.clone());
                    set_board(&mut after_file, &mut after_config, &settings).expect("applies");
                    applied += 1;
                    let (before, after) =
                        (state(&file, &config), state(&after_file, &after_config));
                    let Some(Op::SetBoard { settings: back }) = board_inverse(&before, &after)
                    else {
                        assert_eq!(before, after, "{settings:?} changed nothing");
                        continue;
                    };
                    set_board(&mut after_file, &mut after_config, &back).expect("the inverse");
                    assert_eq!(after_file, file, "{settings:?}");
                    assert_eq!(state(&after_file, &after_config), before, "{settings:?}");
                    assert_eq!(after_config.extra, config.extra);
                }
            }
        }
    }
    assert!(applied > 100, "{applied}");
}

#[test]
fn an_inverse_is_refused_once_the_board_moved_on() {
    let (mut file, mut config) = (BoardFile::new("Garden"), BoardConfig::default());
    let before = state(&file, &config);
    let settings = BoardSettings {
        name: Some(Change {
            base: None,
            to: "Yard".to_owned(),
        }),
        hue: Some(Change {
            base: None,
            to: Some(90.0),
        }),
        layout: None,
    };
    set_board(&mut file, &mut config, &settings).expect("applies");
    let Some(Op::SetBoard { settings: back }) = board_inverse(&before, &state(&file, &config))
    else {
        panic!("an inverse")
    };
    file.name = "Allotment".to_owned();
    let untouched = (file.clone(), config.clone());
    assert_eq!(
        set_board(&mut file, &mut config, &back),
        Err(Refused::Stale(wb_model::StaleBase::Board))
    );
    assert_eq!((file, config), untouched);
}

#[test]
fn a_board_keeps_a_name_and_a_hue_in_range() {
    let (mut file, mut config) = (BoardFile::new("Garden"), BoardConfig::default());
    let blank = BoardSettings {
        name: Some(Change {
            base: None,
            to: " \t".to_owned(),
        }),
        ..BoardSettings::default()
    };
    assert_eq!(
        set_board(&mut file, &mut config, &blank),
        Err(Refused::Invalid(Invalid::EmptyBoardName))
    );
    let red_hot = BoardSettings {
        hue: Some(Change {
            base: None,
            to: Some(361.0),
        }),
        ..BoardSettings::default()
    };
    assert_eq!(
        set_board(&mut file, &mut config, &red_hot),
        Err(Refused::Invalid(Invalid::HueOutOfRange))
    );
    assert_eq!(file.name, "Garden");
}
