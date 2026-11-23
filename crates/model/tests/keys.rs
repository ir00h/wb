use wb_model::{ExtraChange, ExtraKey, Invalid, KeysEdit, Note, Parsed, Refused, parse, set_keys};

fn plant_list() -> Note {
    let Parsed::Note(note) = parse("---\nid: n1\n---\n\n# Plant list\n") else {
        panic!("a note");
    };
    *note
}

fn put(key: &str) -> Result<Note, Refused> {
    set_keys(
        &plant_list(),
        &KeysEdit {
            extra: Some(ExtraChange::Put {
                keys: vec![ExtraKey {
                    key: key.to_owned(),
                    value: "n2".to_owned(),
                }],
            }),
            ..KeysEdit::default()
        },
    )
}

#[test]
fn a_key_is_set_only_when_it_is_letters_digits_and_dash_underscore_or_dot() {
    for usable in [
        "supersedes",
        "see_also",
        "v1.2",
        "_draft",
        "due-date",
        "9lives",
    ] {
        let set = put(usable).unwrap_or_else(|refused| panic!("{usable}: {refused:?}"));
        assert_eq!(set.extra, vec![(usable.to_owned(), "n2".to_owned())]);
    }
    for unusable in [
        "see also", "über", ".hidden", "colour!", "a:b", "Stack", "TAGS", "",
    ] {
        assert_eq!(
            put(unusable),
            Err(Refused::Invalid(Invalid::UnusableKey {
                key: unusable.to_owned()
            })),
            "{unusable:?}"
        );
    }
}
