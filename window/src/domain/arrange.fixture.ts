import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { NoteId } from "../bindings/NoteId";
import type { SectionNode } from "../bindings/SectionNode";
import type { StoredIn } from "../bindings/StoredIn";
import { board, note, noteId, section, sectionId } from "./boards.fixture";
import { type Arranged, arrange, type Heights, type Rect } from "./layout";

export type Tree = { readonly [id: string]: Tree };

export type Plan = {
  readonly sections: Tree;
  readonly notes: Readonly<Record<string, string | null>>;
  readonly cards?: Readonly<Record<string, readonly [number, number, string | null]>>;
  readonly boxes?: Readonly<Record<string, readonly [number, number, number, number]>>;
  readonly heights: Readonly<Record<string, number>>;
};

function nodes(tree: Tree): SectionNode[] {
  return Object.entries(tree).map(([id, children]) => section(id, id, nodes(children)));
}

export const inSection = (id: string | null): StoredIn =>
  id === null ? { type: "loose" } : { type: "section", id: sectionId(id) };

export function planned(plan: Plan): BoardSnapshot {
  return {
    ...board(
      nodes(plan.sections),
      Object.entries(plan.notes).map(([id, at]) => note(id, id, at)),
    ),
    canvas: {
      cards: Object.entries(plan.cards ?? {}).map(([id, [x, y, at]]) => ({
        note: noteId(id),
        x,
        y,
        section: inSection(at),
      })),
      sections: Object.entries(plan.boxes ?? {}).map(([id, [x, y, w, h]]) => ({
        section: sectionId(id),
        x,
        y,
        w,
        h,
      })),
    },
  };
}

export const heightsOf = (plan: Plan): Heights =>
  new Map(Object.entries(plan.heights).map(([id, height]) => [noteId(id), height]));

export type Picture = {
  readonly cards: Readonly<Record<string, readonly [number, number]>>;
  readonly boxes: Readonly<Record<string, readonly [number, number, number, number]>>;
};

export function pictureOf(arranged: Arranged): Picture {
  return {
    cards: Object.fromEntries(
      arranged.cards.map((card) => [card.note, [card.rect.x, card.rect.y]]),
    ),
    boxes: Object.fromEntries(
      arranged.frames.map((frame) => [
        frame.section.id,
        [frame.rect.x, frame.rect.y, frame.rect.width, frame.rect.height],
      ]),
    ),
  };
}

export function storedAsDrawn(snapshot: BoardSnapshot, arranged: Arranged): BoardSnapshot {
  return {
    ...snapshot,
    canvas: {
      cards: arranged.cards.map((card) => ({
        note: card.note,
        x: card.rect.x,
        y: card.rect.y,
        section: inSection(card.section),
      })),
      sections: arranged.frames.map((frame) => ({
        section: frame.section.id,
        x: frame.rect.x,
        y: frame.rect.y,
        w: frame.rect.width,
        h: frame.rect.height,
      })),
    },
  };
}

export function storedWithGiven(snapshot: BoardSnapshot, arranged: Arranged): BoardSnapshot {
  const cards = new Map(snapshot.canvas.cards.map((card) => [card.note, card]));
  for (const card of arranged.given.cards) {
    if (card.to !== null) {
      cards.set(card.note, { note: card.note, ...card.to });
    }
  }
  const sections = new Map(snapshot.canvas.sections.map((frame) => [frame.section, frame]));
  for (const frame of arranged.given.sections) {
    if (frame.to !== null) {
      sections.set(frame.section, { section: frame.section, ...frame.to });
    }
  }
  return { ...snapshot, canvas: { cards: [...cards.values()], sections: [...sections.values()] } };
}

export const arranged = (plan: Plan, pinned: readonly string[] = []): Arranged =>
  arrange(planned(plan), heightsOf(plan), new Set<NoteId>(pinned.map(noteId)));

export const rectOf = (arranged: Arranged, id: string): Rect => {
  const card = arranged.cards.find((entry) => entry.note === id);
  if (card === undefined) {
    throw new Error(`no card ${id}`);
  }
  return card.rect;
};
