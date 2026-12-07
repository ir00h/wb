mod common;

use common::{Garden, Run, run, text_of};
use serde_json::json;

const COLUMNS_ENV: &str = "COLUMNS";
const NARROW: &str = "40";
const WIDE: &str = "400";

struct Linked {
    garden: Garden,
    plant: String,
    soup: String,
    map: String,
    lonely: String,
}

impl Linked {
    fn new(name: &str) -> Linked {
        let garden = Garden::new(name);
        garden.scratch.wb(&["board", "add", "Kitchen"]).ok();
        let plant = garden.add_note(&[
            "--title",
            "Plant list",
            "--section",
            "Beds",
            "--tag",
            "plan",
            "--body",
            "Beans and peas.",
        ]);
        let soup = text_of(
            &garden
                .scratch
                .wb(&[
                    "--board",
                    "kitchen",
                    "note",
                    "add",
                    "--json",
                    "--title",
                    "Bean soup",
                    "--body",
                    &format!("Uses [[garden#{plant}|the beans]] from the beds."),
                ])
                .ok()
                .json(),
            "id",
        );
        let map = garden.add_note(&[
            "--title",
            "Bed map",
            "--section",
            "Beds / Spring",
            "--body",
            &format!(
                "See [[{plant}]] and [[kitchen#{soup}]].\nNot a link: `[[nzzzzzz]]`.\nAgain [[{plant}|the list]]."
            ),
        ]);
        let lonely = garden.add_note(&["--title", "Lonely", "--body", "Water the beds."]);
        Linked {
            garden,
            plant,
            soup,
            map,
            lonely,
        }
    }

    fn wb(&self, args: &[&str]) -> Run {
        self.garden.wb(args)
    }

    fn normalise(&self, text: &str) -> String {
        self.garden.normalise(
            text,
            &[
                ("nPLANT0", &self.plant),
                ("nSOUP00", &self.soup),
                ("nMAP000", &self.map),
                ("nLONELY", &self.lonely),
            ],
        )
    }
}

#[test]
fn links_lists_each_link_outside_code_with_the_title_it_reaches() {
    let linked = Linked::new("links");
    let run = linked.wb(&["links", &linked.map]).ok();
    assert_eq!(
        linked.normalise(&run.stdout),
        "TARGET           TITLE       LABEL\nnPLANT0          Plant list\nkitchen#nSOUP00  Bean soup\nnPLANT0          Plant list  the list\n"
    );
    let from_kitchen = linked
        .garden
        .scratch
        .wb(&["--board", "kitchen", "links", "--json", &linked.soup])
        .ok();
    assert_eq!(
        from_kitchen.json(),
        json!([{"target": format!("garden#{}", linked.plant), "board": "garden", "id": linked.plant, "label": "the beans", "exists": true, "title": "Plant list"}])
    );
    let named = linked
        .wb(&["links", &format!("kitchen#{}", linked.soup)])
        .ok();
    assert_eq!(named.stdout, from_kitchen_text(&linked));
    assert_eq!(
        linked.wb(&["links", &linked.lonely]).ok().stdout,
        "No links.\n"
    );
    assert_eq!(
        linked.wb(&["links", "--json", &linked.lonely]).ok().stdout,
        "[]\n"
    );
}

fn from_kitchen_text(linked: &Linked) -> String {
    linked
        .garden
        .scratch
        .wb(&["--board", "kitchen", "links", &linked.soup])
        .ok()
        .stdout
}

#[test]
fn links_shows_a_link_that_reaches_no_note_as_missing() {
    let linked = Linked::new("links-missing");
    let odd = linked.garden.add_note(&[
        "--title",
        "Odd links",
        "--allow-broken-links",
        "--body",
        &format!(
            "[[n99|gone]] [[Kitchen#{}]] [[Plant list]] [[nowhere#{}]]",
            linked.soup, linked.plant
        ),
    ]);
    let run = linked.wb(&["links", &odd]).ok();
    assert_eq!(
        linked.normalise(&run.stdout),
        "TARGET           TITLE      LABEL\nn99              (missing)  gone\nKitchen#nSOUP00  (missing)\nPlant list       (missing)\nnowhere#nPLANT0  (missing)\n"
    );
    let json = linked.wb(&["links", "--json", &odd]).ok().json();
    assert_eq!(
        json[1],
        json!({"target": format!("Kitchen#{}", linked.soup), "board": "Kitchen", "id": linked.soup, "label": null, "exists": false, "title": null})
    );
    assert_eq!(json[2]["board"], "garden");
}

#[test]
fn links_and_backlinks_refuse_a_note_or_board_that_is_not_there() {
    let linked = Linked::new("links-refused");
    for command in ["links", "backlinks"] {
        let run = linked.wb(&[command, "n0000000"]);
        assert_eq!(
            (run.code, run.stderr.as_str()),
            (
                1,
                "There is no note n0000000 on board garden; `wb note list` shows the notes there are.\n"
            )
        );
        let run = linked.wb(&[command, &format!("nowhere#{}", linked.plant)]);
        assert_eq!(
            (run.code, run.stderr.as_str()),
            (1, "There is no board nowhere; boards: garden, kitchen.\n")
        );
        assert_eq!(linked.wb(&[command]).code, 2);
    }
}

#[test]
fn backlinks_come_from_the_note_s_board_and_with_all_boards_from_every_board() {
    let linked = Linked::new("backlinks");
    linked
        .wb(&[
            "note",
            "edit",
            &linked.plant,
            "--append",
            "--body",
            &format!("Self [[{}]].", linked.plant),
        ])
        .ok();
    let same = linked.wb(&["backlinks", &linked.plant]).ok();
    assert_eq!(
        linked.normalise(&same.stdout),
        "ID       TITLE    SECTION\nnMAP000  Bed map  Beds / Spring\n"
    );
    let every = linked
        .wb(&["backlinks", "--all-boards", &linked.plant])
        .ok();
    assert_eq!(
        linked.normalise(&every.stdout),
        "ID               TITLE      SECTION\ngarden#nMAP000   Bed map    Beds / Spring\nkitchen#nSOUP00  Bean soup  -\n"
    );
    let json = linked
        .wb(&["backlinks", "--all-boards", "--json", &linked.plant])
        .ok();
    assert_eq!(
        linked.normalise(&json.stdout),
        serde_json::to_string_pretty(&json!([
            {"board": "garden", "id": "nMAP000", "title": "Bed map", "section": "Beds / Spring", "path": "<tmp>/ws/garden/bed-map-nMAP000.md", "label": null},
            {"board": "kitchen", "id": "nSOUP00", "title": "Bean soup", "section": null, "path": "<tmp>/ws/kitchen/bean-soup-nSOUP00.md", "label": "the beans"},
        ]))
        .expect("JSON")
            + "\n"
    );
    let soup = format!("kitchen#{}", linked.soup);
    assert_eq!(
        linked.wb(&["backlinks", &soup]).ok().stdout,
        "No backlinks.\n"
    );
    assert_eq!(
        linked.normalise(&linked.wb(&["backlinks", "--all-boards", &soup]).ok().stdout),
        "ID       TITLE    SECTION\nnMAP000  Bed map  Beds / Spring\n"
    );
    assert_eq!(
        linked
            .wb(&["backlinks", "--json", &linked.lonely])
            .ok()
            .stdout,
        "[]\n"
    );
}

#[test]
fn search_finds_the_whole_text_in_a_title_line_or_tag_of_the_filtered_notes() {
    let linked = Linked::new("search");
    let run = linked.wb(&["search", "BEANS"]).ok();
    assert_eq!(
        linked.normalise(&run.stdout),
        "ID       TITLE       SECTION  TAGS  MATCH\nnPLANT0  Plant list  Beds     plan  Beans and peas.\n"
    );
    assert_eq!(
        linked.normalise(&linked.wb(&["search", "plan", "--json"]).ok().stdout),
        serde_json::to_string_pretty(&json!([{"id": "nPLANT0", "title": "Plant list", "section": "Beds", "tags": ["plan"], "line": "Plant list", "path": "<tmp>/ws/garden/plant-list-nPLANT0.md"}]))
            .expect("JSON")
            + "\n"
    );
    assert_eq!(
        linked.wb(&["search", "beans peas"]).ok().stdout,
        "Nothing found.\n"
    );
    assert_eq!(
        linked.wb(&["search", "nothing", "--json"]).ok().stdout,
        "[]\n"
    );
    let ids = |args: &[&str]| {
        let mut all = vec!["search", "--json"];
        all.extend_from_slice(args);
        linked
            .wb(&all)
            .ok()
            .json()
            .as_array()
            .expect("hits")
            .iter()
            .map(|hit| linked.normalise(&text_of(hit, "id")))
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(&["see"]), ["nMAP000"]);
    assert_eq!(ids(&["the", "--section", "Beds"]), ["nMAP000"]);
    assert_eq!(
        ids(&["the", "--section", "Beds", "--exact"]),
        Vec::<String>::new()
    );
    assert_eq!(ids(&["the", "--tag", "plan"]), Vec::<String>::new());
    assert_eq!(ids(&["water"]), ["nLONELY"]);
    linked.wb(&["note", "rm", &linked.lonely]).ok();
    assert_eq!(ids(&["water"]), Vec::<String>::new());
    assert_eq!(ids(&["water", "--deleted"]), ["nLONELY"]);
}

#[test]
fn search_cuts_long_titles_and_lines_and_refuses_empty_text() {
    let linked = Linked::new("search-long");
    let body = format!("{}needle at the end", "word ".repeat(30));
    linked.garden.add_note(&[
        "--title",
        "A title that is long enough to be cut in the table of hits",
        "--body",
        &body,
    ]);
    let run = linked.wb(&["search", "needle"]).ok();
    let row = run.stdout.lines().nth(1).expect("a hit");
    assert!(
        row.contains("  A title that is long enough to be cut i…  -        -     word word word word word word word word word word word word word word…"),
        "{row}"
    );
    for text in ["", "   "] {
        let refused = linked.wb(&["search", text]);
        assert_eq!(
            (refused.code, refused.stderr.as_str()),
            (
                1,
                "Search needs some text; `wb note list` lists every note.\n"
            )
        );
    }
    let section = linked.wb(&["search", "x", "--section", "Shed"]);
    assert_eq!(section.code, 1);
    assert!(
        section
            .stderr
            .starts_with("There is no section \"Shed\" on this board; sections: Beds;"),
        "{}",
        section.stderr
    );
    assert_eq!(linked.wb(&["search", "x", "--exact"]).code, 2);
}

#[test]
fn the_help_of_links_backlinks_and_search_is_the_same_at_any_width() {
    let linked = Linked::new("links-help");
    for command in ["links", "backlinks", "search"] {
        let help = |columns: &str| {
            let mut wb = linked.garden.scratch.command();
            wb.env(COLUMNS_ENV, columns)
                .arg("--workspace")
                .arg(linked.garden.scratch.workspace())
                .args([command, "--help"]);
            run(wb, None).ok().stdout
        };
        assert_eq!(help(NARROW), help(WIDE), "`wb {command} --help`");
    }
}

#[test]
fn note_show_lists_the_links_and_the_backlinks_from_the_note_s_board() {
    let linked = Linked::new("note-show-links");
    let shown = linked.wb(&["note", "show", &linked.map]).ok();
    assert!(
        linked.normalise(&shown.stdout).ends_with(
            "Again [[nPLANT0|the list]].\n\nLinks:\n  nPLANT0  Plant list\n  kitchen#nSOUP00  Bean soup\n  nPLANT0  Plant list\n\nBacklinks: none\n"
        ),
        "{}",
        shown.stdout
    );
    let plant = linked.wb(&["note", "show", &linked.plant]).ok();
    assert!(
        linked
            .normalise(&plant.stdout)
            .ends_with("Beans and peas.\n\nBacklinks:\n  nMAP000  Bed map\n"),
        "{}",
        plant.stdout
    );
    let json = linked
        .wb(&["note", "show", "--json", &linked.plant])
        .ok()
        .json();
    assert_eq!(json["links"], json!([]));
    assert_eq!(
        linked.normalise(&json["backlinks"].to_string()),
        json!([{"board": "garden", "id": "nMAP000", "title": "Bed map", "section": "Beds / Spring", "path": "<tmp>/ws/garden/bed-map-nMAP000.md", "label": null}]).to_string()
    );
    let soup = linked
        .garden
        .scratch
        .wb(&["--board", "kitchen", "note", "show", "--json", &linked.soup])
        .ok()
        .json();
    assert_eq!(
        soup["links"],
        json!([{"target": format!("garden#{}", linked.plant), "board": "garden", "id": linked.plant, "label": "the beans", "exists": true, "title": "Plant list"}])
    );
    assert_eq!(soup["backlinks"], json!([]));
    let gone = linked.garden.add_note(&[
        "--title",
        "Gone",
        "--allow-broken-links",
        "--body",
        "See [[n99]].",
    ]);
    let missing = linked.wb(&["note", "show", &gone]).ok();
    assert!(
        missing
            .stdout
            .ends_with("Links:\n  n99  (missing)\n\nBacklinks: none\n"),
        "{}",
        missing.stdout
    );
}

const BROKEN_HINT: &str = "link to an existing id, write [[board#id]] for a note on another board, or pass --allow-broken-links.\n";

#[test]
fn note_add_refuses_links_that_reach_no_note_unless_allowed() {
    let linked = Linked::new("note-add-broken");
    let refused = |body: &str| {
        let run = linked.wb(&["note", "add", "--title", "Broken", "--body", body]);
        assert_eq!(run.code, 1, "{body}: {}", run.stdout);
        linked.normalise(&run.stderr)
    };
    assert_eq!(
        refused("See [[n99]]."),
        format!("This link reaches no note: [[n99]]; {BROKEN_HINT}")
    );
    assert_eq!(
        refused(&format!(
            "[[n99|a label]] [[kitchen#n5]] [[{}]] [[garden#n98|b]]",
            linked.plant
        )),
        format!(
            "These links reach no note: [[n99|a label]], [[kitchen#n5]], [[garden#n98|b]]; {BROKEN_HINT}"
        )
    );
    for (body, written) in [
        ("[[Plant list]]", "[[Plant list]]"),
        (
            &format!("[[nowhere#{}]]", linked.plant)[..],
            "[[nowhere#nPLANT0]]",
        ),
        (
            &format!("[[Kitchen#{}]]", linked.soup)[..],
            "[[Kitchen#nSOUP00]]",
        ),
        (
            &format!("[[kitchen#{}]]", linked.plant)[..],
            "[[kitchen#nPLANT0]]",
        ),
    ] {
        assert_eq!(
            refused(body),
            format!("This link reaches no note: {written}; {BROKEN_HINT}")
        );
    }
    let before_the_section =
        linked.wb(&["note", "add", "--section", "Shed", "--body", "See [[n99]]."]);
    assert!(
        before_the_section
            .stderr
            .starts_with("This link reaches no note")
    );
    let piped = linked
        .garden
        .wb_with_stdin(&["note", "add", "--title", "Piped"], "See [[n99]].");
    assert!(piped.stderr.starts_with("This link reaches no note"));
    linked.garden.add_note(&[
        "--body",
        &format!(
            "Code `[[n99]]` and [[ {} | spaced ]] and [[{}|]].",
            linked.plant, linked.plant
        ),
    ]);
    let allowed = linked.garden.add_note(&[
        "--title",
        "Allowed",
        "--allow-broken-links",
        "--body",
        "See [[n99]].",
    ]);
    assert_eq!(
        text_of(
            &linked.wb(&["note", "show", "--json", &allowed]).ok().json(),
            "body"
        ),
        "See [[n99]]."
    );
}

#[test]
fn note_edit_checks_the_new_text_on_the_note_s_board_before_the_note_is_looked_up() {
    let linked = Linked::new("note-edit-broken");
    let edit = |board: &str, args: &[&str]| {
        let mut all = vec!["--board", board, "note", "edit"];
        all.extend_from_slice(args);
        let run = linked.garden.scratch.wb(&all);
        (run.code, linked.normalise(&run.stderr))
    };
    assert_eq!(
        edit(
            "garden",
            &[
                &linked.plant,
                "--append",
                "--body",
                "[[n97]] [[kitchen#n96]]"
            ]
        ),
        (
            1,
            format!("These links reach no note: [[n97]], [[kitchen#n96]]; {BROKEN_HINT}")
        )
    );
    assert_eq!(
        edit("garden", &["n0000000", "--body", "[[n98]]"]),
        (
            1,
            format!("This link reaches no note: [[n98]]; {BROKEN_HINT}")
        )
    );
    assert_eq!(
        edit("garden", &["n0000000", "--body", "[[n0000000]]"]),
        (
            1,
            "There is no note n0000000 on board garden; `wb note list` shows the notes there are.\n"
                .to_owned()
        )
    );
    let lonely = format!("garden#{}", linked.lonely);
    assert_eq!(
        edit(
            "kitchen",
            &[
                &lonely,
                "--append",
                "--body",
                &format!("[[{}]]", linked.soup)
            ]
        ),
        (
            1,
            format!("This link reaches no note: [[nSOUP00]]; {BROKEN_HINT}")
        )
    );
    for args in [
        vec![
            lonely.as_str(),
            "--append",
            "--body",
            "[[n95]]",
            "--allow-broken-links",
        ],
        vec![lonely.as_str(), "--title", "Lonely bed"],
        vec![lonely.as_str(), "--append", "--body", "Fine."],
        vec![
            lonely.as_str(),
            "--append",
            "--body",
            &format!("[[kitchen#{}]] [[{}]]", linked.soup, linked.lonely),
        ],
    ] {
        assert_eq!(edit("kitchen", &args), (0, String::new()), "{args:?}");
    }
}
