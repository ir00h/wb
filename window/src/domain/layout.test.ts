import { describe, expect, it } from "vitest";
import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import { board, note, noteId, section, sectionId } from "./boards.fixture";
import { CARD_WIDTH, contains, type Layout, layout, overlaps, sectionUnder } from "./layout";

const garden = board(
  [section("s1", "Beds", [section("s2", "Raised beds")]), section("s3", "Harvest")],
  [
    note("n1", "Plant list", "s1"),
    note("n2", "Tomato plan", "s2"),
    note("n3", "Pick peas", "s3"),
    note("n4", "Seed swap", null),
    note("n5", "Basil row", "s3"),
    note("n6", "Lost note", "s9"),
  ],
);

function frameOf(placed: Layout, id: string) {
  const frame = placed.frames.find((entry) => entry.section.id === id);
  if (frame === undefined) {
    throw new Error(`no frame for ${id}`);
  }
  return frame;
}

function cardOf(placed: Layout, id: string) {
  const card = placed.cards.find((entry) => entry.note === noteId(id));
  if (card === undefined) {
    throw new Error(`no card for ${id}`);
  }
  return card;
}

describe("layout", () => {
  const placed = layout(garden, new Map([[noteId("n1"), 300]]));

  it("places frames in config order, a nested frame inside its parent", () => {
    expect(placed.frames.map((frame) => frame.section.name)).toEqual([
      "Beds",
      "Raised beds",
      "Harvest",
    ]);
    expect(contains(frameOf(placed, "s1").rect, frameOf(placed, "s2").rect)).toBe(true);
    expect(frameOf(placed, "s2").depth).toBe(1);
    expect(frameOf(placed, "s3").rect.x).toBeGreaterThan(
      frameOf(placed, "s1").rect.x + frameOf(placed, "s1").rect.width,
    );
  });

  it("puts each card inside its own frame and no frame it does not belong to", () => {
    const own: Record<string, readonly string[]> = {
      n1: ["s1"],
      n2: ["s1", "s2"],
      n3: ["s3"],
      n5: ["s3"],
    };
    for (const [id, frames] of Object.entries(own)) {
      const inside = placed.frames
        .filter((frame) => contains(frame.rect, cardOf(placed, id).rect))
        .map((frame) => frame.section.id);
      expect(inside, id).toEqual(frames);
    }
  });

  it("keeps a note without a known section outside every frame", () => {
    for (const id of ["n4", "n6"]) {
      const card = cardOf(placed, id);
      expect(card.section).toBeNull();
      expect(placed.frames.some((frame) => contains(frame.rect, card.rect))).toBe(false);
    }
  });

  it("flows cards in columns of the card width without overlap", () => {
    expect(placed.cards.every((card) => card.rect.width === CARD_WIDTH)).toBe(true);
    expect(cardOf(placed, "n1").rect.height).toBe(300);
    const [first, second] = [cardOf(placed, "n3").rect, cardOf(placed, "n5").rect];
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  });

  it("is settled only once every card it places has a measured height", () => {
    const every = new Map(garden.notes.map((entry) => [entry.id, 140]));
    const allButLost = new Map(every);
    allButLost.delete(noteId("n6"));
    expect(layout(garden, new Map()).settled).toBe(false);
    expect(placed.settled).toBe(false);
    expect(layout(garden, allButLost).settled).toBe(false);
    expect(layout(garden, every).settled).toBe(true);
  });
});

function stored(
  snapshot: BoardSnapshot,
  cards: Readonly<Record<string, readonly [number, number]>>,
  sections: Readonly<Record<string, readonly [number, number, number, number]>> = {},
): BoardSnapshot {
  return {
    ...snapshot,
    canvas: {
      cards: Object.entries(cards).map(([id, [x, y]]) => ({
        note: noteId(id),
        x,
        y,
        section: { type: "unrecorded" },
      })),
      sections: Object.entries(sections).map(([id, [x, y, w, h]]) => ({
        section: sectionId(id),
        x,
        y,
        w,
        h,
      })),
    },
  };
}

const at = (placed: Layout, id: string) => {
  const { x, y } = cardOf(placed, id).rect;
  return [x, y];
};

const FULL_CARDS: Readonly<Record<string, readonly [number, number]>> = {
  n1: [60, 100],
  n2: [460, 120],
  n3: [1000, 90],
  n5: [1000, 300],
  n4: [1500, 40],
  n6: [1500, 400],
};

const FULL_FRAMES: Readonly<Record<string, readonly [number, number, number, number]>> = {
  s1: [40, 40, 700, 500],
  s2: [440, 80, 280, 300],
  s3: [980, 40, 300, 420],
};

function without<T>(record: Readonly<Record<string, T>>, ...ids: string[]): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)));
}

function overlapping(placed: Layout): string[] {
  const found: string[] = [];
  placed.cards.forEach((card, index) => {
    for (const other of placed.cards.slice(index + 1)) {
      if (overlaps(card.rect, other.rect)) {
        found.push(`${card.note} x ${other.note}`);
      }
    }
  });
  return found;
}

describe("a board with something stored", () => {
  const heights = new Map(garden.notes.map((entry) => [entry.id, 100]));

  it("draws every card and section exactly where they are stored", () => {
    const placed = layout(stored(garden, FULL_CARDS, FULL_FRAMES), heights);
    for (const [id, [x, y]] of Object.entries(FULL_CARDS)) {
      expect(at(placed, id), id).toEqual([x, y]);
    }
    for (const [id, [x, y, width, height]] of Object.entries(FULL_FRAMES)) {
      expect(frameOf(placed, id).rect, id).toEqual({ x, y, width, height });
    }
    expect(cardOf(placed, "n2").section).toBe("s2");
  });

  it("gives a card without a stored place a free place under the column of its section", () => {
    const placed = layout(stored(garden, without(FULL_CARDS, "n5"), FULL_FRAMES), heights);
    expect(at(placed, "n5")).toEqual([1000, 90 + 100 + 12]);
    expect(overlapping(placed)).toEqual([]);
    expect(contains(frameOf(placed, "s3").rect, cardOf(placed, "n5").rect)).toBe(true);
    expect(frameOf(placed, "s1").rect).toEqual({ x: 40, y: 40, width: 700, height: 500 });
  });

  it("moves a card whose stored place lies in another section's box into its own", () => {
    const placed = layout(stored(garden, { ...FULL_CARDS, n5: [470, 250] }, FULL_FRAMES), heights);
    expect(sectionUnder(placed.frames, cardOf(placed, "n5").rect)).toBe("s3");
    expect(overlapping(placed)).toEqual([]);
    expect(cardOf(placed, "n5").stored).toEqual({ x: 470, y: 250 });
  });

  it("starts a new column when the column would grow taller than the cap", () => {
    const tall = new Map(heights).set(noteId("n3"), 700);
    const placed = layout(stored(garden, without(FULL_CARDS, "n5"), FULL_FRAMES), tall);
    expect(at(placed, "n5")).toEqual([1000 + CARD_WIDTH + 20, 60]);
    expect(overlapping(placed)).toEqual([]);
  });

  it("puts the first card of an empty section at its inner corner, below its nested boxes", () => {
    const placed = layout(stored(garden, without(FULL_CARDS, "n1"), FULL_FRAMES), heights);
    expect(at(placed, "n1")).toEqual([60, 380 + 12]);
    expect(sectionUnder(placed.frames, cardOf(placed, "n1").rect)).toBe("s1");
  });

  it("puts a loose card without a place right of everything, outside every frame", () => {
    const placed = layout(stored(garden, without(FULL_CARDS, "n6"), FULL_FRAMES), heights);
    const lost = cardOf(placed, "n6");
    expect(lost.section).toBeNull();
    expect(at(placed, "n6")).toEqual([1500 + CARD_WIDTH + 140, 40]);
    expect(placed.frames.some((frame) => overlaps(frame.rect, lost.rect))).toBe(false);
  });

  it("gives a section without a stored box a place right of the board or inside its parent", () => {
    const placed = layout(stored(garden, FULL_CARDS, without(FULL_FRAMES, "s3", "s2")), heights);
    const beds = frameOf(placed, "s1").rect;
    expect(frameOf(placed, "s3").rect.x).toBeGreaterThan(1500 + CARD_WIDTH);
    expect(contains(beds, frameOf(placed, "s2").rect)).toBe(true);
    expect(overlapping(placed)).toEqual([]);
  });

  it("grows a stored box on every side to hold a card dropped at its edge, and nothing else", () => {
    const placed = layout(stored(garden, { ...FULL_CARDS, n3: [960, 20] }, FULL_FRAMES), heights);
    expect(at(placed, "n3")).toEqual([960, 20]);
    expect(contains(frameOf(placed, "s3").rect, cardOf(placed, "n3").rect)).toBe(true);
    expect(frameOf(placed, "s1").rect).toEqual({ x: 40, y: 40, width: 700, height: 500 });
  });

  it("gives free places that do not depend on the order the notes arrived in", () => {
    const board = stored(garden, without(FULL_CARDS, "n5", "n3", "n6"), FULL_FRAMES);
    const placed = layout(board, heights);
    const reversed = layout({ ...board, notes: [...board.notes].reverse() }, heights);
    for (const id of ["n3", "n5", "n6"]) {
      expect(cardOf(reversed, id).rect, id).toEqual(cardOf(placed, id).rect);
    }
  });

  it("never draws a card in another section's box and never puts a free card over another", () => {
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let round = 0; round < 300; round += 1) {
      const cards = Object.fromEntries(
        garden.notes
          .filter(() => next() < 0.7)
          .map((entry) => [entry.id, [next() * 1600, next() * 700] as const]),
      );
      const frames = next() < 0.5 ? FULL_FRAMES : without(FULL_FRAMES, "s2");
      const placed = layout(stored(garden, cards, frames), heights);
      for (const card of placed.cards) {
        const kept =
          card.stored !== null && card.rect.x === card.stored.x && card.rect.y === card.stored.y;
        if (kept) {
          continue;
        }
        expect(sectionUnder(placed.frames, card.rect), `round ${round} ${card.note}`).toBe(
          card.section,
        );
        const others = placed.cards.filter((other) => other !== card);
        expect(
          others.some((other) => overlaps(other.rect, card.rect)),
          `round ${round} ${card.note}`,
        ).toBe(false);
      }
    }
  });
});
