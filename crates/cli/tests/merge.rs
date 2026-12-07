mod common;

use common::{Garden, Run};
use serde_json::json;

struct Branched {
    garden: Garden,
    note: String,
}

impl Branched {
    fn new(name: &str) -> Branched {
        let garden = Garden::new(name);
        let note = garden.add_note(&["--title", "Plant list", "--body", "Beans.\nPeas.\nCorn."]);
        for step in [
            &["edit", "--body", "Beans, two rows.\nPeas.\nCorn."][..],
            &["head", "v1"],
            &["edit", "--body", "Beans.\nPeas.\nCorn, by the fence."],
            &["edit", "--title", "Plant list, spring"],
            &["head", "v1"],
            &["edit", "--body", "Beans, three rows.\nPeas.\nCorn."],
        ] {
            let mut args = vec!["note", step[0], note.as_str()];
            args.extend_from_slice(&step[1..]);
            garden.wb(&args).ok();
        }
        Branched { garden, note }
    }

    fn merge(&self, args: &[&str]) -> Run {
        let mut all = vec!["note", "merge", self.note.as_str()];
        all.extend_from_slice(args);
        self.garden.wb(&all)
    }

    fn said(&self, run: &Run) -> (String, String, i32) {
        let note = [("nNOTE00", self.note.as_str())];
        (
            self.garden.normalise(&run.stdout, &note),
            self.garden.normalise(&run.stderr, &note),
            run.code,
        )
    }
}

fn text(stdout: &str) -> (String, String, i32) {
    (stdout.to_owned(), String::new(), 0)
}

fn refused(stderr: &str) -> (String, String, i32) {
    (String::new(), stderr.to_owned(), 1)
}

#[test]
fn merge_without_text_takes_the_change_of_each_side_and_records_both_parents() {
    let branched = Branched::new("merge-clean");
    let draft = branched
        .merge(&["v2", "v4", "--draft", "--json"])
        .ok()
        .json();
    assert_eq!(
        draft,
        json!({
            "id": branched.note,
            "board": "garden",
            "a": "v2",
            "b": "v4",
            "base": "v1",
            "conflicts": 0,
            "text": "# Plant list, spring\n\nBeans, two rows.\nPeas.\nCorn, by the fence.\n"
        })
    );
    let merged = branched.merge(&["v2", "v4"]);
    assert_eq!(
        branched.said(&merged),
        text(
            "nNOTE00 merged v2 and v4 into v6, its head now: Plant list, spring\n<tmp>/ws/garden/plant-list-spring-nNOTE00.md\n"
        )
    );
    let history = branched
        .garden
        .wb(&["note", "history", &branched.note, "--json"])
        .ok()
        .json();
    assert_eq!(history["head"], "v6");
    assert_eq!(history["versions"][5]["parents"], json!(["v2", "v4"]));
}

#[test]
fn a_conflict_is_drafted_with_markers_refused_without_text_and_settled_with_text() {
    let branched = Branched::new("merge-conflict");
    let draft = branched.merge(&["v2", "v5", "--draft"]);
    assert_eq!(
        branched.said(&draft),
        text(
            "# Plant list\n\n<<<<<<< v2\nBeans, two rows.\n=======\nBeans, three rows.\n>>>>>>> v5\nPeas.\nCorn.\n"
        )
    );
    assert_eq!(
        branched.said(&branched.merge(&["v2", "v5"])),
        refused(
            "V2 and v5 conflict in 1 place; settle them by hand: `wb note merge nNOTE00 v2 v5 --draft > merged.md`, edit it, then `wb note merge nNOTE00 v2 v5 --file merged.md`.\n"
        )
    );
    assert_eq!(
        branched.said(&branched.merge(&["v2", "v5", "--body", &draft.stdout])),
        refused(
            "The merged text still has a conflict marked (<<<<<<< … >>>>>>>); settle it first.\n"
        )
    );
    let settled = branched.merge(&[
        "v2",
        "v5",
        "--body",
        "# Plant list, settled\n\nBeans, in rows.\nPeas.\nCorn.",
        "--json",
    ]);
    assert_eq!(settled.ok().json()["head"], "v6");
    assert_eq!(
        branched.garden.normalise(
            &branched
                .garden
                .scratch
                .read(&format!("garden/plant-list-settled-{}.md", branched.note)),
            &[("nNOTE00", &branched.note)]
        ),
        "---\nid: nNOTE00\n---\n\n# Plant list, settled\n\nBeans, in rows.\nPeas.\nCorn.\n"
    );
}

#[test]
fn merge_refuses_one_version_twice_a_missing_version_and_a_missing_note() {
    let branched = Branched::new("merge-refused");
    assert_eq!(
        branched.said(&branched.merge(&["v2", "v2"])),
        refused("V2 and v2 are one version; a merge needs two.\n")
    );
    assert_eq!(
        branched.said(&branched.merge(&["v2", "v9", "--draft"])),
        refused("The note nNOTE00 has no version v9; `wb note history nNOTE00` lists them.\n")
    );
    let missing = branched
        .garden
        .wb(&["note", "merge", "nzzzzzz", "v1", "v2"]);
    assert_eq!(
        branched.said(&missing),
        refused(
            "There is no note nzzzzzz on board garden; `wb note list` shows the notes there are.\n"
        )
    );
}
