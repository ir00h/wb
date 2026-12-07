import { describe, expect, it } from "vitest";
import type { Resolver } from "./drop";
import { applyDrop, dropTargets, geometric, resolveDrop } from "./drop";
import { parentSection, sectionOfCard } from "./geometry";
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

function board(): Board {
  return normalizeBoard({
    version: BOARD_VERSION,
    name: "Test",
    sections: {
      plans: section(0, 0, 800, 600, "Plans"),
      inbox: section(20, 60, 400, 400, "Inbox", "plans"),
      done: section(1000, 0, 400, 600, "Done"),
    },
    cards: {
      a: card(40, 80, { section: "inbox", order: 1024 }),
      b: card(40, 200, { section: "inbox" }),
      loose: card(2000, 0),
    },
  });
}

describe("where a drag lands", () => {
  it("is where the things lie, and says whether that changes what they belong to", () => {
    const b = board();
    present(b.cards.a).x = 1100;
    const drops = resolveDrop(b, heights, [
      { kind: "card", id: "a" },
      { kind: "card", id: "b" },
    ]);
    expect(drops.map((drop) => [drop.node.id, drop.target, drop.changes])).toEqual([
      ["a", { kind: "section", id: "done" }, true],
      ["b", { kind: "section", id: "inbox" }, false],
    ]);
    expect(dropTargets(drops)).toEqual(["done"]);
  });

  it("writes the drop as membership, out of the old order, and leaves what did not move alone", () => {
    const b = board();
    present(b.cards.a).x = 1100;
    present(b.cards.loose).x = 500;
    present(b.cards.loose).y = 480;
    expect(
      applyDrop(
        b,
        heights,
        resolveDrop(
          b,
          heights,
          ["a", "b", "loose"].map((id) => ({ kind: "card" as const, id })),
        ),
      ),
    ).toBe(true);
    expect([sectionOfCard(b, "a"), sectionOfCard(b, "b"), sectionOfCard(b, "loose")]).toEqual([
      "done",
      "inbox",
      "plans",
    ]);
    expect(present(b.cards.a).order).toBeUndefined();
    expect([b.cards.a?.x, b.cards.a?.y]).toEqual([1100, 80]);
  });

  it("lands a section in the larger one around it, never in itself, or on the board", () => {
    const b = board();
    Object.assign(present(b.sections.inbox), { x: 1020, y: 40, w: 300, h: 300 });
    const drop = present(resolveDrop(b, heights, [{ kind: "section", id: "inbox" }])[0]);
    expect(drop.target).toEqual({ kind: "section", id: "done" });
    applyDrop(b, heights, [drop]);
    expect(parentSection(b.sections, "inbox")).toBe("done");
    Object.assign(present(b.sections.inbox), { x: 3000, y: 3000 });
    applyDrop(b, heights, resolveDrop(b, heights, [{ kind: "section", id: "inbox" }]));
    expect(parentSection(b.sections, "inbox")).toBeNull();
  });

  it("asks resolvers in turn: one before the geometric decides, and writes through moveNode", () => {
    const toDone: Resolver = {
      name: "to-done",
      resolve: (_, __, node) => (node.id === "loose" ? { kind: "section", id: "done" } : null),
    };
    const b = board();
    const drops = resolveDrop(
      b,
      heights,
      [
        { kind: "card", id: "loose" },
        { kind: "card", id: "b" },
      ],
      [toDone, geometric],
    );
    expect(drops.map((drop) => drop.by)).toEqual(["to-done", "geometric"]);
    expect(applyDrop(b, heights, drops)).toBe(true);
    expect(sectionOfCard(b, "loose")).toBe("done");
  });

  it("leaves out what is gone", () => {
    expect(resolveDrop(board(), heights, [{ kind: "card", id: "nope" }])).toEqual([]);
  });
});
