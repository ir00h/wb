use serde_json::json;
use wb_model::{
    BoardEvent, BoardId, BoardInfo, BoardSnapshot, BodyChange, Canvas, Change, DraftSection, Note,
    NoteCard, NoteDraft, NoteEdit, NoteId, Op, Outcome, Parsed, Refused, SavedView, SectionId,
    SectionNode, SectionRef, StaleBase, StoredCard, StoredIn, Tag, TagHue, diff, edit_note, parse,
    render,
};

fn note_id(text: &str) -> NoteId {
    NoteId::parse(text).expect("note id")
}

fn card(id: &str, title: &str) -> NoteCard {
    NoteCard {
        id: note_id(id),
        title: title.to_owned(),
        body: String::new(),
        tags: Vec::new(),
        section: None,
        stack: None,
        order: None,
    }
}

fn section(id: &str, name: &str) -> SectionNode {
    SectionNode {
        id: SectionId::parse(id).expect("section id"),
        name: name.to_owned(),
        note: String::new(),
        hue: None,
        children: Vec::new(),
    }
}

fn snapshot(sections: Vec<SectionNode>, notes: Vec<NoteCard>) -> BoardSnapshot {
    BoardSnapshot {
        board: BoardInfo {
            id: BoardId::parse("garden").expect("board id"),
            name: "Garden".to_owned(),
        },
        sections,
        tags: Vec::new(),
        notes,
        strays: Vec::new(),
        canvas: Canvas::default(),
        view: None,
    }
}

fn plant_list() -> Note {
    Note {
        title: "Plant list".to_owned(),
        body: "Tomatoes".to_owned(),
        tags: Tag::list(&["vegetable"]),
        extra: vec![("variety".to_owned(), "San Marzano".to_owned())],
        ..Note::new(note_id("n1"))
    }
}

fn set(base: Option<&str>, to: &str) -> Change<String> {
    Change {
        base: base.map(str::to_owned),
        to: to.to_owned(),
    }
}

#[test]
fn two_equal_snapshots_differ_in_nothing() {
    let board = snapshot(vec![section("s1", "Beds")], vec![card("n1", "Plant list")]);
    assert_eq!(diff(&board, &board.clone()), Vec::new());
}

#[test]
fn the_difference_names_changed_added_and_removed_notes_and_new_sections() {
    let before = snapshot(
        vec![section("s1", "Beds")],
        vec![
            card("n1", "Plant list"),
            card("n2", "Seeds"),
            card("n3", "Tools"),
        ],
    );
    let after = snapshot(
        vec![section("s1", "Beds"), section("s2", "Harvest")],
        vec![
            card("n1", "Plant list 2027"),
            card("n3", "Tools"),
            card("n4", "Compost"),
        ],
    );
    assert_eq!(
        diff(&before, &after),
        [
            BoardEvent::SectionsChanged {
                sections: after.sections.clone()
            },
            BoardEvent::NoteChanged {
                note: card("n1", "Plant list 2027")
            },
            BoardEvent::NoteChanged {
                note: card("n4", "Compost")
            },
            BoardEvent::NoteRemoved {
                note: note_id("n2")
            },
        ]
    );
}

#[test]
fn an_edit_changes_only_the_fields_it_names() {
    let edit = NoteEdit {
        title: Some(set(Some("Plant list"), "Plant  list\n2027")),
        body: None,
    };
    let edited = edit_note(&plant_list(), &edit).expect("applied");
    assert_eq!(
        edited,
        Note {
            title: "Plant list 2027".to_owned(),
            ..plant_list()
        }
    );
}

#[test]
fn an_edit_whose_base_no_longer_matches_is_refused() {
    let stale_body = NoteEdit {
        title: None,
        body: Some(BodyChange::Set(set(Some("Potatoes"), "Beans"))),
    };
    assert_eq!(
        edit_note(&plant_list(), &stale_body),
        Err(Refused::Stale(StaleBase::Body))
    );
    let stale_title = NoteEdit {
        title: Some(set(Some("Seed list"), "Plants")),
        body: Some(BodyChange::Set(set(Some("Tomatoes"), "Beans"))),
    };
    assert_eq!(
        edit_note(&plant_list(), &stale_title),
        Err(Refused::Stale(StaleBase::Title))
    );
}

#[test]
fn an_edit_without_a_base_is_applied_to_whatever_is_there() {
    let blind = NoteEdit {
        title: None,
        body: Some(BodyChange::Set(set(None, "Beans\n\n"))),
    };
    assert_eq!(
        edit_note(&plant_list(), &blind).expect("applied").body,
        "Beans"
    );
}

#[test]
fn appended_text_becomes_a_new_paragraph() {
    let append = |text: &str| NoteEdit {
        title: None,
        body: Some(BodyChange::Append {
            text: text.to_owned(),
        }),
    };
    let once = edit_note(&plant_list(), &append("Beans\n")).expect("applied");
    assert_eq!(once.body, "Tomatoes\n\nBeans");
    let empty = Note {
        body: String::new(),
        ..plant_list()
    };
    assert_eq!(
        edit_note(&empty, &append("Beans")).expect("applied").body,
        "Beans"
    );
    assert_eq!(edit_note(&once, &append(" \n")).expect("applied"), once);
}

#[test]
fn text_appended_to_an_empty_body_is_kept_as_given() {
    let empty = Note {
        body: String::new(),
        ..plant_list()
    };
    let indented = NoteEdit {
        title: None,
        body: Some(BodyChange::Append {
            text: "    let rows = 4;\n    sow(rows);\n".to_owned(),
        }),
    };
    let edited = edit_note(&empty, &indented).expect("applied");
    assert_eq!(
        edited.body, "    let rows = 4;\n    sow(rows);",
        "the first line of the appended text lost its indent"
    );
    assert_eq!(parse(&render(&edited)), Parsed::Note(Box::new(edited)));
}

#[test]
fn operations_and_outcomes_cross_the_bridge_as_tagged_objects() {
    let op = Op::EditNote {
        note: note_id("n1"),
        edit: NoteEdit {
            title: None,
            body: Some(BodyChange::Set(set(Some("old"), "new"))),
        },
    };
    let sent = json!({
        "type": "editNote",
        "note": "n1",
        "edit": { "title": null, "body": { "type": "set", "base": "old", "to": "new" } }
    });
    assert_eq!(serde_json::to_value(&op).expect("json"), sent);
    assert_eq!(serde_json::from_value::<Op>(sent).expect("op"), op);
    assert_eq!(
        serde_json::to_value(Outcome::Conflict {
            current: card("n1", "T")
        })
        .expect("json"),
        json!({
            "type": "conflict",
            "current": {
                "id": "n1", "title": "T", "body": "", "tags": [], "section": null,
                "stack": null, "order": null
            }
        })
    );
}

#[test]
fn a_draft_says_where_its_note_goes_in_one_of_three_ways() {
    let draft = |section: DraftSection| NoteDraft {
        title: "Plant list".to_owned(),
        section,
        ..NoteDraft::default()
    };
    let sent = |section: serde_json::Value| json!({ "title": "Plant list", "body": "", "section": section, "tags": [], "source": "" });
    let named = DraftSection::Named {
        section: SectionRef::Id {
            id: SectionId::parse("s1").expect("section id"),
        },
    };
    for (section, written) in [
        (DraftSection::Default, json!({ "type": "default" })),
        (DraftSection::NoSection, json!({ "type": "noSection" })),
        (
            named,
            json!({ "type": "named", "section": { "type": "id", "id": "s1" } }),
        ),
    ] {
        let draft = draft(section);
        assert_eq!(
            serde_json::to_value(&draft).expect("json"),
            sent(written.clone())
        );
        assert_eq!(
            serde_json::from_value::<NoteDraft>(sent(written)).expect("draft"),
            draft
        );
    }
    assert_eq!(NoteDraft::default().section, DraftSection::Default);
}

#[test]
fn the_difference_names_changed_tag_colours_and_files_without_an_id() {
    let before = snapshot(Vec::new(), Vec::new());
    let after = BoardSnapshot {
        tags: vec![TagHue {
            tag: Tag::new("vegetable").expect("tag"),
            hue: 120.0,
        }],
        strays: vec!["loose-page.md".to_owned()],
        ..before.clone()
    };
    assert_eq!(
        diff(&before, &after),
        [
            BoardEvent::TagsChanged {
                tags: after.tags.clone()
            },
            BoardEvent::StraysChanged {
                strays: after.strays.clone()
            },
        ]
    );
}

#[test]
fn a_card_states_the_stack_and_order_of_its_note() {
    let Parsed::Note(note) = parse("---\nid: n1\nstack: Pile\norder: 1536\n---\n\n# Plant list\n")
    else {
        panic!("a note");
    };
    let stacked = NoteCard::of(&note, &wb_model::SectionTree::default());
    let sent = serde_json::to_value(&stacked).expect("JSON");
    assert_eq!(
        (&sent["stack"], &sent["order"]),
        (&json!("Pile"), &json!(1536.0))
    );
    let without_a_place =
        json!({ "id": "n2", "title": "Seed order", "body": "", "tags": [], "section": null });
    assert_eq!(
        serde_json::from_value::<NoteCard>(without_a_place).expect("card"),
        card("n2", "Seed order")
    );
}

#[test]
fn a_changed_canvas_is_one_event_carrying_the_canvas_as_it_is_now() {
    let before = snapshot(Vec::new(), vec![card("n1", "Plant list")]);
    let mut after = before.clone();
    after.canvas.cards.push(StoredCard {
        note: note_id("n1"),
        x: 40.0,
        y: 60.0,
        section: StoredIn::Loose,
    });
    assert_eq!(
        diff(&before, &after),
        vec![BoardEvent::CanvasChanged {
            canvas: after.canvas.clone()
        }]
    );
}

#[test]
fn a_saved_view_is_no_change_of_the_board() {
    let before = snapshot(Vec::new(), vec![card("n1", "Plant list")]);
    let mut after = before.clone();
    after.view = Some(SavedView {
        x: 10.0,
        y: 20.0,
        zoom: 0.5,
    });
    assert_eq!(diff(&before, &after), Vec::new());
}
