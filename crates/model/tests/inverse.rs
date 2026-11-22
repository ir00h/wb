use std::fmt::Write;

use wb_model::{
    BodyChange, Change, ExtraChange, ExtraKey, KeysEdit, Note, NoteEdit, NoteState, Op, Parsed,
    Refused, Tag, TagsChange, edit_note, extra_keys, inverse, parse, set_keys,
};

const CASES: u64 = 4000;
const WORDS: [&str; 8] = [
    "tomato", "basil", "Beans", "peas", "kale", "Seed", "#plan", "row two",
];
const KEYS: [&str; 4] = ["supersedes", "colour", "due", "variety"];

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

    fn coin(&mut self) -> bool {
        self.next().is_multiple_of(2)
    }

    fn word(&mut self) -> &'static str {
        WORDS[self.below(WORDS.len())]
    }

    fn words(&mut self, most: usize) -> Vec<String> {
        (0..self.below(most + 1))
            .map(|_| self.word().to_owned())
            .collect()
    }

    fn text(&mut self) -> String {
        self.words(4).join(" ")
    }

    fn extra(&mut self) -> Vec<ExtraKey> {
        (0..self.below(3))
            .map(|_| ExtraKey {
                key: KEYS[self.below(KEYS.len())].to_owned(),
                value: if self.coin() {
                    String::new()
                } else {
                    self.text()
                },
            })
            .collect()
    }
}

fn note(dice: &mut Dice) -> Note {
    let mut text = String::from("---\nid: n1\n");
    let tags = dice.words(3);
    if !tags.is_empty() {
        let _ = writeln!(text, "tags: [{}]", tags.join(", "));
    }
    if dice.coin() {
        let _ = writeln!(text, "source: {}", dice.text());
    }
    for _ in 0..dice.below(3) {
        let _ = writeln!(text, "{}: {}", KEYS[dice.below(KEYS.len())], dice.text());
    }
    let _ = writeln!(text, "---\n\n# {}\n\n{}", dice.text(), dice.text());
    match parse(&text) {
        Parsed::Note(note) => *note,
        Parsed::Stray { .. } => panic!("not a note: {text}"),
    }
}

fn base<T>(dice: &mut Dice, now: T) -> Option<T> {
    dice.coin().then_some(now)
}

fn op(dice: &mut Dice, before: &Note) -> Op {
    let note = before.id.clone();
    if dice.coin() {
        let body = match dice.below(3) {
            0 => None,
            1 => Some(BodyChange::Append { text: dice.text() }),
            _ => Some(BodyChange::Set(Change {
                base: base(dice, before.body.clone()),
                to: dice.text(),
            })),
        };
        let title = dice.coin().then(|| Change {
            base: base(dice, before.title.clone()),
            to: dice.text(),
        });
        return Op::EditNote {
            note,
            edit: NoteEdit { title, body },
        };
    }
    let tags = match dice.below(3) {
        0 => None,
        1 => Some(TagsChange::Adjust {
            add: Tag::list(&dice.words(2)),
            remove: before
                .tags
                .iter()
                .filter(|_| dice.coin())
                .cloned()
                .collect(),
        }),
        _ => Some(TagsChange::Set(Change {
            base: base(dice, before.tags.clone()),
            to: Tag::list(&dice.words(3)),
        })),
    };
    let source = dice.coin().then(|| Change {
        base: base(dice, before.source.clone()),
        to: dice.text(),
    });
    let extra = match dice.below(3) {
        0 => None,
        1 => Some(ExtraChange::Put { keys: dice.extra() }),
        _ => Some(ExtraChange::Set(Change {
            base: base(dice, extra_keys(before)),
            to: dice
                .extra()
                .into_iter()
                .filter(|entry| !entry.value.is_empty())
                .collect(),
        })),
    };
    Op::SetKeys {
        note,
        keys: KeysEdit {
            tags,
            source,
            extra,
        },
    }
}

fn apply(op: &Op, note: &Note) -> Result<Note, Refused> {
    match op {
        Op::EditNote { edit, .. } => edit_note(note, edit),
        Op::SetKeys { keys, .. } => set_keys(note, keys),
        other => panic!("not a change of one note's text: {other:?}"),
    }
}

fn state(note: Note) -> NoteState {
    NoteState { note, head: None }
}

#[test]
fn every_change_followed_by_its_inverse_gives_the_note_back() {
    let mut dice = Dice(0x9e37_79b9_7f4a_7c15);
    let mut applied = 0;
    for case in 0..CASES {
        let before = note(&mut dice);
        let op = op(&mut dice, &before);
        let Ok(after) = apply(&op, &before) else {
            continue;
        };
        applied += 1;
        let undo = inverse(
            &op,
            Some(&state(before.clone())),
            Some(&state(after.clone())),
        )
        .unwrap_or_else(|| panic!("case {case}: no inverse of {op:?}"));
        let back = apply(&undo, &after).unwrap_or_else(|refused| {
            panic!("case {case}: the inverse of {op:?} was refused: {refused:?}")
        });
        assert_eq!(back, before, "case {case}: {op:?} then {undo:?}");
    }
    assert!(
        applied > CASES / 2,
        "only {applied} of {CASES} changes applied"
    );
}

#[test]
fn an_inverse_states_its_base_so_it_is_refused_once_the_note_moved_on() {
    let mut dice = Dice(7);
    let before = note(&mut dice);
    let op = Op::SetKeys {
        note: before.id.clone(),
        keys: KeysEdit {
            source: Some(Change {
                base: None,
                to: "seed catalogue".to_owned(),
            }),
            ..KeysEdit::default()
        },
    };
    let after = apply(&op, &before).expect("applied");
    let undo = inverse(&op, Some(&state(before)), Some(&state(after.clone()))).expect("inverse");
    let moved_on = Note {
        source: "garden diary".to_owned(),
        ..after
    };
    assert!(matches!(apply(&undo, &moved_on), Err(Refused::Stale(_))));
}
