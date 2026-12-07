import { describe, expect, it } from "vitest";
import { membership } from "./geometry";
import { neighbour, noteOrder } from "./order";
import { migrateMembership } from "./placement";
import type { Board, Card, Section } from "./types";
import { normalizeBoard } from "./types";

function present<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

const heights = () => 100;
const card = (x: number, y: number, more: Partial<Card> = {}): Card => ({
  x,
  y,
  tags: [],
  title: "",
  body: "",
  source: "",
  ...more,
});
const section = (x: number, y: number, w: number, h: number, name = "S"): Section => ({
  name,
  note: "",
  hue: 200,
  x,
  y,
  w,
  h,
});
const board = (cards: Record<string, Card>, sections: Record<string, Section> = {}): Board => {
  const b = normalizeBoard({ name: "Test", cards, sections });
  migrateMembership(b, heights);
  return b;
};
const orderOf = (b: Board) => noteOrder(b, membership(b));

const nested = board(
  {
    l2: card(300, 1400),
    b3: card(1900, 80),
    x1: card(870, 760, { kind: "board" }),
    d1: card(720, 150),
    a2: card(40, 300),
    z: card(40, 500, { deleted: true }),
    i1: card(420, 120),
    b2: card(1640, 300),
    a1: card(40, 80),
    b1: card(1640, 80),
    l1: card(0, 1400),
  },
  {
    B: section(1600, 0, 600, 600, "B"),
    A3: section(850, 700, 500, 400, "A3"),
    D: section(700, 100, 500, 400, "D"),
    A: section(0, 0, 1400, 1200, "A"),
    A2: section(400, 700, 400, 300, "A2"),
    A1: section(400, 60, 900, 500, "A1"),
  },
);
const walk = ["a1", "a2", "i1", "d1", "x1", "b1", "b2", "b3", "l1", "l2"];

describe("the order of notes", () => {
  it("walks each section’s own notes, then the sections inside it, then climbs back out, with the notes in no section last", () => {
    expect(orderOf(nested)).toEqual(walk);
  });

  it("lists the notes of a section column by column, top to bottom in each", () => {
    const b = board({ right: card(400, 0), lowLeft: card(0, 400), topLeft: card(10, 0) });
    expect(orderOf(b)).toEqual(["topLeft", "lowLeft", "right"]);
  });

  it("leaves out deleted cards and keeps cards of every kind", () => {
    expect(orderOf(nested)).not.toContain("z");
    expect(orderOf(nested)).toContain("x1");
  });

  it("counts a card said to be in a section that is not there as in none", () => {
    const b = board({ a: card(0, 0), loose: card(900, 900) }, { S: section(-20, -60, 400, 400) });
    expect(noteOrder(b, { ofCard: { a: "S", loose: "gone" }, ofSection: { S: null } })).toEqual([
      "a",
      "loose",
    ]);
  });

  it("is empty for an empty board", () => {
    expect(orderOf(board({}, { S: section(0, 0, 400, 400) }))).toEqual([]);
  });
});

describe("stepping from note to note", () => {
  const order = orderOf(nested);

  it("goes into a section nested in the current one after the current one’s notes", () => {
    expect(neighbour(order, "a2", 1)).toBe("i1");
    expect(neighbour(order, "i1", 1)).toBe("d1");
  });

  it("climbs out of nested sections, past an empty one, to what follows in the section around", () => {
    expect(neighbour(order, "d1", 1)).toBe("x1");
    expect(neighbour(order, "x1", 1)).toBe("b1");
  });

  it("goes on to the notes in no section after the last section", () => {
    expect(neighbour(order, "b3", 1)).toBe("l1");
  });

  it("steps back in exactly the reverse order", () => {
    const back = [present(walk[walk.length - 1])];
    for (let at = neighbour(order, present(back[0]), -1); at; at = neighbour(order, at, -1))
      back.push(at);
    expect(back).toEqual([...walk].reverse());
  });

  it("stops at both ends", () => {
    expect(neighbour(order, "l2", 1)).toBeNull();
    expect(neighbour(order, "a1", -1)).toBeNull();
  });

  it("skips the notes that are not shown, also from a note that is not shown itself", () => {
    const shown = (id: string) => !["i1", "d1", "a2"].includes(id);
    expect(neighbour(order, "a1", 1, shown)).toBe("x1");
    expect(neighbour(order, "x1", -1, shown)).toBe("a1");
    expect(neighbour(order, "i1", 1, shown)).toBe("x1");
    expect(neighbour(order, "i1", -1, shown)).toBe("a1");
    expect(neighbour(order, "l2", -1, (id) => id === "l2")).toBeNull();
  });

  it("has nowhere to go from a note that is not in the order", () => {
    expect(neighbour(order, "z", 1)).toBeNull();
    expect(neighbour([], "a1", -1)).toBeNull();
  });
});
