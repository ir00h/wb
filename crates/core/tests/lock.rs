mod common;

use std::time::Duration;

use common::Scratch;
use wb_core::lock::{BoardLocks, LockError, LockKey};
use wb_model::NoteId;

const AT_ONCE: Duration = Duration::from_millis(50);

fn note(id: &str) -> LockKey {
    LockKey::Note(NoteId::parse(id).expect("note id"))
}

#[test]
fn a_second_taker_is_busy_until_the_first_lets_go() {
    let scratch = Scratch::new("lock-busy");
    let locks = BoardLocks::of_board(scratch.path());
    let held = locks.acquire(&[note("n1")], AT_ONCE).expect("first");
    assert!(held.covers(&note("n1")) && !held.covers(&LockKey::Config));

    let second = BoardLocks::of_board(scratch.path()).acquire(&[note("n1")], AT_ONCE);
    assert!(
        matches!(&second, Err(LockError::Busy { key, waited }) if *key == note("n1") && *waited >= AT_ONCE),
        "{second:?}"
    );
    locks.acquire(&[note("n2")], AT_ONCE).expect("another note");

    drop(held);
    locks.acquire(&[note("n1")], AT_ONCE).expect("free again");
}

#[test]
fn several_keys_are_taken_in_one_call_whatever_their_order() {
    let scratch = Scratch::new("lock-many");
    let locks = BoardLocks::of_board(scratch.path());
    let keys = [note("n2"), LockKey::Config, note("n1"), note("n2")];
    let held = locks.acquire(&keys, AT_ONCE).expect("all keys");
    assert!(keys.iter().all(|key| held.covers(key)));
    for key in [note("n1"), note("n2"), LockKey::Config] {
        assert!(matches!(
            locks.acquire(std::slice::from_ref(&key), AT_ONCE),
            Err(LockError::Busy { .. })
        ));
    }
}

#[test]
fn readers_of_the_config_share_it_and_keep_a_writer_of_it_out() {
    let scratch = Scratch::new("lock-shared");
    let locks = BoardLocks::of_board(scratch.path());
    let id = |text: &str| NoteId::parse(text).expect("note id");
    let first = locks
        .acquire_with_the_config_shared(&[id("n1")], AT_ONCE)
        .expect("first reader");
    assert!(first.covers(&note("n1")) && !first.covers(&LockKey::Config));
    let second = locks
        .acquire_with_the_config_shared(&[id("n2")], AT_ONCE)
        .expect("a second reader at the same time");
    assert!(matches!(
        locks.acquire(&[LockKey::Config], AT_ONCE),
        Err(LockError::Busy {
            key: LockKey::Config,
            ..
        })
    ));
    drop((first, second));
    let writer = locks.acquire(&[LockKey::Config], AT_ONCE).expect("writer");
    assert!(matches!(
        locks.acquire_with_the_config_shared(&[id("n3")], AT_ONCE),
        Err(LockError::Busy {
            key: LockKey::Config,
            ..
        })
    ));
    drop(writer);
    locks
        .acquire_with_the_config_shared(&[id("n3")], AT_ONCE)
        .expect("a reader once the writer is gone");
}
