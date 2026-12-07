use wb_model::{NoteId, ORDER_STEP, order_at};

fn id(text: &str) -> NoteId {
    NoteId::parse(text).expect("an id")
}

fn written(writes: &[(NoteId, f64)]) -> Vec<(&str, f64)> {
    writes
        .iter()
        .map(|(id, order)| (id.as_str(), *order))
        .collect()
}

#[test]
fn a_note_put_into_a_stack_not_yet_ordered_by_hand_numbers_every_note() {
    let (new, a, b) = (id("nnew001"), id("na00001"), id("nb00001"));
    let others = [(&a, None), (&b, None)];
    assert_eq!(
        written(&order_at(&new, &others, 0)),
        [
            ("nnew001", ORDER_STEP),
            ("na00001", 2.0 * ORDER_STEP),
            ("nb00001", 3.0 * ORDER_STEP)
        ]
    );
    assert_eq!(
        written(&order_at(&new, &[(&a, Some(1.0)), (&b, None)], 9)),
        [
            ("na00001", ORDER_STEP),
            ("nb00001", 2.0 * ORDER_STEP),
            ("nnew001", 3.0 * ORDER_STEP)
        ]
    );
}

#[test]
fn a_note_put_into_an_ordered_stack_writes_only_its_own_number() {
    let (new, a, b) = (id("nnew001"), id("na00001"), id("nb00001"));
    let others = [(&a, Some(1.0)), (&b, Some(3.0))];
    assert_eq!(
        written(&order_at(&new, &others, 0)),
        [("nnew001", 1.0 - ORDER_STEP)]
    );
    assert_eq!(written(&order_at(&new, &others, 1)), [("nnew001", 2.0)]);
    assert_eq!(
        written(&order_at(&new, &others, 9)),
        [("nnew001", 3.0 + ORDER_STEP)]
    );
    assert_eq!(written(&order_at(&new, &[], 0)), [("nnew001", ORDER_STEP)]);
}

#[test]
fn neighbours_without_room_between_them_are_numbered_afresh() {
    let (new, a, b) = (id("nnew001"), id("na00001"), id("nb00001"));
    let others = [(&a, Some(1.0)), (&b, Some(1.0 + 1e-9))];
    assert_eq!(
        written(&order_at(&new, &others, 1)),
        [
            ("na00001", ORDER_STEP),
            ("nnew001", 2.0 * ORDER_STEP),
            ("nb00001", 3.0 * ORDER_STEP)
        ]
    );
}
