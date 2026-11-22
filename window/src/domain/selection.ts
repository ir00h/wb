import type { NoteId } from "../bindings/NoteId";

const IDS: unique symbol = Symbol("selected notes");

export type Selection = { readonly [IDS]: ReadonlySet<NoteId> };

const holding = (ids: ReadonlySet<NoteId>): Selection => ({ [IDS]: ids });

export const NOTHING_SELECTED: Selection = holding(new Set());

export function selectionOf(ids: Iterable<NoteId>): Selection {
  return holding(new Set(ids));
}

export function isSelected(selection: Selection, note: NoteId): boolean {
  return selection[IDS].has(note);
}

export function toggled(selection: Selection, note: NoteId): Selection {
  const ids = new Set(selection[IDS]);
  if (!ids.delete(note)) {
    ids.add(note);
  }
  return holding(ids);
}

export function without(selection: Selection, note: NoteId): Selection {
  if (!selection[IDS].has(note)) {
    return selection;
  }
  const ids = new Set(selection[IDS]);
  ids.delete(note);
  return holding(ids);
}

export function selectedIn(selection: Selection, notes: readonly NoteId[]): readonly NoteId[] {
  return notes.filter((note) => selection[IDS].has(note));
}
