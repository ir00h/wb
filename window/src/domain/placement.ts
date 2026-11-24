import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { Canvas } from "../bindings/Canvas";
import type { CardPlace } from "../bindings/CardPlace";
import type { CardPosition } from "../bindings/CardPosition";
import type { Frame } from "../bindings/Frame";
import type { NoteId } from "../bindings/NoteId";
import type { SectionId } from "../bindings/SectionId";
import type { SectionPosition } from "../bindings/SectionPosition";
import type { StoredIn } from "../bindings/StoredIn";
import { type Heights, NOTHING_HELD } from "./layout";
import { layoutEngine } from "./layoutEngine";
import type { Point } from "./view";

export type Landing = {
  readonly note: NoteId;
  readonly to: Point;
  readonly section: { readonly to: SectionId | null } | null;
};

export type Placement = {
  readonly cards: readonly CardPosition[];
  readonly sections: readonly SectionPosition[];
  readonly moves: ReadonlyMap<NoteId, SectionId | null>;
  readonly dropped: ReadonlyMap<NoteId, string>;
};

export const NOTHING_DROPPED: ReadonlyMap<NoteId, string> = new Map();

export function storedIn(section: SectionId | null): StoredIn {
  return section === null ? { type: "loose" } : { type: "section", id: section };
}

const sameIn = (a: StoredIn, b: StoredIn): boolean =>
  a.type === b.type && (a.type !== "section" || (b.type === "section" && a.id === b.id));

const samePlace = (a: CardPlace, b: CardPlace): boolean =>
  a.x === b.x && a.y === b.y && sameIn(a.section, b.section);

const sameFrame = (a: Frame, b: Frame): boolean =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

function drawnCanvas(
  snapshot: BoardSnapshot,
  heights: Heights,
  held: ReadonlySet<NoteId> = NOTHING_HELD,
): Canvas {
  const drawn = layoutEngine.arrange(snapshot, heights, held);
  return {
    cards: drawn.cards.map((card) => ({
      note: card.note,
      x: card.rect.x,
      y: card.rect.y,
      section: storedIn(card.section),
    })),
    sections: drawn.frames.map((frame) => ({
      section: frame.section.id,
      x: frame.rect.x,
      y: frame.rect.y,
      w: frame.rect.width,
      h: frame.rect.height,
    })),
  };
}

export function placementOf(
  snapshot: BoardSnapshot,
  heights: Heights,
  landings: readonly Landing[],
): Placement {
  const moves = new Map<NoteId, SectionId | null>();
  const to = new Map<NoteId, Point>();
  for (const landing of landings) {
    to.set(landing.note, landing.to);
    if (landing.section !== null) {
      moves.set(landing.note, landing.section.to);
    }
  }
  const now = drawnCanvas(snapshot, heights);
  const after = drawnCanvas(
    {
      ...snapshot,
      notes: snapshot.notes.map((note) =>
        moves.has(note.id) ? { ...note, section: moves.get(note.id) ?? null } : note,
      ),
      canvas: {
        cards: now.cards.map((card) => ({
          ...card,
          ...to.get(card.note),
          ...(moves.has(card.note) ? { section: storedIn(moves.get(card.note) ?? null) } : {}),
        })),
        sections: now.sections,
      },
    },
    heights,
    new Set(to.keys()),
  );
  const storedCards = new Map(snapshot.canvas.cards.map((card) => [card.note, card]));
  const storedFrames = new Map(snapshot.canvas.sections.map((frame) => [frame.section, frame]));
  const cards: CardPosition[] = [];
  for (const card of after.cards) {
    const stored = storedCards.get(card.note);
    const from =
      stored === undefined ? null : { x: stored.x, y: stored.y, section: stored.section };
    const to = { x: card.x, y: card.y, section: card.section };
    if (from === null || !samePlace(from, to)) {
      cards.push({ note: card.note, from, to });
    }
  }
  const sections: SectionPosition[] = [];
  for (const frame of after.sections) {
    const stored = storedFrames.get(frame.section);
    const from =
      stored === undefined ? null : { x: stored.x, y: stored.y, w: stored.w, h: stored.h };
    const box = { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
    if (from === null || !sameFrame(from, box)) {
      sections.push({ section: frame.section, from, to: box });
    }
  }
  const titles = new Map(snapshot.notes.map((note) => [note.id, note.title]));
  const dropped = new Map(
    landings.map((landing) => [landing.note, titles.get(landing.note) ?? ""]),
  );
  return { cards, sections, moves, dropped };
}

export function withoutNotes(placement: Placement, notes: ReadonlySet<NoteId>): Placement {
  if (notes.size === 0) {
    return placement;
  }
  return {
    cards: placement.cards.filter((card) => !notes.has(card.note)),
    sections: placement.sections,
    moves: new Map([...placement.moves].filter(([note]) => !notes.has(note))),
    dropped: placement.dropped,
  };
}

function shownWith(snapshot: BoardSnapshot, placing: Placement): BoardSnapshot {
  const cards = new Map(snapshot.canvas.cards.map((card) => [card.note, card]));
  for (const card of placing.cards) {
    if (card.to === null) {
      cards.delete(card.note);
    } else {
      cards.set(card.note, { note: card.note, ...card.to });
    }
  }
  const sections = new Map(snapshot.canvas.sections.map((frame) => [frame.section, frame]));
  for (const frame of placing.sections) {
    if (frame.to === null) {
      sections.delete(frame.section);
    } else {
      sections.set(frame.section, { section: frame.section, ...frame.to });
    }
  }
  return {
    ...snapshot,
    notes: snapshot.notes.map((note) =>
      placing.moves.has(note.id) ? { ...note, section: placing.moves.get(note.id) ?? null } : note,
    ),
    canvas: { cards: [...cards.values()], sections: [...sections.values()] },
  };
}

export function shownPlacing(
  snapshot: BoardSnapshot,
  placing: readonly Placement[],
): BoardSnapshot {
  return placing.reduce(shownWith, snapshot);
}

export function joined(parts: readonly Placement[]): Placement {
  const cards = new Map<NoteId, CardPosition>();
  const sections = new Map<SectionId, SectionPosition>();
  const moves = new Map<NoteId, SectionId | null>();
  const dropped = new Map<NoteId, string>();
  for (const part of parts) {
    for (const [note, title] of part.dropped) {
      dropped.set(note, title);
    }
    for (const card of part.cards) {
      const first = cards.get(card.note);
      cards.set(card.note, first === undefined ? card : { ...card, from: first.from });
    }
    for (const frame of part.sections) {
      const first = sections.get(frame.section);
      sections.set(frame.section, first === undefined ? frame : { ...frame, from: first.from });
    }
    for (const [note, to] of part.moves) {
      moves.set(note, to);
    }
  }
  return { cards: [...cards.values()], sections: [...sections.values()], moves, dropped };
}
