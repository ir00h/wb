import { describe, expect, it } from "vitest";
import type { ConfigSection } from "../config";
import { followConfig, knownOf } from "../config";
import {
  bottom,
  CARD_WIDTH,
  GAP,
  intersects,
  isWithin,
  membership,
  PAD,
  right,
  SECTION_HEADER,
} from "../geometry";
import type { Intent } from "../intent";
import { DEFAULT_INTENT } from "../intent";
import { applyOutsideChanges, placeLoadedCards } from "../notes";
import type { Board, Card, OutsideChange, Section } from "../types";
import { BOARD_VERSION, normalizeBoard } from "../types";
import type { LayoutInput } from "./index";
import {
  ARRANGE_GAP,
  layout,
  MIN_COLUMN_CAP,
  nextInRow,
  relayout,
  titleWidth,
  widthForColumns,
} from "./index";

function present<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

const card = (x: number, y: number, more: Partial<Card> = {}): Card => ({
  x,
  y,
  tags: [],
  title: "",
  body: "",
  source: "",
  ...more,
});
const section = (
  x: number,
  y: number,
  w: number,
  h: number,
  name: string,
  parent?: string,
): Section => ({ name, note: "", hue: 200, x, y, w, h, ...(parent ? { parent } : {}) });
const stored = (cards: Record<string, Card>, sections: Record<string, Section>): Board =>
  normalizeBoard({ version: BOARD_VERSION, name: "T", cards, sections });
const h100 = (_id: string) => 100;
const input = (
  layouts: Record<string, Partial<Intent>> = {},
  more: Partial<LayoutInput> = {},
): Omit<LayoutInput, "board"> => ({
  intentOf: (id) => ({ ...DEFAULT_INTENT, ...layouts[id] }),
  root: { ...DEFAULT_INTENT, ...layouts[""] },
  heights: h100,
  ...more,
});
const lay = (
  b: Board,
  layouts: Record<string, Partial<Intent>> = {},
  more: Partial<LayoutInput> = {},
) => relayout(b, input(layouts, more));

function overlaps(b: Board, heights = h100): string[] {
  const members = membership(b);
  const ids = Object.keys(b.sections);
  const out = ids.flatMap((a, i) =>
    ids
      .slice(i + 1)
      .filter(
        (c) =>
          intersects(present(b.sections[a]), present(b.sections[c])) &&
          !isWithin(members, a, c) &&
          !isWithin(members, c, a),
      )
      .map((c) => `${a}/${c}`),
  );
  const cards = Object.entries(b.cards).filter(([, c]) => !c.deleted);
  const rect = (id: string, c: Card) => ({ x: c.x, y: c.y, w: c.w ?? CARD_WIDTH, h: heights(id) });
  for (const [i, [a, ca]] of cards.entries())
    for (const [c, cc] of cards.slice(i + 1))
      if (intersects(rect(a, ca), rect(c, cc))) out.push(`${a}/${c}`);
  return out;
}

describe("the layout engine", () => {
  it("changes nothing when run on its own answer", () => {
    const b = stored(
      {
        a: card(20, 20, { section: "s" }),
        b: card(20, 140, { section: "s" }),
        c: card(30, 40, { section: "in" }),
        loose: card(900, 0),
      },
      {
        s: section(0, 0, 300, 200, "S"),
        t: section(0, 260, 400, 200, "T"),
        in: section(0, 600, 300, 300, "In", "t"),
      },
    );
    lay(b, { t: { arrange: "row" } });
    const once = JSON.stringify(b);
    expect(lay(b, { t: { arrange: "row" } })).toBe(false);
    expect(JSON.stringify(b)).toBe(once);
  });

  it("pushes what lies under a card that grew, and lets a card under a shorter one follow it up", () => {
    const b = stored(
      { a: card(20, 20, { section: "s" }), b: card(20, 134, { section: "s" }) },
      { s: section(0, 0, 300, 300, "S"), under: section(0, 340, 300, 120, "Under") },
    );
    lay(b, {}, { heights: (id) => (id === "a" ? 400 : 100), laidOut: () => 100 });
    expect(b.cards.b?.y).toBe(434);
    expect(b.sections.under?.y).toBeGreaterThanOrEqual(bottom(present(b.sections.s)));
    expect(overlaps(b, (id) => (id === "a" ? 400 : 100))).toEqual([]);
    lay(b, {}, { heights: h100, laidOut: (id) => (id === "a" ? 400 : 100) });
    expect(b.cards.b?.y).toBe(134);
  });

  it("never moves the card being written in", () => {
    const b = stored(
      { a: card(20, 20, { section: "s" }), b: card(20, 300, { section: "s" }) },
      { s: section(0, 0, 300, 500, "S") },
    );
    lay(b, { s: { cardColumns: 1 } }, { frozen: new Set(["b"]) });
    expect(b.cards.b).toMatchObject({ x: 20, y: 300 });
    expect(b.cards.a?.y).toBe(SECTION_HEADER);
  });

  it("arranges the board itself: top-level sections in a row from where they start, top aligned", () => {
    const b = stored(
      {},
      {
        a: section(100, 300, 300, 200, "A"),
        b: section(50, 900, 300, 400, "B"),
        c: section(800, 100, 300, 100, "C"),
      },
    );
    lay(b, { "": { arrange: "row", align: "start" } });
    const row = ["b", "a", "c"].map((id) => present(b.sections[id]));
    expect(row.map((s) => s.y)).toEqual([100, 100, 100]);
    expect(row[0]?.x).toBe(50);
    expect(row[1]?.x).toBe(right(present(row[0])) + ARRANGE_GAP.x);
    expect(row[2]?.x).toBe(right(present(row[1])) + ARRANGE_GAP.x);
  });

  it("sorts notes by when they were made", () => {
    const b = stored(
      {
        old: card(20, 300, { section: "s", created: 1 }),
        mid: card(20, 20, { section: "s", created: 5 }),
        young: card(20, 160, { section: "s", created: 9 }),
      },
      { s: section(0, 0, 300, 500, "S") },
    );
    lay(b, { s: { cardOrder: "date", cardColumns: 1 } });
    expect(["old", "mid", "young"].map((id) => b.cards[id]?.y)).toEqual([
      SECTION_HEADER,
      SECTION_HEADER + 114,
      SECTION_HEADER + 228,
    ]);
    lay(b, { s: { cardOrder: "date-desc", cardColumns: 1 } });
    expect(b.cards.young?.y).toBe(SECTION_HEADER);
  });

  it("shows a closed stack as one card, and an open one as a column", () => {
    const cards = {
      top: card(20, 20, { section: "s", stack: "p", order: 1 }),
      under: card(20, 400, { section: "s", stack: "p", order: 2 }),
      alone: card(20, 140, { section: "s" }),
    };
    const closed = stored(structuredClone(cards), { s: section(0, 0, 300, 600, "S") });
    lay(closed, { s: { cardColumns: 1 } }, { openStacks: () => false });
    expect(present(closed.cards.under)).toMatchObject({
      x: present(closed.cards.top).x,
      y: present(closed.cards.top).y,
    });
    const open = stored(structuredClone(cards), { s: section(0, 0, 300, 600, "S") });
    lay(open, { s: { cardColumns: 1 } }, { openStacks: () => true });
    expect(open.cards.under?.y).toBe(present(open.cards.top).y + 100 + GAP);
  });
});

describe("the box model (n5xhh4u)", () => {
  const many = (n: number) =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        `c${i}`,
        card(20, 20 + i * 114, { section: "s", title: `n${String(i).padStart(2, "0")}` }),
      ]),
    );

  it("fits a section to its content, and fixes it to a number", () => {
    const b = stored({ a: card(20, 20, { section: "s" }) }, { s: section(0, 0, 900, 900, "S") });
    lay(b, { s: { width: { size: "fit" }, height: { size: "fit" } } });
    expect([b.sections.s?.w, b.sections.s?.h]).toEqual([CARD_WIDTH + 2 * PAD, 20 + 100 + PAD]);
    lay(b, { s: { width: { size: 700 }, height: { size: 500 } } });
    expect([b.sections.s?.w, b.sections.s?.h]).toEqual([700, 500]);
  });

  it("grows to a max height, then wraps its notes into more columns", () => {
    const b = stored(many(12), { s: section(0, 0, 300, 300, "S") });
    lay(b, { s: { height: { max: 600 } } });
    expect(b.sections.s?.h).toBeLessThanOrEqual(600);
    expect(b.sections.s?.w).toBeGreaterThan(widthForColumns(2) - 1);
    expect(overlaps(b)).toEqual([]);
  });

  it("keeps within a max width and a min height", () => {
    const b = stored(many(3), { s: section(0, 0, 2000, 100, "S") });
    lay(b, { s: { cardColumns: 8, width: { max: widthForColumns(2) }, height: { min: 900 } } });
    expect(b.sections.s?.w).toBe(widthForColumns(2));
    expect(b.sections.s?.h).toBe(900);
  });

  it("fills the track an arranged parent gives it", () => {
    const b = stored(
      {},
      {
        p: section(0, 0, 1000, 1000, "P"),
        a: section(20, 60, 300, 400, "A", "p"),
        b: section(400, 60, 300, 150, "B", "p"),
      },
    );
    lay(b, { p: { arrange: "row", align: "start" }, b: { height: { size: "fill" } } });
    expect(b.sections.b?.h).toBe(present(b.sections.a).h);
  });

  it("is never narrower than its title", () => {
    const name = "A section with a long name that would be cut";
    const b = stored({}, { s: section(0, 0, 200, 200, name) });
    lay(b);
    expect(b.sections.s?.w).toBeGreaterThanOrEqual(titleWidth(name));
  });
});

describe("what an agent adds in bulk stays tidy (nw72cpn)", () => {
  function row(): Board {
    const names = ["Draft", "In review", "Approved", "In progress", "Done", "Archive"];
    const sections = Object.fromEntries(
      names.map((name, i) => [`s${i}`, section(i * 316, 200, 276, 400, name)]),
    );
    const cards = {
      above: card(0, 0),
      a: card(20, 220, { section: "s0" }),
      b: card(20, 334, { section: "s0" }),
    };
    return stored(cards, sections);
  }
  const entries = (b: Board, more: ConfigSection[]): ConfigSection[] => [
    ...Object.entries(b.sections).map(([id, s]) => ({ id, name: s.name })),
    ...more,
  ];
  const added = (id: string, title: string, section: string): OutsideChange => ({
    type: "added",
    id,
    tags: [],
    title,
    body: "",
    source: "",
    section,
  });

  function checkRow(b: Board, ids: string[]): void {
    const all = ["s0", "s1", "s2", "s3", "s4", "s5", ...ids].map((id) => present(b.sections[id]));
    expect(new Set(all.map((s) => s.y)).size, "top aligned").toBe(1);
    const gaps = all.slice(1).map((s, i) => s.x - right(present(all[i])));
    expect(new Set(gaps).size, `even gaps ${gaps}`).toBe(1);
    expect(overlaps(b)).toEqual([]);
    for (const s of all) expect(s.w).toBeGreaterThanOrEqual(titleWidth(s.name));
  }

  it("puts new top-level sections in the row, after the last, while the app is open", () => {
    const b = row();
    followConfig(
      b,
      h100,
      knownOf({ sections: entries(b, []) }),
      entries(b, [
        { id: "p1", name: "PR 1: a long title for a ticket" },
        { id: "p2", name: "PR 2" },
      ]),
    );
    lay(b);
    checkRow(b, ["p1", "p2"]);
  });

  it("does the same when the app opens a board wb changed while it was closed", () => {
    const b = row();
    followConfig(
      b,
      h100,
      knownOf({ sections: entries(b, []) }),
      entries(b, [{ id: "p1", name: "P" }]),
    );
    followConfig(
      b,
      h100,
      knownOf({ sections: entries(b, []) }),
      entries(b, [{ id: "p2", name: "PR 2" }]),
    );
    lay(b);
    checkRow(b, ["p1", "p2"]);
    expect(nextInRow(b, h100, "X").y).toBe(200);
  });

  it("widens a section that fills up instead of making a column many times taller than its neighbours", () => {
    for (const open of [true, false]) {
      const b = row();
      const notes = Array.from({ length: 25 }, (_, i) =>
        added(`n${i}`, `Ticket ${i}`, "In review"),
      );
      if (open) applyOutsideChanges(b, h100, notes);
      else {
        for (const note of notes)
          if (note.type === "added")
            b.cards[note.id] = card(0, 0, {
              title: note.title,
              unplaced: true,
              requestedSection: "In review",
            });
        placeLoadedCards(b, h100);
      }
      lay(b);
      const tallest = Math.max(
        ...["s0", "s2", "s3", "s4", "s5"].map((id) => present(b.sections[id]).h),
      );
      expect(b.sections.s1?.h).toBeLessThanOrEqual(Math.max(2 * tallest, MIN_COLUMN_CAP));
      expect(b.sections.s1?.w).toBeGreaterThan(widthForColumns(2));
      expect(overlaps(b)).toEqual([]);
      expect(
        new Set(["s0", "s1", "s2", "s3", "s4", "s5"].map((id) => b.sections[id]?.y)).size,
      ).toBe(1);
    }
  });
});

describe("a large board", () => {
  it("lays out 3 years of 12 months of 100 notes within the budget, and then holds still", () => {
    const sections: Record<string, Section> = {};
    const cards: Record<string, Card> = {};
    for (let year = 0; year < 3; year++) {
      sections[`y${year}`] = section(year * 4000, 0, 3800, 3000, `${2024 + year}`);
      for (let month = 0; month < 12; month++) {
        const id = `y${year}m${month}`;
        sections[id] = section(
          year * 4000 + 20 + (month % 3) * 1200,
          60 + Math.floor(month / 3) * 700,
          1100,
          600,
          `Month ${month + 1}`,
          `y${year}`,
        );
        for (let n = 0; n < 100; n++)
          cards[`${id}n${n}`] = card(
            sections[id].x + 20 + (n % 4) * 250,
            sections[id].y + 20 + Math.floor(n / 4) * 114,
            { section: id, title: `Week ${n}`, created: n },
          );
      }
    }
    const b = stored(cards, sections);
    const layouts = {
      "": { arrange: "row" as const },
      ...Object.fromEntries(
        [0, 1, 2].map((y) => [`y${y}`, { arrange: "grid" as const, columns: 3 }]),
      ),
    };
    const start = performance.now();
    lay(b, layouts);
    const first = performance.now() - start;
    const again = performance.now();
    const moved = lay(b, layouts);
    const second = performance.now() - again;
    expect(moved).toBe(false);
    expect(first).toBeLessThan(400);
    expect(second).toBeLessThan(150);
    expect(Object.keys(layout({ ...input(layouts), board: b }).cards)).toHaveLength(3600);
  });
});
