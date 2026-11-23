import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { NoteId } from "../bindings/NoteId";
import type { SectionId } from "../bindings/SectionId";
import type { Dropped } from "./interaction";
import type { Point } from "./view";

export type Arrival = {
  readonly at: Point;
  readonly section: { readonly to: SectionId | null } | null;
};

export type Arriving = ReadonlyMap<NoteId, Arrival>;

export const NOTHING_ARRIVING: Arriving = new Map();

export function withArriving(arriving: Arriving, cards: readonly Dropped[]): Arriving {
  const next = new Map(arriving);
  for (const card of cards) {
    next.set(card.note, { at: card.to, section: card.section });
  }
  return next;
}

export function arrived(arriving: Arriving, notes: readonly NoteId[]): Arriving {
  if (!notes.some((note) => arriving.has(note))) {
    return arriving;
  }
  const next = new Map(arriving);
  for (const note of notes) {
    next.delete(note);
  }
  return next;
}

export function shownArriving(snapshot: BoardSnapshot, arriving: Arriving): BoardSnapshot {
  if (arriving.size === 0) {
    return snapshot;
  }
  const notes = snapshot.notes.map((note) => {
    const section = arriving.get(note.id)?.section;
    return section === undefined || section === null ? note : { ...note, section: section.to };
  });
  const cards = snapshot.canvas.cards.filter((card) => !arriving.has(card.note));
  for (const [note, arrival] of arriving) {
    if (snapshot.notes.some((entry) => entry.id === note)) {
      cards.push({ note, x: arrival.at.x, y: arrival.at.y });
    }
  }
  return { ...snapshot, notes, canvas: { ...snapshot.canvas, cards } };
}
