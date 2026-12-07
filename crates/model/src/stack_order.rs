use alloc::vec;
use alloc::vec::Vec;

use crate::id::NoteId;

pub const ORDER_STEP: f64 = 1024.0;
const MIN_GAP: f64 = 1e-6;

fn step(place: usize) -> f64 {
    f64::from(u32::try_from(place + 1).unwrap_or(u32::MAX)) * ORDER_STEP
}

#[must_use]
pub fn order_at(
    note: &NoteId,
    others: &[(&NoteId, Option<f64>)],
    index: usize,
) -> Vec<(NoteId, f64)> {
    let at = index.min(others.len());
    let numbered = || {
        let mut ids: Vec<NoteId> = others.iter().map(|(id, _)| (*id).clone()).collect();
        ids.insert(at, note.clone());
        ids.into_iter()
            .enumerate()
            .map(|(place, id)| (id, step(place)))
            .collect()
    };
    if others.iter().any(|(_, order)| order.is_none()) {
        return numbered();
    }
    let before = at.checked_sub(1).and_then(|place| others[place].1);
    let after = others.get(at).and_then(|(_, order)| *order);
    let order = match (before, after) {
        (None, None) => ORDER_STEP,
        (None, Some(after)) => after - ORDER_STEP,
        (Some(before), None) => before + ORDER_STEP,
        (Some(before), Some(after)) if after - before < MIN_GAP => return numbered(),
        (Some(before), Some(after)) => f64::midpoint(before, after),
    };
    vec![(note.clone(), order)]
}
