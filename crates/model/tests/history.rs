use wb_model::{
    Author, Event, History, IDLE_MS, Note, NoteId, Parsed, SectionPath, Tag, Version, VersionId,
    parse, render_content, sha256_hex, with_content,
};

const FIRST: &str = "1a1feaa3cc7-54cba466";
const SECOND: &str = "1a1feaa8785-53b43b78";

fn id(text: &str) -> VersionId {
    VersionId::new(text.to_owned())
}

fn version(at: f64, name: &str, parents: &[&str], author: Author, sealed: bool) -> Version {
    Version {
        id: id(name),
        parents: parents.iter().map(|parent| id(parent)).collect(),
        hash: sha256_hex(name.as_bytes()),
        at,
        author,
        sealed,
        copied_from: None,
    }
}

fn read(text: &str) -> Note {
    match parse(text) {
        Parsed::Note(note) => *note,
        Parsed::Stray { .. } => panic!("no id in {text:?}"),
    }
}

#[test]
fn sha256_matches_the_standard() {
    assert_eq!(
        sha256_hex(b""),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        sha256_hex(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert_eq!(
        sha256_hex(&[b'a'; 1000]),
        "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3"
    );
    assert_eq!(
        sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
        "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
    );
}

#[test]
fn versions_are_labelled_by_their_first_line_and_found_by_label_or_id() {
    let events = [
        Event::Version(version(1.0, FIRST, &[], Author::Wb, true)),
        Event::Version(version(2.0, SECOND, &[FIRST], Author::Outside, true)),
    ];
    let history = History::read(events, None);
    assert_eq!(history.head_label().as_deref(), Some("v2"));
    assert_eq!(history.created(), Some(1.0));
    assert_eq!(
        history.find("v1").map(|found| found.id.as_str()),
        Some(FIRST)
    );
    assert_eq!(
        history.find(SECOND).map(|found| found.id.as_str()),
        Some(SECOND)
    );
    assert_eq!(history.find("v3"), None);
    assert_eq!(history.find("v0"), None);
    for written_otherwise in ["v02", "v+2", " v2 ", "v2 ", "V2", "2", "v"] {
        assert_eq!(
            history.find(written_otherwise),
            None,
            "{written_otherwise:?}"
        );
    }
    assert_eq!(history.label(&id(SECOND)), "v2");
    assert_eq!(history.versions()[1].author, Author::Outside);
}

#[test]
fn head_wins_when_the_log_has_the_version_it_names() {
    let events = [
        Event::Version(version(1.0, FIRST, &[], Author::Wb, true)),
        Event::Version(version(2.0, SECOND, &[FIRST], Author::Wb, true)),
    ];
    let history = History::read(events.clone(), Some(FIRST));
    assert_eq!(history.head_label().as_deref(), Some("v1"));
    let history = History::read(events, Some("1a1f-unknown"));
    assert_eq!(history.head_label().as_deref(), Some("v2"));
}

#[test]
fn a_head_line_moves_the_head_and_the_next_version_branches_from_it() {
    let events = [
        Event::Version(version(1.0, FIRST, &[], Author::Wb, true)),
        Event::Version(version(2.0, SECOND, &[FIRST], Author::Wb, true)),
        Event::Head {
            head: id(FIRST),
            at: 3.0,
            author: Author::Wb,
        },
    ];
    let history = History::read(events, None);
    assert_eq!(history.head_label().as_deref(), Some("v1"));
    let next = history
        .record("new", &Author::Wb, 4.0, id("1a1feaa8786-00000000"))
        .expect("a new version");
    assert_eq!(next.parents, [id(FIRST)]);
}

#[test]
fn a_write_the_head_says_already_makes_nothing() {
    let events = [Event::Version(version(1.0, FIRST, &[], Author::Wb, true))];
    let history = History::read(events, None);
    let same = sha256_hex(FIRST.as_bytes());
    assert_eq!(history.record(&same, &Author::Wb, 2.0, id(SECOND)), None);
    assert_eq!(history.record(&same, &Author::App, 2.0, id(SECOND)), None);
}

#[test]
fn the_app_amends_its_open_version_until_it_is_sealed_another_writes_or_it_rests() {
    let open = [Event::Version(version(
        1000.0,
        FIRST,
        &[],
        Author::App,
        false,
    ))];
    let history = History::read(open.clone(), None);
    let amended = history
        .record("later", &Author::App, 1100.0, id(SECOND))
        .expect("a version");
    assert_eq!(
        (amended.id.as_str(), amended.at, amended.sealed),
        (FIRST, 1100.0, false)
    );

    let rested = history
        .record("later", &Author::App, 1000.0 + IDLE_MS, id(SECOND))
        .expect("a version");
    assert_eq!(rested.id.as_str(), SECOND);

    let by_wb = history
        .record("later", &Author::Wb, 1100.0, id(SECOND))
        .expect("a version");
    assert_eq!((by_wb.id.as_str(), by_wb.sealed), (SECOND, true));

    let sealed = open.into_iter().chain([Event::Seal {
        seal: id(FIRST),
        at: 1050.0,
    }]);
    let history = History::read(sealed, None);
    assert!(history.versions()[0].sealed);
    let after_the_seal = history
        .record("later", &Author::App, 1100.0, id(SECOND))
        .expect("a version");
    assert_eq!(
        (after_the_seal.id.as_str(), after_the_seal.sealed),
        (SECOND, false)
    );
}

#[test]
fn an_amend_line_keeps_the_version_in_its_place_with_its_newest_content() {
    let events = [
        Event::Version(version(1.0, FIRST, &[], Author::App, false)),
        Event::Version(Version {
            hash: "newer".to_owned(),
            ..version(2.0, FIRST, &[], Author::App, false)
        }),
    ];
    let history = History::read(events, None);
    assert_eq!(history.versions().len(), 1);
    assert_eq!(history.versions()[0].hash, "newer");
    assert_eq!(history.created(), Some(1.0));
}

#[test]
fn content_leaves_out_the_id_the_placement_and_the_board_it_opens() {
    let note = read(
        "---\nid: n3\nsection: Beds\nstack: Spring\norder: 2\ntags: [vegetable]\nsource: seed catalogue\nboard: seeds\n---\n\n# Tomato plan\n\nSix plants.\n",
    );
    assert_eq!(
        render_content(&note),
        "---\ntags: [vegetable]\nsource: seed catalogue\n---\n\n# Tomato plan\n\nSix plants.\n"
    );
    let plain = read("---\nid: n3\nsection: Beds\n---\n\n# Seed order\n\nBeans.\n");
    assert_eq!(render_content(&plain), "# Seed order\n\nBeans.\n");
}

#[test]
fn content_put_back_keeps_the_id_the_placement_and_the_board_it_opens() {
    let note = read(
        "---\nid: n3\nsection: Beds\nboard: seeds\ntags: [chore]\n---\n\n# Now\n\nText now.\n",
    );
    let earlier = with_content(
        &note,
        "---\ntags: [plan]\nvariety: Roma\n---\n\n# Then\n\nText then.\n",
    );
    assert_eq!(earlier.id, NoteId::parse("n3").expect("id"));
    assert_eq!(earlier.placement.section, SectionPath::parse("Beds"));
    assert_eq!(earlier.board.as_deref(), Some("seeds"));
    assert_eq!(earlier.tags, Tag::list(&["plan"]));
    assert_eq!(earlier.extra, [("variety".to_owned(), "Roma".to_owned())]);
    assert_eq!(
        (earlier.title.as_str(), earlier.body.as_str()),
        ("Then", "Text then.")
    );
}
