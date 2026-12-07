import { describe, expect, it } from "vitest";
import type { BoardConfig } from "./config";
import { sectionOfCard } from "./geometry";
import type { Board, Card, Section } from "./types";
import { BOARD_VERSION, normalizeBoard } from "./types";
import { moveToNext, nextSectionOf } from "./workflow";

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
const section = (x: number, y: number, name: string): Section => ({
  name,
  note: "",
  hue: 200,
  x,
  y,
  w: 400,
  h: 600,
});

function board(): Board {
  return normalizeBoard({
    version: BOARD_VERSION,
    name: "Flow",
    sections: {
      todo: section(0, 0, "To do"),
      doing: section(500, 0, "Doing"),
      done: section(1000, 0, "Done"),
      ideas: section(1500, 0, "Ideas"),
    },
    cards: {
      a: card(20, 80, { section: "todo" }),
      b: card(20, 200, { section: "todo" }),
      c: card(520, 80, { section: "doing", order: 1024 }),
      i: card(1520, 80, { section: "ideas" }),
      loose: card(3000, 0),
    },
  });
}
const config: BoardConfig = {
  sections: [
    { id: "todo", name: "To do", next: "doing" },
    { id: "doing", name: "Doing", next: "done" },
    { id: "done", name: "Done" },
    { id: "ideas", name: "Ideas", next: "gone" },
  ],
};

describe("the next section", () => {
  it("is the one the config names, when it is on the board and not the section itself", () => {
    const b = board();
    expect(nextSectionOf(config, b, "todo")).toBe("doing");
    expect(nextSectionOf(config, b, "done")).toBeNull();
    expect(nextSectionOf(config, b, "ideas")).toBeNull();
    expect(nextSectionOf(config, b, null)).toBeNull();
    expect(
      nextSectionOf({ sections: [{ id: "todo", name: "x", next: "todo" }] }, b, "todo"),
    ).toBeNull();
  });

  it("moves several notes one step each, to the bottom of their next section, and leaves the rest", () => {
    const b = board();
    const result = moveToNext(b, heights, config, ["a", "c", "i", "loose", "missing"]);
    expect(result).toEqual({ moved: ["a", "c"], stayed: ["i", "loose"] });
    expect([
      sectionOfCard(b, "a"),
      sectionOfCard(b, "c"),
      sectionOfCard(b, "b"),
      sectionOfCard(b, "i"),
    ]).toEqual(["doing", "done", "todo", "ideas"]);
    expect(present(b.cards.c).order).toBeUndefined();
    const doing = present(b.sections.doing);
    expect(b.cards.a?.x).toBeGreaterThanOrEqual(doing.x);
    expect(present(b.cards.a).x + 1).toBeLessThan(doing.x + doing.w);
  });

  it("moves nothing without a config", () => {
    const b = board();
    expect(moveToNext(b, heights, null, ["a"])).toEqual({ moved: [], stayed: ["a"] });
    expect(sectionOfCard(b, "a")).toBe("todo");
  });
});
