import { describe, expect, it } from "vitest";
import { parentSection, sectionOfCard } from "./geometry";
import { removeSectionBox } from "./layout";
import {
  containerCards,
  dropCards,
  dropSection,
  migrateMembership,
  moveNode,
  ORDER_STEP,
  orderAt,
  placeNewSection,
  wrapCards,
} from "./placement";
import { cardSectionPath } from "./sections";
import type { Board, Card, Section } from "./types";
import { BOARD_VERSION, normalizeBoard } from "./types";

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
const section = (
  x: number,
  y: number,
  w: number,
  h: number,
  name: string,
  parent?: string,
): Section => ({ name, note: "", hue: 200, x, y, w, h, ...(parent ? { parent } : {}) });

function stored(): Board {
  return normalizeBoard({
    version: BOARD_VERSION,
    name: "Test",
    sections: {
      plans: section(0, 0, 800, 600, "Plans"),
      inbox: section(20, 60, 400, 400, "Inbox", "plans"),
      done: section(1000, 0, 400, 600, "Done"),
    },
    cards: {
      a: card(40, 80, { section: "inbox" }),
      b: card(40, 200, { section: "inbox" }),
      c: card(40, 320, { section: "inbox" }),
      d: card(1020, 80, { section: "done" }),
      loose: card(2000, 0),
    },
  });
}

describe("migrating a board from before membership was stored", () => {
  it("works membership out once from where the boxes lie, and never again", () => {
    const b = normalizeBoard({
      name: "Old",
      sections: {
        outer: section(0, 0, 800, 600, "Outer"),
        inner: section(40, 80, 400, 300, "Inner"),
      },
      cards: {
        inside: card(60, 120),
        outside: card(900, 900),
        gone: card(60, 120, { deleted: true }),
      },
    });
    expect(migrateMembership(b, heights)).toBe(true);
    expect(b.version).toBe(BOARD_VERSION);
    expect([
      sectionOfCard(b, "inside"),
      sectionOfCard(b, "outside"),
      parentSection(b.sections, "inner"),
    ]).toEqual(["inner", null, "outer"]);
    present(b.cards.outside).x = 60;
    present(b.cards.outside).y = 120;
    expect(migrateMembership(b, heights)).toBe(false);
    expect(sectionOfCard(b, "outside")).toBeNull();
  });
});

describe("stored membership", () => {
  it("names the path of the stored section, whatever the boxes overlap", () => {
    const b = stored();
    present(b.sections.inbox).x = 1100;
    expect(cardSectionPath(b, "a")).toBe("Plans / Inbox");
    expect(cardSectionPath(b, "loose")).toBe("");
  });

  it("treats a section that is gone, or a loop of parents, as the top level", () => {
    const b = stored();
    present(b.cards.a).section = "nowhere";
    present(b.sections.plans).parent = "inbox";
    expect(sectionOfCard(b, "a")).toBeNull();
    expect(parentSection(b.sections, "inbox")).toBeNull();
  });

  it("leaves what a removed box held in the section around it", () => {
    const b = stored();
    b.sections.inner = section(30, 70, 200, 200, "Inner", "inbox");
    removeSectionBox(b, "inbox");
    expect(b.sections.inbox).toBeUndefined();
    expect(sectionOfCard(b, "a")).toBe("plans");
    expect(parentSection(b.sections, "inner")).toBe("plans");
    removeSectionBox(b, "plans");
    expect(sectionOfCard(b, "a")).toBeNull();
    expect(present(b.cards.a).section).toBeUndefined();
  });
});

describe("dropping", () => {
  it("puts dropped cards into the section they lie in, out of their stack and order", () => {
    const b = stored();
    Object.assign(present(b.cards.a), { x: 1020, y: 300, stack: "pile", order: 5 });
    present(b.cards.b).x = 3000;
    expect(dropCards(b, heights, ["a", "b", "c", "missing"])).toEqual(["a", "b"]);
    expect([sectionOfCard(b, "a"), sectionOfCard(b, "b"), sectionOfCard(b, "c")]).toEqual([
      "done",
      null,
      "inbox",
    ]);
    expect([present(b.cards.a).stack, present(b.cards.a).order]).toEqual([undefined, undefined]);
  });

  it("puts a dropped section into the larger one around it, never into what it holds", () => {
    const b = stored();
    Object.assign(present(b.sections.done), { x: 100, y: 100, w: 200, h: 200 });
    expect(dropSection(b, "done")).toBe(true);
    expect(parentSection(b.sections, "done")).toBe("inbox");
    Object.assign(present(b.sections.inbox), { x: -500, y: -500, w: 3000, h: 3000 });
    expect(dropSection(b, "plans")).toBe(false);
    expect(parentSection(b.sections, "plans")).toBeNull();
  });

  it("puts what a new section is drawn over into it, and only what lies at its level", () => {
    const b = stored();
    b.sections.inner = section(30, 300, 150, 100, "Inner", "inbox");
    b.sections.drawn = section(20, 180, 380, 260, "Drawn");
    placeNewSection(b, heights, "drawn");
    expect(parentSection(b.sections, "drawn")).toBe("inbox");
    expect([
      sectionOfCard(b, "a"),
      sectionOfCard(b, "b"),
      sectionOfCard(b, "c"),
      sectionOfCard(b, "d"),
    ]).toEqual(["inbox", "drawn", "drawn", "done"]);
    expect(parentSection(b.sections, "inner")).toBe("drawn");
    Object.assign(present(b.sections.drawn), { x: 1950, y: -50 });
    expect(sectionOfCard(b, "loose")).toBeNull();
  });

  it("wraps cards into a section drawn around them", () => {
    const b = stored();
    b.sections.wrap = section(30, 70, 300, 300, "Wrap");
    wrapCards(b, "wrap", ["a", "b"]);
    expect(dropSection(b, "wrap")).toBe(true);
    expect([
      sectionOfCard(b, "a"),
      sectionOfCard(b, "b"),
      sectionOfCard(b, "c"),
      parentSection(b.sections, "wrap"),
    ]).toEqual(["wrap", "wrap", "inbox", "inbox"]);
  });
});

describe("moveNode, the one placement operation", () => {
  it("moves a card to the bottom of another section, or onto the whiteboard", () => {
    const b = stored();
    present(b.cards.a).order = 3;
    expect(moveNode(b, heights, { kind: "card", id: "a" }, "done")).toBe(true);
    expect(sectionOfCard(b, "a")).toBe("done");
    expect(present(b.cards.a).order).toBeUndefined();
    expect(b.cards.a?.y).toBeGreaterThan(present(b.cards.d).y);
    expect(moveNode(b, heights, { kind: "card", id: "a" }, "done")).toBe(false);
    expect(moveNode(b, heights, { kind: "card", id: "a" }, null)).toBe(true);
    expect(sectionOfCard(b, "a")).toBeNull();
  });

  it("moves a section with what it holds, never into itself", () => {
    const b = stored();
    expect(moveNode(b, heights, { kind: "section", id: "plans" }, "inbox")).toBe(false);
    expect(moveNode(b, heights, { kind: "section", id: "inbox" }, "done")).toBe(true);
    expect(parentSection(b.sections, "inbox")).toBe("done");
    expect(sectionOfCard(b, "a")).toBe("inbox");
    expect(cardSectionPath(b, "a")).toBe("Done / Inbox");
  });

  it("numbers a container the first time it is ordered by hand, then writes one number per move", () => {
    const b = stored();
    expect(containerCards(b, "inbox")).toEqual(["a", "b", "c"]);
    moveNode(b, heights, { kind: "card", id: "c" }, "inbox", 0);
    expect(containerCards(b, "inbox")).toEqual(["c", "a", "b"]);
    expect(["c", "a", "b"].map((id) => b.cards[id]?.order)).toEqual([
      ORDER_STEP,
      2 * ORDER_STEP,
      3 * ORDER_STEP,
    ]);
    expect(present(b.cards.d).order).toBeUndefined();
    const before = structuredClone(b.cards);
    moveNode(b, heights, { kind: "card", id: "b" }, "inbox", 1);
    expect(containerCards(b, "inbox")).toEqual(["c", "b", "a"]);
    expect(b.cards.b?.order).toBe(1.5 * ORDER_STEP);
    expect(Object.keys(b.cards).filter((id) => b.cards[id]?.order !== before[id]?.order)).toEqual([
      "b",
    ]);
  });

  it("puts a card first or last with a number beyond its neighbours, and renumbers only when no number fits", () => {
    const b = stored();
    Object.assign(present(b.cards.a), { order: 1 });
    Object.assign(present(b.cards.b), { order: 1 + 1e-9 });
    Object.assign(present(b.cards.c), { order: 50 });
    orderAt(b, "c", 0);
    expect(b.cards.c?.order).toBe(1 - ORDER_STEP);
    orderAt(b, "c", 9);
    expect(b.cards.c?.order).toBe(1 + 1e-9 + ORDER_STEP);
    orderAt(b, "c", 1);
    expect(["a", "c", "b"].map((id) => b.cards[id]?.order)).toEqual([
      ORDER_STEP,
      2 * ORDER_STEP,
      3 * ORDER_STEP,
    ]);
  });

  it("puts the newest note on top of a stack until it is ordered by hand", () => {
    const b = stored();
    Object.assign(present(b.cards.a), { stack: "pile", created: 1 });
    Object.assign(present(b.cards.b), { stack: "pile", created: 3 });
    Object.assign(present(b.cards.c), { stack: "pile", created: 2 });
    expect(containerCards(b, "inbox", "pile")).toEqual(["b", "c", "a"]);
    orderAt(b, "a", 0);
    expect(containerCards(b, "inbox", "pile")).toEqual(["a", "b", "c"]);
  });

  it("orders the cards of a stack apart from the rest of the section", () => {
    const b = stored();
    Object.assign(present(b.cards.b), { stack: "pile" });
    Object.assign(present(b.cards.c), { stack: "pile" });
    orderAt(b, "c", 0);
    expect(containerCards(b, "inbox", "pile")).toEqual(["c", "b"]);
    expect(containerCards(b, "inbox")).toEqual(["a"]);
    expect(present(b.cards.a).order).toBeUndefined();
  });
});
