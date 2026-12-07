import { describe, expect, it } from "vitest";
import { CARD_WIDTH, sectionOfCard } from "./geometry";
import { applyOutsideChanges, placeLoadedCards } from "./notes";
import { migrateMembership } from "./placement";
import { placeRules, RULES_GAP, rulesCardOf, rulesText } from "./rules";
import { readKind } from "./tags";
import type { Board, Card, OutsideChange, Section } from "./types";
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
const section = (x: number, y: number, w: number, h: number, name: string): Section => ({
  name,
  note: "",
  hue: 200,
  x,
  y,
  w,
  h,
});
const board = (cards: Record<string, Card> = {}): Board => {
  const b = normalizeBoard({
    name: "Test",
    cards: { a: card(120, 90, { title: "A" }), ...cards },
    sections: {
      inbox: section(100, 50, 400, 300, "Inbox"),
      done: section(600, 50, 400, 300, "Done"),
    },
  });
  migrateMembership(b, heights);
  return b;
};

describe("the board's rules", () => {
  it("are a kind of card of their own", () => {
    expect(readKind("rules", [])).toBe("rules");
    expect(normalizeBoard({ cards: { r: { ...card(0, 0), kind: "rules" } } }).cards.r?.kind).toBe(
      "rules",
    );
  });

  it("are found, and given to the agent as one text", () => {
    const b = board({
      r: card(0, 0, { kind: "rules", title: "How we work", body: "- Plans go to Draft first." }),
    });
    expect(rulesCardOf(b)).toBe("r");
    expect(rulesText(b)).toBe("# How we work\n\n- Plans go to Draft first.");
    present(b.cards.r).deleted = true;
    expect(rulesCardOf(b)).toBeNull();
    expect(rulesText(b)).toBeNull();
  });

  it("have a place of their own, left of everything and level with the top", () => {
    const b = board({ r: card(0, 0, { kind: "rules" }) });
    placeRules(b, heights, "r");
    expect(b.cards.r).toMatchObject({ x: 100 - CARD_WIDTH - RULES_GAP, y: 50 });
    expect(sectionOfCard(b, "r")).toBeNull();
    const empty = normalizeBoard({ cards: { r: card(500, 500, { kind: "rules" }) } });
    placeRules(empty, heights, "r");
    expect([empty.cards.r?.x, empty.cards.r?.y]).toEqual([0, 0]);
  });

  it("arriving as a file that names no section go there, not to the default section", () => {
    const arrived: OutsideChange = {
      type: "added",
      id: "r",
      kind: "rules",
      tags: [],
      title: "Rules",
      body: "x",
      source: "",
    };
    const b = board();
    applyOutsideChanges(b, heights, [arrived], 1, "inbox");
    expect(sectionOfCard(b, "r")).toBeNull();
    expect(b.cards.r?.x).toBeLessThan(100);

    const opened = board({
      r: card(0, 0, { kind: "rules", unplaced: true }),
      n: card(0, 0, { unplaced: true }),
    });
    placeLoadedCards(opened, heights, "inbox");
    expect(sectionOfCard(opened, "r")).toBeNull();
    expect(sectionOfCard(opened, "n")).toBe("inbox");
  });

  it("naming a section go into it like any note", () => {
    const b = board();
    applyOutsideChanges(
      b,
      heights,
      [
        {
          type: "added",
          id: "r",
          kind: "rules",
          tags: [],
          title: "Rules",
          body: "",
          source: "",
          section: "Done",
        },
      ],
      1,
      "inbox",
    );
    expect(sectionOfCard(b, "r")).toBe("done");
  });
});
