import { describe, expect, it } from "vitest";
import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import { board, note, noteId, section, sectionId } from "./boards.fixture";
import { CARD_WIDTH, contains, type Layout, layout, sectionUnder } from "./layout";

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
      cards: Object.entries(cards).map(([id, [x, y]]) => ({ note: noteId(id), x, y })),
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

describe("layout of stored positions", () => {
  const heights = new Map(garden.notes.map((entry) => [entry.id, 100]));

  it("draws a board whose cards and sections are all stored where they are stored", () => {
    const placed = layout(
      stored(
        garden,
        { n1: [60, 100], n2: [460, 120], n3: [1000, 90], n5: [1000, 300], n4: [1500, 40] },
        { s1: [40, 40, 700, 500], s2: [440, 80, 280, 300], s3: [980, 40, 300, 420] },
      ),
      heights,
    );
    expect(at(placed, "n1")).toEqual([60, 100]);
    expect(at(placed, "n2")).toEqual([460, 120]);
    expect(at(placed, "n3")).toEqual([1000, 90]);
    expect(at(placed, "n5")).toEqual([1000, 300]);
    expect(at(placed, "n4")).toEqual([1500, 40]);
    expect(frameOf(placed, "s1").rect).toEqual({ x: 40, y: 40, width: 700, height: 500 });
    expect(frameOf(placed, "s3").rect).toEqual({ x: 980, y: 40, width: 300, height: 420 });
    expect(cardOf(placed, "n2").section).toBe("s2");
    expect(cardOf(placed, "n6").stored).toBeNull();
  });

  it("flows a card whose stored position lies outside the section its file names", () => {
    const placed = layout(stored(garden, { n3: [60, 100] }), heights);
    const flowing = layout(garden, heights);
    expect(cardOf(placed, "n3").rect).toEqual(cardOf(flowing, "n3").rect);
    expect(cardOf(placed, "n3").stored).toEqual({ x: 60, y: 100 });
  });

  it("keeps a card dropped in its own section where it was dropped and grows the frame", () => {
    const flowing = layout(garden, heights);
    const harvest = frameOf(flowing, "s3").rect;
    const drop = { x: harvest.x + 100, y: harvest.y + harvest.height - 60 };
    const placed = layout(stored(garden, { n3: [drop.x, drop.y] }), heights);
    expect(at(placed, "n3")).toEqual([drop.x, drop.y]);
    expect(contains(frameOf(placed, "s3").rect, cardOf(placed, "n3").rect)).toBe(true);
    expect(cardOf(placed, "n5").rect.y).toBe(cardOf(flowing, "n3").rect.y);
  });

  it("keeps a loose card outside every frame and flows one stored inside a frame", () => {
    const placed = layout(stored(garden, { n4: [40, 2000], n6: [60, 100] }), heights);
    expect(at(placed, "n4")).toEqual([40, 2000]);
    const lost = cardOf(placed, "n6");
    expect(lost.rect.x).toBe(cardOf(layout(garden, heights), "n6").rect.x);
    expect(at(placed, "n6")).not.toEqual([60, 100]);
    expect(placed.frames.some((frame) => contains(frame.rect, lost.rect))).toBe(false);
  });

  it("flows the cards of a section whose layout or notes order them", () => {
    const flowing = layout(garden, heights);
    const harvest = frameOf(flowing, "s3").rect;
    const drop: Readonly<Record<string, readonly [number, number]>> = {
      n3: [harvest.x + 30, harvest.y + 200],
    };
    const arranged: BoardSnapshot = {
      ...garden,
      sections: garden.sections.map((entry) =>
        entry.id === "s3" ? { ...entry, freeCards: false } : entry,
      ),
    };
    expect(cardOf(layout(stored(arranged, drop), heights), "n3").rect).toEqual(
      cardOf(flowing, "n3").rect,
    );
    const ordered: BoardSnapshot = {
      ...garden,
      notes: garden.notes.map((entry) => (entry.id === "n5" ? { ...entry, order: 2 } : entry)),
    };
    expect(at(layout(stored(ordered, drop), heights), "n3")).not.toEqual(drop.n3);
  });

  it("never shows a kept card inside a frame other than its own", () => {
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
      const placed = layout(stored(garden, cards), heights);
      for (const card of placed.cards) {
        const own = card.section;
        const under = sectionUnder(placed.frames, card.rect);
        if (
          card.stored !== null &&
          card.rect.x === card.stored.x &&
          card.rect.y === card.stored.y
        ) {
          expect(under, `round ${round} ${card.note}`).toBe(own);
        } else if (own !== null) {
          expect(contains(frameOf(placed, own).rect, card.rect), `round ${round}`).toBe(true);
        }
      }
    }
  });
});

describe("a frame around a card dropped at its edge", () => {
  const heights = new Map(garden.notes.map((entry) => [entry.id, 100]));

  it("grows on every side to hold the whole card", () => {
    const harvest = frameOf(layout(garden, heights), "s3").rect;
    const corner = { x: harvest.x - 60, y: harvest.y - 30 };
    const placed = layout(stored(garden, { n3: [corner.x, corner.y] }), heights);
    expect(at(placed, "n3")).toEqual([corner.x, corner.y]);
    expect(contains(frameOf(placed, "s3").rect, cardOf(placed, "n3").rect)).toBe(true);
    const anchored = layout(
      stored(garden, { n3: [corner.x, corner.y] }, { s3: [harvest.x, harvest.y, 300, 300] }),
      heights,
    );
    expect(contains(frameOf(anchored, "s3").rect, cardOf(anchored, "n3").rect)).toBe(true);
  });
});
