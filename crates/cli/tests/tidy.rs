mod common;

use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use common::{Run, Scratch};
use serde_json::{Value, json};
use wb_model::REQUEST_TTL_MS;

fn seeded(name: &str) -> Scratch {
    let scratch = Scratch::new(name);
    scratch.wb(&["board", "add", "Garden"]).ok();
    write_config(
        &scratch,
        &json!({"version": 1, "sections": [
            {"id": "sbeds01", "name": "Beds"},
            {"id": "sspri01", "name": "Spring", "parent": "sbeds01"},
        ]}),
    );
    scratch
}

fn write_config(scratch: &Scratch, config: &Value) {
    fs::write(
        scratch.workspace().join("garden/board.config.json"),
        config.to_string(),
    )
    .expect("the config");
}

fn config(scratch: &Scratch) -> Value {
    serde_json::from_str(&scratch.read("garden/board.config.json")).expect("a config")
}

fn wb(scratch: &Scratch, args: &[&str]) -> Run {
    let mut all = vec!["--board", "garden"];
    all.extend_from_slice(args);
    scratch.wb(&all)
}

fn now_ms() -> u64 {
    let since = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("a clock after 1970");
    u64::try_from(since.as_millis()).expect("a time in milliseconds")
}

fn waiting(scratch: &Scratch) -> Vec<Value> {
    config(scratch)["requests"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

fn without_id(answer: &Value) -> Value {
    let mut answer = answer.clone();
    let fields = answer.as_object_mut().expect("an object");
    let id = fields.remove("id").expect("an id");
    let id = id.as_str().expect("an id");
    assert!(id.len() == 7 && id.starts_with('r'), "a request id: {id}");
    answer
}

fn without_id_and_time(request: &Value) -> Value {
    let mut request = without_id(request);
    let at = request
        .as_object_mut()
        .and_then(|fields| fields.remove("at"))
        .expect("a time");
    assert!(now_ms().abs_diff(at.as_u64().expect("ms")) < REQUEST_TTL_MS);
    request
}

#[test]
fn board_tidy_asks_the_app_to_tidy_the_whole_board_once() {
    let scratch = seeded("tidy-board");
    let asked = wb(&scratch, &["board", "tidy"]).ok();
    let requests = waiting(&scratch);
    assert_eq!(requests.len(), 1);
    let id = requests[0]["id"].as_str().expect("an id");
    assert_eq!(
        asked.stdout,
        format!(
            "Asked the app to tidy the board once (request {id}); it does so when it has the board open, within a day\n"
        )
    );
    assert_eq!(without_id_and_time(&requests[0]), json!({"kind": "tidy"}));
    let answer = wb(&scratch, &["board", "tidy", "--json"]).ok().json();
    assert_eq!(
        without_id(&answer),
        json!({"kind": "tidy", "target": null, "path": null, "layout": null})
    );
    assert_eq!(waiting(&scratch).len(), 2);
}

#[test]
fn section_tidy_names_the_section_and_the_layout_for_this_once() {
    let scratch = seeded("tidy-section");
    let asked = wb(&scratch, &["section", "tidy", "beds / spring"]).ok();
    let id = waiting(&scratch)[0]["id"]
        .as_str()
        .expect("an id")
        .to_owned();
    assert_eq!(
        asked.stdout,
        format!(
            "Asked the app to tidy \"Beds / Spring\" once (request {id}); it does so when it has the board open, within a day\n"
        )
    );
    let answer = wb(
        &scratch,
        &[
            "section",
            "tidy",
            "sbeds01",
            "--arrange",
            "grid",
            "--columns",
            "3",
            "--card-order",
            "title",
            "--card-columns",
            "auto",
            "--width",
            "fill",
            "--min-width",
            "200",
            "--json",
        ],
    )
    .ok()
    .json();
    let layout = json!({"arrange": "grid", "columns": 3, "width": {"size": "fill", "min": 200}, "cardOrder": "title"});
    assert_eq!(
        without_id(&answer),
        json!({"kind": "tidy", "target": "sbeds01", "path": "Beds", "layout": layout})
    );
    let requests = waiting(&scratch);
    assert_eq!(
        without_id_and_time(&requests[0]),
        json!({"kind": "tidy", "target": "sspri01"})
    );
    assert_eq!(
        without_id_and_time(&requests[1]),
        json!({"kind": "tidy", "target": "sbeds01", "layout": layout})
    );
    assert_eq!(
        config(&scratch)["sections"][0],
        json!({"id": "sbeds01", "name": "Beds"})
    );
}

#[test]
fn a_request_that_waited_more_than_a_day_is_dropped_when_another_is_asked_for() {
    let scratch = seeded("tidy-expired");
    let now = now_ms();
    let mut seeded = config(&scratch);
    seeded["requests"] = json!([
        {"id": "rold001", "kind": "tidy", "at": now - REQUEST_TTL_MS - 60_000},
        {"id": "rodd001", "kind": "paint"},
        {"id": "rnew001", "kind": "paint", "at": now, "colour": "green"},
    ]);
    write_config(&scratch, &seeded);
    wb(&scratch, &["board", "tidy"]).ok();
    let requests = waiting(&scratch);
    assert_eq!(requests.len(), 2);
    assert_eq!(
        requests[0],
        json!({"id": "rnew001", "kind": "paint", "at": now, "colour": "green"})
    );
    assert_eq!(requests[1]["kind"], "tidy");
}

#[test]
fn section_tidy_refuses_a_section_the_board_lacks_and_changes_nothing() {
    let scratch = seeded("tidy-refused");
    let before = scratch.fingerprint("garden");
    let refused = wb(&scratch, &["section", "tidy", "Attic"]);
    assert_eq!(
        (refused.stderr.as_str(), refused.code),
        (
            "There is no section \"Attic\" on this board; sections: Beds; Beds / Spring.\n",
            1
        )
    );
    let bad = wb(&scratch, &["section", "tidy", "Beds", "--columns", "9"]);
    assert_eq!(bad.code, 2);
    assert!(
        bad.stderr
            .contains("columns are a whole number from 1 to 8, or none, not \"9\"")
    );
    assert_eq!(scratch.fingerprint("garden"), before);
}

#[test]
fn board_tidy_writes_the_config_of_a_board_that_has_none() {
    let scratch = Scratch::new("tidy-no-config");
    scratch.wb(&["board", "add", "Garden"]).ok();
    assert!(
        !scratch
            .workspace()
            .join("garden/board.config.json")
            .exists()
    );
    wb(&scratch, &["board", "tidy"]).ok();
    let written = config(&scratch);
    assert_eq!(written["version"], 1);
    assert_eq!(waiting(&scratch).len(), 1);
}
