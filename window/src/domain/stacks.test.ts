import { describe, expect, it } from "vitest";
import { applyDrop, resolveDrop } from "./drop";
import {
  CARD_WIDTH,
  GAP,
  intersects,
  membership,
  PAD,
  SECTION_HEADER,
  sectionOfCard,
} from "./geometry";
import { DEFAULT_INTENT } from "./intent";
import { relayout } from "./layout";
import { applyOutsideChanges, placeLoadedCards } from "./notes";
import { noteOrder } from "./order";
import { joinStack, makeStack, renameStack, stackKey, stacksOf, unstack } from "./stacks";
import type { Board, Card, OutsideChange, Section } from "./types";
import { BOARD_VERSION, normalizeBoard } from "./types";

function present<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

const heights = (_id: string) => 100;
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
const stored = (
  cards: Record<string, Card>,
  sections: Record<string, Section> = { s: section(0, 0, 600, 600, "Inbox") },
): Board => normalizeBoard({ version: BOARD_VERSION, name: "T", cards, sections });
const lay = (b: Board) =>
  relayout(b, {
    intentOf: () => DEFAULT_INTENT,
    root: DEFAULT_INTENT,
    heights,
    openStacks: (s, name) => !!b.ui.openStacks?.[stackKey(s, name)],
  });
const overlapping = (b: Board, ids: string[]) =>
  ids.flatMap((a, i) =>
    ids
      .slice(i + 1)
      .filter((c) =>
        intersects(
          { ...present(b.cards[a]), w: CARD_WIDTH, h: 100 },
          { ...present(b.cards[c]), w: CARD_WIDTH, h: 100 },
        ),
      ),
  );
const added = (id: string, more: Partial<OutsideChange> = {}): OutsideChange =>
  ({
    type: "added",
    id,
    tags: [],
    title: id,
    body: "",
    source: "",
    section: "Inbox",
    ...more,
  }) as OutsideChange;

describe("stacks", () => {
  it("are made by dropping a card onto a card, named after it, standing where it stood", () => {
    const b = stored({
      plan: card(PAD, SECTION_HEADER, { section: "s", title: "Plan" }),
      review: card(PAD, 300, { section: "s", title: "Review" }),
    });
    [present(b.cards.review).x, present(b.cards.review).y] = [PAD + 30, SECTION_HEADER + 10];
    const drops = resolveDrop(b, heights, [{ kind: "card", id: "review" }]);
    expect(drops[0]?.target).toEqual({ kind: "stack", onto: "plan" });
    applyDrop(b, heights, drops);
    expect([b.cards.plan?.stack, b.cards.review?.stack]).toEqual(["Plan", "Plan"]);
    lay(b);
    expect(b.cards.review).toMatchObject({ x: PAD, y: SECTION_HEADER });
  });

  it("take one card’s room closed and all their notes’ room open", () => {
    const b = stored(
      {
        a: card(PAD, SECTION_HEADER, { section: "s", stack: "X", created: 3 }),
        b: card(PAD, SECTION_HEADER, { section: "s", stack: "X", created: 2 }),
        c: card(PAD, SECTION_HEADER, { section: "s", stack: "X", created: 1 }),
      },
      { s: section(0, 0, 300, 120, "Inbox") },
    );
    lay(b);
    expect(b.sections.s?.h).toBe(SECTION_HEADER + 100 + PAD);
    b.ui.openStacks = { [stackKey("s", "X")]: true };
    lay(b);
    expect(["a", "b", "c"].map((id) => b.cards[id]?.y)).toEqual([
      SECTION_HEADER,
      SECTION_HEADER + 100 + GAP,
      SECTION_HEADER + 2 * (100 + GAP),
    ]);
    expect(b.sections.s?.h).toBe(SECTION_HEADER + 3 * 100 + 2 * GAP + PAD);
    expect(stacksOf(b).stacks.get(stackKey("s", "X"))?.open).toBe(true);
  });

  it("gather what wb adds to one stack into one pile, newest on top, while the app is open", () => {
    const b = stored({ other: card(PAD, SECTION_HEADER, { section: "s" }) });
    for (const [i, id] of ["n1", "n2", "n3"].entries()) {
      applyOutsideChanges(b, heights, [
        added(id, { stack: "Auth rework", created: i } as Partial<OutsideChange>),
      ]);
      lay(b);
    }
    const stack = present(stacksOf(b).stacks.get(stackKey("s", "Auth rework")));
    expect(stack.cards).toEqual(["n3", "n2", "n1"]);
    expect(
      new Set(stack.cards.map((id) => `${present(b.cards[id]).x},${present(b.cards[id]).y}`)).size,
    ).toBe(1);
    expect(overlapping(b, ["other", "n3"])).toEqual([]);
  });

  it("leave their notes as separate cards when wb takes them all out, open or closed, and never change their section", () => {
    const pile = () =>
      stored({
        n1: card(PAD, SECTION_HEADER, { section: "s", stack: "X" }),
        n2: card(PAD, SECTION_HEADER, { section: "s", stack: "X" }),
        n3: card(PAD, SECTION_HEADER, { section: "s", stack: "X" }),
      });
    const open = pile();
    applyOutsideChanges(
      open,
      heights,
      ["n1", "n2", "n3"].map((id) => ({
        type: "updated",
        id,
        tags: [],
        title: id,
        body: "",
        source: "",
      })),
    );
    lay(open);
    expect(overlapping(open, ["n1", "n2", "n3"])).toEqual([]);
    expect(["n1", "n2", "n3"].map((id) => sectionOfCard(open, id))).toEqual(["s", "s", "s"]);

    const closed = pile();
    for (const id of ["n1", "n2", "n3"]) delete present(closed.cards[id]).stack;
    placeLoadedCards(closed, heights);
    lay(closed);
    expect(overlapping(closed, ["n1", "n2", "n3"])).toEqual([]);
  });

  it("let a card dragged off leave its stack where it is dropped, and move whole when the pile is dragged", () => {
    const b = stored({
      a: card(PAD, SECTION_HEADER, { section: "s", stack: "X" }),
      b: card(PAD, SECTION_HEADER, { section: "s", stack: "X" }),
    });
    [present(b.cards.a).x, present(b.cards.a).y] = [400, 400];
    applyDrop(b, heights, resolveDrop(b, heights, [{ kind: "card", id: "a" }]));
    expect(present(b.cards.a).stack).toBeUndefined();
    expect(b.cards.a).toMatchObject({ x: 400, y: 400 });

    const whole = stored({
      a: card(PAD, SECTION_HEADER, { section: "s", stack: "X" }),
      b: card(PAD, SECTION_HEADER, { section: "s", stack: "X" }),
    });
    for (const id of ["a", "b"])
      [present(whole.cards[id]).x, present(whole.cards[id]).y] = [300, 300];
    applyDrop(
      whole,
      heights,
      resolveDrop(whole, heights, [
        { kind: "card", id: "a" },
        { kind: "card", id: "b" },
      ]),
    );
    expect([whole.cards.a?.stack, whole.cards.b?.stack]).toEqual(["X", "X"]);
  });

  it("take a new place in an open stack from a drop onto one of its notes, written as order", () => {
    const b = stored({
      a: card(PAD, SECTION_HEADER, { section: "s", stack: "X", created: 3 }),
      b: card(PAD, 134, { section: "s", stack: "X", created: 2 }),
      c: card(PAD, 248, { section: "s", stack: "X", created: 1 }),
    });
    b.ui.openStacks = { [stackKey("s", "X")]: true };
    [present(b.cards.c).x, present(b.cards.c).y] = [PAD + 20, SECTION_HEADER + 20];
    applyDrop(b, heights, resolveDrop(b, heights, [{ kind: "card", id: "c" }]));
    expect(stacksOf(b).stacks.get(stackKey("s", "X"))?.cards).toEqual(["c", "a", "b"]);
    expect(["a", "b", "c"].every((id) => typeof b.cards[id]?.order === "number")).toBe(true);
  });

  it("are made, joined, renamed and taken apart", () => {
    const b = stored({
      a: card(PAD, SECTION_HEADER, { section: "s", title: "A" }),
      b: card(PAD, 200, { section: "s" }),
      c: card(PAD, 400, { section: "s" }),
      d: card(900, 900),
    });
    makeStack(b, heights, ["a", "b"], "Reports");
    makeStack(b, heights, ["c", "d"], "reports");
    const stack = present(stacksOf(b).stacks.get(stackKey("s", "Reports")));
    expect(stack.cards.sort()).toEqual(["a", "b", "c", "d"]);
    expect(sectionOfCard(b, "d")).toBe("s");
    b.ui.openStacks = { [stack.key]: true };
    renameStack(b, stack.key, "Weekly");
    expect(b.cards.a?.stack).toBe("Weekly");
    expect(b.ui.openStacks).toEqual({ [stackKey("s", "Weekly")]: true });
    joinStack(b, heights, ["a"], "a");
    unstack(b, heights, ["a", "b"]);
    lay(b);
    expect([present(b.cards.a).stack, present(b.cards.b).stack]).toEqual([undefined, undefined]);
    expect(overlapping(b, ["a", "b", "c"])).toEqual([]);
  });

  it("are walked together, top first, by next and previous note", () => {
    const b = stored({
      first: card(PAD, 10, { section: "s" }),
      old: card(PAD, 200, { section: "s", stack: "X", created: 1 }),
      young: card(PAD, 200, { section: "s", stack: "X", created: 9 }),
      last: card(PAD, 500, { section: "s" }),
    });
    expect(noteOrder(b, membership(b))).toEqual(["first", "young", "old", "last"]);
  });
});
