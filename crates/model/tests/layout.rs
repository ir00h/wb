use serde_json::{Value, json};
use wb_model::{
    Invalid, LayoutKey, LayoutSetting, adjusted, describe, layout_setting, tidied, unreadable,
};

#[test]
fn the_keys_whose_values_the_app_ignores_are_named_in_alphabetical_order() {
    let layout = json!({
        "view": "tiles",
        "arrange": "grid",
        "columns": 0,
        "width": {"size": "huge"},
        "height": {"size": "fit", "min": 10},
        "colour": "red"
    });
    assert_eq!(unreadable(&layout), ["columns", "view", "width"]);
    assert!(unreadable(&json!({"arrange": "row", "cardColumns": 12})).is_empty());
    assert!(unreadable(&json!("grid")).is_empty());
}

fn set(key: LayoutKey, text: &str) -> LayoutSetting {
    layout_setting(key, text).expect("a setting")
}

fn written(layout: Option<&Value>) -> String {
    layout.map_or_else(|| "null".to_owned(), Value::to_string)
}

#[test]
fn a_layout_is_written_in_one_key_order_and_described_by_its_option_names() {
    let layout = adjusted(
        None,
        &[
            set(LayoutKey::View, "Compact"),
            set(LayoutKey::MaxWidth, "900"),
            set(LayoutKey::Width, "fit"),
            set(LayoutKey::Arrange, "grid"),
            set(LayoutKey::CardColumns, "2"),
            set(LayoutKey::Height, "600.5"),
        ],
    )
    .expect("adjusted");
    assert_eq!(
        written(layout.as_ref()),
        r#"{"arrange":"grid","width":{"size":"fit","max":900},"height":{"size":600.5},"view":"compact","cardColumns":2}"#
    );
    assert_eq!(
        describe(layout.as_ref()),
        "arrange grid, card-columns 2, height 600.5, view compact, width fit max 900"
    );
    assert_eq!(describe(None), "-");
}

#[test]
fn none_takes_a_key_away_and_a_size_changes_part_by_part() {
    let start = json!({ "view": "list", "width": { "size": "fit", "min": 200, "max": 900 } });
    let cleared = adjusted(
        Some(&start),
        &[set(LayoutKey::View, "none"), set(LayoutKey::Width, "none")],
    )
    .expect("adjusted");
    assert_eq!(
        written(cleared.as_ref()),
        r#"{"width":{"min":200,"max":900}}"#
    );
    let refused = adjusted(Some(&start), &[set(LayoutKey::MinWidth, "1000")]);
    assert_eq!(
        refused,
        Err(Invalid::SizeBounds {
            axis: "width".to_owned(),
            min: "1000".to_owned(),
            max: "900".to_owned()
        })
    );
    assert_eq!(
        refused.expect_err("refused").to_string(),
        "the width: min 1000 is above max 900"
    );
    let emptied = adjusted(
        Some(&json!({ "view": "list" })),
        &[set(LayoutKey::View, "none")],
    )
    .expect("adjusted");
    assert_eq!(emptied, None);
}

#[test]
fn values_not_understood_are_kept_in_name_order_after_the_known_keys_until_set() {
    let start = json!({ "view": "huge", "columns": 12, "shade": "dark", "arrange": "row" });
    assert_eq!(
        written(tidied(&start).as_ref()),
        r#"{"arrange":"row","columns":8,"shade":"dark","view":"huge"}"#
    );
    let set_view = adjusted(Some(&start), &[set(LayoutKey::View, "list")]).expect("adjusted");
    assert_eq!(
        written(set_view.as_ref()),
        r#"{"arrange":"row","columns":8,"view":"list","shade":"dark"}"#
    );
}

#[test]
fn each_option_takes_the_words_and_numbers_it_lists() {
    let refused = |key, text| layout_setting(key, text).expect_err("refused");
    assert_eq!(
        refused(LayoutKey::View, "Huge"),
        "\"huge\" is not one of the values listed"
    );
    assert_eq!(
        refused(LayoutKey::Columns, "9"),
        "columns are a whole number from 1 to 8, or none, not \"9\""
    );
    assert_eq!(
        refused(LayoutKey::Width, "wide"),
        "a size is fit, fill or a number above 0, or none, not \"wide\""
    );
    assert_eq!(
        refused(LayoutKey::MaxHeight, "0"),
        "a bound is a number above 0, or none, not \"0\""
    );
    assert_eq!(
        layout_setting(LayoutKey::CardColumns, "auto").map(|setting| setting.value),
        Ok(None)
    );
    assert_eq!(
        layout_setting(LayoutKey::Arrange, "NONE").map(|setting| setting.value),
        Ok(None)
    );
}
