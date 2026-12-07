import { describe, expect, it } from "vitest";
import type { BoardConfig, ConfigSection } from "./config";
import {
  applyConfigEdit,
  boardHue,
  configEdits,
  defaultSectionOf,
  followConfig,
  knownFromRecord,
  knownOf,
  recordOf,
  withEdit,
} from "./config";
import type { Edit } from "./editing";
import { onEnter, onTab, pasteLink, wrap } from "./editing";
import {
  bottom,
  CARD_WIDTH,
  cardsBounds,
  intersects,
  isWithin,
  membership,
  NOTE_HEIGHT,
  NOTE_WIDTH,
  newNoteRect,
  PAD,
  parentSection,
  right,
  SECTION_HEADER,
  sectionAt,
  sectionOfCard,
  sectionPath,
} from "./geometry";
import { EMPTY_HISTORY, forgetBoard, stepBack, stepForward, visited } from "./history";
import type { Intent } from "./intent";
import { DEFAULT_INTENT } from "./intent";
import type { LayoutInput } from "./layout";
import {
  addSection,
  COLUMN,
  COLUMN_GAP,
  MIN_SECTION,
  moveSectionInto,
  placeCard,
  relayout,
  sectionAround,
} from "./layout";
import { applyOutsideChanges, placeLoadedCards } from "./notes";
import { dropSection, migrateMembership, wrapCards } from "./placement";
import {
  cardSectionPath,
  ensureSection,
  findSection,
  moveToSection,
  pathOf,
  sectionNames,
} from "./sections";
import {
  addTags,
  colourOf,
  DEFAULT_TAG_COLOURS,
  normalizeTag,
  normalizeTags,
  readKind,
  suggestedTags,
  tagColours,
} from "./tags";
import { cardLabel, hasImage, hasMath, matches, plainLine, toggleTask } from "./text";
import type { Board, Card, NoteContent, OutsideChange, Section } from "./types";
import { DEFAULT_UI, normalizeBoard, parentBoard } from "./types";

function present<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

const heightsOf =
  (special: Record<string, number> = {}) =>
  (id: string) =>
    special[id] ?? 100;

const card = (x: number, y: number, more: Partial<Card> = {}): Card => ({
  x,
  y,
  tags: ["idea"],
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
  migrateMembership(b, heightsOf());
  return b;
};

const lay = (
  b: Board,
  heights: (id: string) => number,
  layouts: Record<string, Partial<Intent>> = {},
  more: Partial<LayoutInput> = {},
) =>
  relayout(b, {
    intentOf: (id) => ({ ...DEFAULT_INTENT, ...layouts[id] }),
    root: { ...DEFAULT_INTENT, ...layouts[""] },
    heights,
    ...more,
  });
const fitSections = (b: Board, heights: (id: string) => number) => lay(b, heights);
const cardResized = (b: Board, heights: (id: string) => number, id: string, oldHeight: number) =>
  lay(b, heights, {}, { laidOut: (other) => (other === id ? oldHeight : heights(other)) });
const tidySection = (
  b: Board,
  heights: (id: string) => number,
  id: string,
  once: Partial<Intent> = {},
) => lay(b, heights, {}, { tidy: new Map([[id, once]]) });
const packSection = (b: Board, heights: (id: string) => number, id: string) =>
  lay(b, heights, { [id]: { view: "list" } });
const arrangeSection = (
  b: Board,
  heights: (id: string) => number,
  id: string,
  options: Partial<Intent> & { listed?: string[] },
) =>
  lay(
    b,
    heights,
    { [id]: options },
    options.listed === undefined ? {} : { listed: options.listed },
  );

function collisions(b: Board): string[] {
  const ids = Object.keys(b.sections);
  const members = membership(b);
  return ids.flatMap((a, i) =>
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
}

describe("containment", () => {
  const b = board(
    { inside: card(60, 120), outside: card(900, 900) },
    { outer: section(0, 0, 800, 600, "Outer"), inner: section(40, 80, 400, 300, "Inner") },
  );

  it("is worked out once for an old board: a card is in the innermost section around its centre", () => {
    expect(sectionOfCard(b, "inside")).toBe("inner");
    expect(sectionOfCard(b, "outside")).toBeNull();
  });

  it("is stored, so a box moved over or away from a card changes nothing", () => {
    const moved = structuredClone(b);
    present(moved.cards.outside).x = 60;
    present(moved.cards.outside).y = 120;
    present(moved.sections.inner).x = 3000;
    expect(sectionOfCard(moved, "outside")).toBeNull();
    expect(sectionOfCard(moved, "inside")).toBe("inner");
    expect(parentSection(moved.sections, "inner")).toBe("outer");
  });

  it("finds the parent of a section and its path", () => {
    expect(parentSection(b.sections, "inner")).toBe("outer");
    expect(parentSection(b.sections, "outer")).toBeNull();
    expect(sectionPath(b.sections, "inner")).toEqual(["Outer", "Inner"]);
  });
});

describe("growing sections", () => {
  it("pushes the section below, with its cards, out of the way", () => {
    const b = board(
      { a: card(20, 80), below: card(20, 500) },
      { top: section(0, 0, 300, 300), under: section(0, 420, 300, 300) },
    );
    present(b.cards.a).y = 80;
    fitSections(b, heightsOf({ a: 400 }));
    expect(bottom(present(b.sections.top))).toBe(80 + 400 + PAD);
    expect(b.sections.under?.y).toBe(420 + 200);
    expect(b.cards.below?.y).toBe(500 + 200);
    expect(collisions(b)).toEqual([]);
  });

  it("does not run away when a card is added where two sections meet", () => {
    const b = board(
      { filler: card(20, 80) },
      { top: section(0, 0, 300, 200), under: section(0, 210, 300, 300) },
    );
    b.cards.fresh = card(0, 0, { title: "New" });
    placeCard(b, heightsOf({ fresh: 300 }), "fresh", "top");
    for (let i = 0; i < 25; i++) fitSections(b, heightsOf({ fresh: 300 }));
    expect(sectionOfCard(b, "fresh")).toBe("top");
    expect(b.sections.top?.h).toBeLessThan(1000);
    expect(b.sections.under?.y).toBeLessThan(1000);
    expect(collisions(b)).toEqual([]);
  });

  it("moves the cards under a card that grew", () => {
    const b = board({ a: card(0, 0), b: card(0, 114), other: card(400, 114) });
    cardResized(b, heightsOf({ a: 160 }), "a", 100);
    expect(b.cards.b?.y).toBe(174);
    expect(b.cards.other?.y).toBe(114);
  });

  it("grows around even a very tall card in one pass, and then stays put", () => {
    const b = board({ far: card(20, 80) }, { s: section(0, 0, 300, 300) });
    fitSections(b, heightsOf({ far: 50_000 }));
    expect(b.sections.s?.h).toBe(80 + 50_000 + PAD);
    expect(fitSections(b, heightsOf({ far: 50_000 }))).toBe(false);
  });
});

describe("placing things", () => {
  it("adds a sub-section inside its parent and keeps the parent around it", () => {
    const b = board(
      { a: card(20, 80) },
      { p: section(0, 0, 600, 220, "Parent"), neighbour: section(0, 260, 600, 200) },
    );
    addSection(b, heightsOf(), "child", { name: "Child", hue: 10, parent: "p" });
    lay(b, heightsOf());
    expect(parentSection(b.sections, "child")).toBe("p");
    expect(collisions(b)).toEqual([]);
  });

  it("moves a section with its contents into another, and out onto free space", () => {
    const b = board(
      { held: card(520, 100), outside: card(0, 400) },
      { target: section(0, 0, 400, 300), moving: section(500, 0, 300, 250) },
    );
    moveSectionInto(b, heightsOf(), "moving", "target");
    expect(parentSection(b.sections, "moving")).toBe("target");
    expect(sectionOfCard(b, "held")).toBe("moving");
    expect(b.cards.outside?.x).toBe(0);
    expect(collisions(b)).toEqual([]);
    moveSectionInto(b, heightsOf(), "target", "moving");
    expect(parentSection(b.sections, "target")).toBeNull();
    moveSectionInto(b, heightsOf(), "moving", null);
    expect(parentSection(b.sections, "moving")).toBeNull();
    expect(sectionOfCard(b, "held")).toBe("moving");
    expect(collisions(b)).toEqual([]);
  });

  it("makes a new note wider than a card, centred where it was asked for", () => {
    expect(NOTE_WIDTH).toBeGreaterThan(CARD_WIDTH);
    expect(newNoteRect({}, 1000, 500)).toEqual({ x: 1000 - NOTE_WIDTH / 2, y: 470, w: NOTE_WIDTH });
  });

  it("keeps a new note inside the section it is made in", () => {
    const sections = {
      wide: section(0, 0, 800, 400),
      column: section(1000, 0, CARD_WIDTH + 2 * PAD, 400),
    };
    const edge = newNoteRect(sections, 790, 390);
    expect(edge.w).toBe(NOTE_WIDTH);
    expect(edge.x + edge.w).toBe(800 - PAD);
    expect(edge.y + NOTE_HEIGHT).toBe(400 - PAD);
    expect(sectionAt(sections, edge.x + edge.w / 2, edge.y + NOTE_HEIGHT / 2)).toBe("wide");
    expect(newNoteRect(sections, 5, 5)).toMatchObject({ x: PAD, y: SECTION_HEADER });
    expect(newNoteRect(sections, 1100, 200)).toEqual({ x: 1000 + PAD, y: 170, w: CARD_WIDTH });
  });

  it("tidies cards into columns that fit the section", () => {
    const b = board(
      { a: card(50, 100), b: card(50, 100), c: card(50, 100) },
      { s: section(0, 0, 2 * CARD_WIDTH + 3 * PAD, 2000) },
    );
    tidySection(b, heightsOf(), "s");
    const xs = new Set(Object.values(b.cards).map((c) => c.x));
    expect(xs.size).toBe(2);
    expect(Object.keys(membership(b).ofCard).every((id) => sectionOfCard(b, id) === "s")).toBe(
      true,
    );
  });
});

describe("text", () => {
  it("finds pictures in a body", () => {
    expect(hasImage("no picture")).toBe(false);
    expect(hasImage("![](x.png)")).toBe(true);
  });

  it("labels a card by title, then first line, then kind", () => {
    expect(cardLabel(card(0, 0, { title: " Title " }))).toBe("Title");
    expect(cardLabel(card(0, 0, { body: "![](a.png)\nCaption\nmore" }))).toBe("Caption");
    expect(cardLabel(card(0, 0, { kind: "image", tags: [], body: "![](a.png)" }))).toBe("Image");
    expect(cardLabel(card(0, 0))).toBe("Untitled");
    expect(cardLabel(card(0, 0, { body: "## A **bold** [link](https://x.y)\nmore" }))).toBe(
      "A bold link",
    );
  });

  it("reads a line of Markdown as plain words", () => {
    expect(plainLine("- [x] `done` and ~~gone~~")).toBe("done and gone");
    expect(plainLine("> 1. snake_case stays")).toBe("snake_case stays");
    expect(plainLine("See [[n2]] and [[b#n3|the plan]]")).toBe("See n2 and the plan");
  });

  it("ticks and unticks the task on a line", () => {
    const body = "Plan\n- [ ] first\n  1. [x] second\n- not a task";
    expect(toggleTask(body, 2)).toBe("Plan\n- [x] first\n  1. [x] second\n- not a task");
    expect(toggleTask(body, 3)).toBe("Plan\n- [ ] first\n  1. [ ] second\n- not a task");
    expect(toggleTask(body, 4)).toBe(body);
    expect(toggleTask(body, 9)).toBe(body);
  });

  it("tells maths from prices", () => {
    expect(hasMath("so $x^2 + 1$ holds")).toBe(true);
    expect(hasMath("$$\n\\int f\n$$")).toBe(true);
    expect(hasMath("it costs $5 and then $10")).toBe(false);
    expect(hasMath("no dollars")).toBe(false);
  });
});

describe("writing Markdown", () => {
  const type = (
    marked: string,
    edit: (text: string, start: number, end: number) => Edit | null,
  ): string | null => {
    const start = marked.indexOf("|");
    const end = marked.lastIndexOf("|") - (marked.lastIndexOf("|") > start ? 1 : 0);
    const text = marked.split("|").join("");
    const made = edit(text, start, end);
    if (!made) return null;
    const after = text.slice(0, made.from) + made.insert + text.slice(made.to);
    const [from, to] = made.select;
    return from === to
      ? `${after.slice(0, from)}|${after.slice(from)}`
      : `${after.slice(0, from)}|${after.slice(from, to)}|${after.slice(to)}`;
  };
  const tab = (text: string, start: number, end: number) => onTab(text, start, end, false);
  const shiftTab = (text: string, start: number, end: number) => onTab(text, start, end, true);
  const bold = (text: string, start: number, end: number) => wrap(text, start, end, "**");
  const paste = (pasted: string) => (text: string, start: number, end: number) =>
    pasteLink(text, start, end, pasted);

  it("continues a list on Enter", () => {
    expect(type("- one|", onEnter)).toBe("- one\n- |");
    expect(type("  3. three|", onEnter)).toBe("  3. three\n  4. |");
    expect(type("- [x] done|", onEnter)).toBe("- [x] done\n- [ ] |");
    expect(type("> quoted|", onEnter)).toBe("> quoted\n> |");
    expect(type("- one| two", onEnter)).toBe("- one\n- | two");
  });

  it("ends the list on Enter in an empty item, and leaves plain lines alone", () => {
    expect(type("- one\n- |", onEnter)).toBe("- one\n|");
    expect(type("plain|", onEnter)).toBeNull();
    expect(type("|- one", onEnter)).toBeNull();
  });

  it("indents and outdents list items with Tab", () => {
    expect(type("- one\n- two|", tab)).toBe("- one\n    - two|");
    expect(type("- one\n    - two|", shiftTab)).toBe("- one\n- two|");
    expect(type("|- a\n- b|", tab)).toBe("    |- a\n    - b|");
    expect(type("plain|", tab)).toBeNull();
  });

  it("wraps and unwraps the selection", () => {
    expect(type("a |word| b", bold)).toBe("a **|word|** b");
    expect(type("a **|word|** b", bold)).toBe("a |word| b");
    expect(type("a |**word**| b", bold)).toBe("a |word| b");
    expect(type("a | b", bold)).toBe("a **|** b");
  });

  it("turns selected words into a link when an address is pasted over them", () => {
    expect(type("see |the docs| here", paste(" https://example.com/a "))).toBe(
      "see [the docs](https://example.com/a)| here",
    );
    expect(type("see |the docs| here", paste("not an address"))).toBeNull();
    expect(type("see | here", paste("https://example.com"))).toBeNull();
  });
});

describe("tags", () => {
  it("normalises what is typed or read", () => {
    expect(normalizeTag("  Open   Question ")).toBe("open-question");
    expect(normalizeTag("#Branch/ABC-1234")).toBe("branch/abc-1234");
    expect(normalizeTags(["Plan", "", " plan", "auth"])).toEqual(["plan", "auth"]);
    expect(addTags(["plan"], "Auth, plan,, review ")).toEqual(["plan", "auth", "review"]);
  });

  it("reads an old kind as a tag, and keeps boards and pictures as kinds", () => {
    const tags = ["plan"];
    expect(readKind("Question", tags)).toBeUndefined();
    expect(tags).toEqual(["question", "plan"]);
    expect(readKind("question", tags)).toBeUndefined();
    expect(tags).toEqual(["question", "plan"]);
    const none: string[] = [];
    expect(readKind("note", none)).toBeUndefined();
    expect(none).toEqual([]);
    expect(readKind("board", none)).toBe("board");
    expect(readKind(undefined, none)).toBeUndefined();
  });

  it("colours a card by its first tag that has a colour on the board", () => {
    const defaults = tagColours(undefined);
    expect(colourOf(card(0, 0, { tags: ["plan", "question", "decision"] }), defaults)).toEqual({
      tag: "question",
      hue: 36,
    });
    expect(colourOf(card(0, 0, { tags: ["plan"] }), defaults)).toBeNull();
    expect(colourOf(card(0, 0, { tags: [], kind: "board" }), defaults)).toBeNull();
    expect(colourOf(card(0, 0, { tags: ["lesson"], kind: "board" }), defaults)).toEqual({
      tag: "lesson",
      hue: 0,
    });
    expect(colourOf(card(0, 0, { tags: ["idea", "question"] }), defaults)).toEqual({ tag: "idea" });
    const own = tagColours([{ name: "plan", hue: 210 }]);
    expect(colourOf(card(0, 0, { tags: ["question", "plan"] }), own)).toEqual({
      tag: "plan",
      hue: 210,
    });
  });

  it("uses the former kinds as colours only on a board whose config lists no tags", () => {
    expect(tagColours(undefined)).toBe(DEFAULT_TAG_COLOURS);
    expect(tagColours([])).toEqual([]);
    expect(DEFAULT_TAG_COLOURS.map((tag) => tag.name)).toEqual([
      "idea",
      "feature",
      "decision",
      "question",
      "lesson",
      "session",
    ]);
    expect(suggestedTags(DEFAULT_TAG_COLOURS, ["idea", "plan"])).toEqual([
      "feature",
      "decision",
      "question",
      "lesson",
      "session",
    ]);
  });

  it("can be searched for", () => {
    expect(matches(card(0, 0, { tags: ["branch/retry"] }), "retry")).toBe(true);
  });
});

describe("section paths", () => {
  it("splits only on a slash with spaces around it", () => {
    expect(sectionNames("Plans / In review")).toEqual(["Plans", "In review"]);
    expect(sectionNames("  Q1/Q2  /  Done ")).toEqual(["Q1/Q2", "Done"]);
    expect(sectionNames(" / A /  / B / ")).toEqual(["A", "B"]);
    expect(sectionNames("")).toEqual([]);
  });

  it("writes a name holding a spaced slash so it reads back as one name", () => {
    expect(pathOf(["Plans", "Q1 / Q2", " In   review "])).toBe("Plans / Q1/Q2 / In review");
    expect(sectionNames(pathOf(["Q1 / Q2", "/ x /"]))).toEqual(["Q1/Q2", "/x/"]);
  });

  const nested = () =>
    board(
      { inside: card(60, 120), loose: card(900, 900) },
      {
        outer: section(0, 0, 800, 600, "Plans"),
        inner: section(40, 80, 400, 300, "In review"),
        twin: section(0, 700, 300, 200, "In review"),
      },
    );

  it("gives a card the full path of its section", () => {
    const b = nested();
    expect(cardSectionPath(b, "inside")).toBe("Plans / In review");
    expect(cardSectionPath(b, "loose")).toBe("");
  });

  it("finds a section by path, without regard to case or spacing", () => {
    const b = nested();
    expect(findSection(b, ["plans", " in  REVIEW"])).toBe("inner");
    expect(findSection(b, ["In review"])).toBe("twin");
    expect(findSection(b, ["Plans", "Missing"])).toBeNull();
  });

  it("makes the sections of a path that do not exist, inside each other", () => {
    const b = nested();
    const made = present(ensureSection(b, heightsOf(), ["Plans", "Approved", "This week"]));
    const approved = present(findSection(b, ["Plans", "Approved"]));
    expect(b.sections[made]?.name).toBe("This week");
    expect(parentSection(b.sections, made)).toBe(approved);
    expect(parentSection(b.sections, approved)).toBe("outer");
    expect(ensureSection(b, heightsOf(), ["Plans", "Approved", "This week"])).toBe(made);
    expect(ensureSection(b, heightsOf(), [])).toBeNull();
    expect(collisions(b)).toEqual([]);
  });

  it("moves a card to the bottom of the section its note asks for", () => {
    const b = nested();
    moveToSection(b, heightsOf(), "loose", "Plans / In review");
    expect(sectionOfCard(b, "loose")).toBe("inner");
    expect(b.cards.loose?.y).toBeGreaterThan(present(b.cards.inside).y);
    moveToSection(b, heightsOf(), "loose", "");
    expect(sectionOfCard(b, "loose")).toBeNull();
  });

  it("leaves a card where it is when it already sits in that section", () => {
    const b = nested();
    moveToSection(b, heightsOf(), "inside", "plans / in review");
    expect(b.cards.inside).toMatchObject({ x: 60, y: 120 });
  });
});

describe("notes changed outside the app", () => {
  const note = (more: Partial<NoteContent & { id: string }> = {}): OutsideChange => ({
    type: "added",
    id: "n9",
    tags: ["plan"],
    title: "From a tool",
    body: "text",
    source: "",
    ...more,
  });
  const start = () =>
    board({ a: card(20, 90, { title: "A" }) }, { inbox: section(0, 0, 600, 400, "Inbox") });

  it("adds a card for a new file, in the section it names, made if missing", () => {
    const b = start();
    applyOutsideChanges(b, heightsOf(), [
      note({ section: "Approved", extra: [["supersedes", "n1"]] }),
    ]);
    const approved = present(findSection(b, ["Approved"]));
    expect(sectionOfCard(b, "n9")).toBe(approved);
    expect(b.cards.n9).toMatchObject({
      tags: ["plan"],
      title: "From a tool",
      extra: [["supersedes", "n1"]],
    });
    expect(collisions(b)).toEqual([]);
  });

  it("puts a new file without a section on free space", () => {
    const b = start();
    applyOutsideChanges(b, heightsOf(), [note()]);
    expect(sectionOfCard(b, "n9")).toBeNull();
  });

  it("updates what a card says, and moves it only when its section changed", () => {
    const b = start();
    applyOutsideChanges(b, heightsOf(), [
      {
        type: "updated",
        id: "a",
        tags: ["decision"],
        title: "A2",
        body: "b",
        source: "s",
        kind: "board",
      },
    ]);
    expect(b.cards.a).toMatchObject({
      x: 20,
      y: 90,
      tags: ["decision"],
      title: "A2",
      kind: "board",
    });
    applyOutsideChanges(b, heightsOf(), [
      { type: "updated", id: "a", tags: [], title: "A2", body: "b", source: "s", section: "" },
    ]);
    expect(present(b.cards.a).kind).toBeUndefined();
    expect(sectionOfCard(b, "a")).toBeNull();
  });

  it("brings a deleted card back when its file returns, and deletes one whose file went", () => {
    const b = start();
    present(b.cards.a).deleted = true;
    present(b.cards.a).deletedAt = 1;
    applyOutsideChanges(b, heightsOf(), [
      { type: "updated", id: "a", tags: [], title: "ignored", body: "", source: "" },
    ]);
    expect(b.cards.a?.title).toBe("A");
    applyOutsideChanges(b, heightsOf(), [note({ id: "a", title: "Back" })]);
    expect(b.cards.a).toMatchObject({ x: 20, y: 90, title: "Back" });
    expect(present(b.cards.a).deleted).toBeUndefined();
    applyOutsideChanges(b, heightsOf(), [{ type: "removed", id: "a" }], 42);
    expect(b.cards.a).toMatchObject({ deleted: true, deletedAt: 42 });
  });

  it("places cards from new files and requested sections when a board opens", () => {
    const b = start();
    present(b.cards.a).requestedSection = "Inbox / Today";
    b.cards.fresh = card(0, 0, { unplaced: true });
    b.cards.asks = card(0, 0, { unplaced: true, requestedSection: "Inbox" });
    b.cards.gone = card(0, 0, { deleted: true, requestedSection: "Elsewhere" });
    placeLoadedCards(b, heightsOf());
    expect(sectionOfCard(b, "a")).toBe(findSection(b, ["Inbox", "Today"]));
    expect(sectionOfCard(b, "fresh")).toBeNull();
    expect(sectionOfCard(b, "asks")).toBe("inbox");
    expect(findSection(b, ["Elsewhere"])).toBeNull();
    expect(Object.values(b.cards).some((c) => c.unplaced || c.requestedSection !== undefined)).toBe(
      false,
    );
  });

  it("puts a note that names no section into the default section, when the board has one", () => {
    const b = start();
    b.cards.fresh = card(0, 0, { unplaced: true });
    b.cards.nowhere = card(0, 0, { unplaced: true, requestedSection: "" });
    placeLoadedCards(b, heightsOf(), "inbox");
    applyOutsideChanges(
      b,
      heightsOf(),
      [note(), note({ id: "n10", section: "Approved" })],
      1,
      "inbox",
    );
    const where = (id: string) => sectionOfCard(b, id);
    expect([where("fresh"), where("nowhere"), where("n9"), where("n10")]).toEqual([
      "inbox",
      null,
      "inbox",
      findSection(b, ["Approved"]),
    ]);
  });
});

describe("what the wb command does to sections, as the window sees it", () => {
  const entry = (id: string, name: string, parent?: string): ConfigSection => ({
    id,
    name,
    hue: 200,
    parent: parent ?? null,
  });
  const start = () =>
    board(
      { first: card(60, 160), second: card(60, 280), outside: card(1200, 900) },
      {
        outer: section(0, 0, 800, 700, "Plans"),
        inner: section(40, 80, 400, 400, "In review"),
        done: section(0, 760, 600, 300, "Done"),
      },
    );
  const declared = [
    entry("outer", "Plans"),
    entry("inner", "In review", "outer"),
    entry("done", "Done"),
  ];
  const updated = (id: string, section: string): OutsideChange => ({
    type: "updated",
    id,
    tags: ["idea"],
    title: "",
    body: "",
    source: "",
    section,
  });
  const places = (b: Board) =>
    Object.fromEntries(Object.entries(b.cards).map(([id, c]) => [id, [c.x, c.y]]));

  it("leaves the cards where they are after a section rename, and saves the new path", () => {
    const b = start();
    followConfig(b, heightsOf(), knownOf({ sections: declared }), [
      entry("outer", "Plans"),
      entry("inner", "Reviewing", "outer"),
      entry("done", "Done"),
    ]);
    const before = places(b);
    applyOutsideChanges(b, heightsOf(), [
      updated("first", "Plans / Reviewing"),
      updated("second", "Plans / Reviewing"),
    ]);
    expect(places(b)).toEqual(before);
    expect(Object.keys(b.sections).sort()).toEqual(["done", "inner", "outer"]);
    expect(cardSectionPath(b, "second")).toBe("Plans / Reviewing");
  });

  it("leaves the cards where they are when an outer section is renamed", () => {
    const b = start();
    followConfig(b, heightsOf(), knownOf({ sections: declared }), [
      entry("outer", "Projects"),
      entry("inner", "In review", "outer"),
      entry("done", "Done"),
    ]);
    const before = places(b);
    applyOutsideChanges(b, heightsOf(), [
      updated("first", "Projects / In review"),
      updated("second", "projects / in review"),
    ]);
    expect(places(b)).toEqual(before);
    expect(cardSectionPath(b, "first")).toBe("Projects / In review");
  });

  it("would make a second section if the notes came before the config, which is why the config goes first", () => {
    const b = start();
    applyOutsideChanges(b, heightsOf(), [updated("first", "Plans / Reviewing")]);
    expect(Object.values(b.sections).map((s) => s.name)).toContain("Reviewing");
    expect(Object.keys(b.sections)).toHaveLength(4);
  });

  it("leaves the cards in the box after a section move", () => {
    const b = start();
    followConfig(b, heightsOf(), knownOf({ sections: declared }), [
      entry("outer", "Plans"),
      entry("inner", "In review", "done"),
      entry("done", "Done"),
    ]);
    expect(parentSection(b.sections, "inner")).toBe("done");
    const before = places(b);
    applyOutsideChanges(b, heightsOf(), [
      updated("first", "Done / In review"),
      updated("second", "Done / In review"),
    ]);
    expect(places(b)).toEqual(before);
    expect(sectionOfCard(b, "second")).toBe("inner");
    expect(collisions(b)).toEqual([]);
  });

  it("leaves the cards where they are after a section is removed", () => {
    const b = start();
    followConfig(b, heightsOf(), knownOf({ sections: declared }), [
      entry("outer", "Plans"),
      entry("done", "Done"),
    ]);
    expect(b.sections.inner).toBeUndefined();
    const before = places(b);
    applyOutsideChanges(b, heightsOf(), [updated("first", "Plans"), updated("second", "Plans")]);
    expect(places(b)).toEqual(before);
    expect(sectionOfCard(b, "first")).toBe("outer");

    followConfig(
      b,
      heightsOf(),
      knownOf({ sections: [entry("outer", "Plans"), entry("done", "Done")] }),
      [entry("done", "Done")],
    );
    applyOutsideChanges(b, heightsOf(), [updated("first", ""), updated("second", "")]);
    expect(places(b)).toEqual(before);
    expect(sectionOfCard(b, "first")).toBeNull();
  });

  it("never changes what a section holds when wb adds a section and a note to an arranged board (n5oxf8a)", () => {
    const b = board(
      { a1: card(40, 120), a2: card(40, 240), b1: card(360, 120), loose: card(1400, 100) },
      {
        parent: section(0, 0, 1000, 600, "Weeks"),
        wa: section(20, 60, 300, 400, "Week 1"),
        wb: section(340, 60, 300, 400, "Week 2"),
      },
    );
    const declaredHere = [
      entry("parent", "Weeks"),
      entry("wa", "Week 1", "parent"),
      entry("wb", "Week 2", "parent"),
    ];
    const paths = () =>
      Object.fromEntries(Object.keys(b.cards).map((id) => [id, cardSectionPath(b, id)]));
    const before = paths();
    followConfig(b, heightsOf(), knownOf({ sections: declaredHere }), [
      ...declaredHere,
      entry("wc", "Week 3", "parent"),
    ]);
    arrangeSection(b, heightsOf(), "parent", { arrange: "grid", columns: 2, align: "stretch" });
    applyOutsideChanges(b, heightsOf(), [
      {
        type: "added",
        id: "n9",
        tags: [],
        title: "New",
        body: "",
        source: "",
        section: "Weeks / Week 3",
      },
    ]);
    arrangeSection(b, heightsOf(), "parent", { arrange: "grid", columns: 2, align: "stretch" });
    fitSections(b, heightsOf());
    expect(parentSection(b.sections, "wc")).toBe("parent");
    expect(sectionOfCard(b, "n9")).toBe("wc");
    const { n9, ...after } = paths();
    expect(n9).toBe("Weeks / Week 3");
    expect(after).toEqual(before);
    expect(
      configEdits(b, knownOf({ sections: [...declaredHere, entry("wc", "Week 3", "parent")] })),
    ).toBeNull();
  });

  it("gives a board card written by wb the board it opens", () => {
    const b = start();
    applyOutsideChanges(b, heightsOf(), [
      {
        type: "added",
        id: "n1",
        kind: "board",
        board: "research",
        tags: [],
        title: "Research",
        body: "",
        source: "",
        section: "Done",
      },
    ]);
    expect(b.cards.n1).toMatchObject({ kind: "board", board: "research", title: "Research" });
    applyOutsideChanges(b, heightsOf(), [
      {
        type: "updated",
        id: "n1",
        kind: "board",
        tags: [],
        title: "Research, renamed",
        body: "",
        source: "",
      },
    ]);
    expect(b.cards.n1?.board).toBe("research");
  });
});

describe("the board config", () => {
  const entry = (id: string, name: string, more: Partial<ConfigSection> = {}): ConfigSection => ({
    id,
    name,
    hue: 200,
    ...more,
  });
  const config = (
    sections: ConfigSection[] | undefined,
    more: Partial<BoardConfig> = {},
  ): BoardConfig => ({ version: 1, ...(sections === undefined ? {} : { sections }), ...more });
  const follow = (
    b: Board,
    known: Map<string, ConfigSection | null>,
    sections: ConfigSection[] | undefined,
  ) => {
    const changed = followConfig(b, heightsOf(), known, sections);
    if (changed) lay(b, heightsOf());
    return { changed, known: knownOf(config(sections)) };
  };

  it("draws an empty box for a declared section, inside its parent, parents first", () => {
    const b = board({ loose: card(0, 0) });
    const declared = [
      entry("s2", "In review", { parent: "s1", note: "Waiting for me" }),
      { id: "s1", name: "Inbox" },
    ];
    const { changed, known } = follow(b, new Map(), declared);
    expect(changed).toBe(true);
    expect(b.sections.s2).toMatchObject({ name: "In review", note: "Waiting for me", hue: 200 });
    expect(parentSection(b.sections, "s2")).toBe("s1");
    expect(b.cards.loose).toMatchObject({ x: 0, y: 0 });
    expect(sectionOfCard(b, "loose")).toBeNull();
    expect(collisions(b)).toEqual([]);
    expect(configEdits(b, known)).toEqual({
      sections: [
        { id: "s1", name: "Inbox", parent: null, note: "", hue: present(b.sections.s1).hue },
      ],
      removedSections: [],
    });
  });

  it("lays the top-level sections of a template out as a row of columns, in its order, beside what is there", () => {
    const b = board({ loose: card(0, 0) }, { mine: section(0, 200, 500, 300, "Mine") });
    const before = structuredClone(b.sections.mine);
    const statuses = ["Inbox", "Draft", "In review", "Approved", "In progress", "Done", "Archive"];
    follow(b, knownOf(config([entry("mine", "Mine")])), [
      entry("mine", "Mine"),
      ...statuses.map((name, i) => entry(`t${i}`, name)),
    ]);
    const columns = statuses.map((_, i) => present(b.sections[`t${i}`]));
    expect(b.sections.mine).toEqual(before);
    expect(b.cards.loose).toMatchObject({ x: 0, y: 0 });
    expect(new Set(columns.map((c) => c.y)).size).toBe(1);
    expect(columns[0]?.x).toBeGreaterThan(500);
    columns.slice(1).forEach((column, i) => {
      const previous = present(columns[i]);
      expect(column.x - (previous.x + previous.w)).toBe(COLUMN_GAP);
    });
    expect(columns.every((c) => c.w === COLUMN.w && c.h === COLUMN.h)).toBe(true);
    expect(collisions(b)).toEqual([]);

    follow(
      b,
      knownOf(config([entry("mine", "Mine"), ...statuses.map((name, i) => entry(`t${i}`, name))])),
      [
        entry("mine", "Mine"),
        ...statuses.map((name, i) => entry(`t${i}`, name)),
        entry("later", "Later"),
        entry("inner", "Inner", { parent: "t0" }),
      ],
    );
    expect(b.sections.later?.x).toBeGreaterThan(present(columns[6]).x + present(columns[6]).w);
    expect(parentSection(b.sections, "inner")).toBe("t0");
    expect(collisions(b)).toEqual([]);
  });

  it("adds a section drawn in the window, and one from before the config, to the config", () => {
    const b = board(
      {},
      { drawn: section(0, 0, 400, 300, "Drawn"), inner: section(20, 80, 300, 150, "Inner") },
    );
    expect(follow(b, new Map(), undefined).changed).toBe(false);
    expect(configEdits(b, new Map())).toEqual({
      sections: [
        { id: "drawn", name: "Drawn", parent: null, note: "", hue: 200 },
        { id: "inner", name: "Inner", parent: "drawn", note: "", hue: 200 },
      ],
      removedSections: [],
    });
  });

  it("removes the box of a section removed from the config, and keeps its cards where they are", () => {
    const b = board(
      { inside: card(20, 90) },
      { gone: section(0, 0, 400, 300, "Gone"), never: section(600, 0, 300, 300, "Never listed") },
    );
    const known = knownOf(config([entry("gone", "Gone")]));
    const after = follow(b, known, []);
    expect(Object.keys(b.sections)).toEqual(["never"]);
    expect(b.cards.inside).toMatchObject({ x: 20, y: 90 });
    expect(configEdits(b, after.known)?.sections?.map((s) => s.id)).toEqual(["never"]);
  });

  it("tells a section removed while the app was closed from one never listed, by the record in board.json", () => {
    const b = board(
      {},
      { removed: section(0, 0, 300, 300, "Removed"), drawn: section(500, 0, 300, 300, "Drawn") },
    );
    b.configSections = ["removed"];
    followConfig(b, heightsOf(), knownFromRecord(b.configSections), []);
    expect(Object.keys(b.sections)).toEqual(["drawn"]);
  });

  it("declares nothing without a sections list, so a board keeps its boxes when the file is missing", () => {
    const b = board({}, { s1: section(0, 0, 300, 300, "Inbox") });
    expect(followConfig(b, heightsOf(), knownFromRecord(["s1"]), undefined)).toBe(false);
    expect(Object.keys(b.sections)).toEqual(["s1"]);
    expect(configEdits(b, new Map())?.sections?.map((s) => s.id)).toEqual(["s1"]);
  });

  it("takes a changed name, note or colour, and only the fields the config changed", () => {
    const b = board({}, { s1: section(0, 0, 300, 300, "Inbox") });
    const known = knownOf(config([entry("s1", "Inbox")]));
    present(b.sections.s1).note = "typed in the window, not written yet";
    follow(b, known, [entry("s1", "Inbox, renamed by a tool", { hue: 30 })]);
    expect(b.sections.s1).toMatchObject({
      name: "Inbox, renamed by a tool",
      hue: 30,
      note: "typed in the window, not written yet",
    });
  });

  it("lets the file win on every field just after loading, when only the ids are known", () => {
    const b = board(
      {},
      { s1: section(0, 0, 300, 300, "Old name"), deleted: section(500, 0, 200, 200) },
    );
    delete b.sections.deleted;
    followConfig(b, heightsOf(), knownFromRecord(["s1", "deleted"]), [
      entry("s1", "New name", { note: "n", hue: 90 }),
      entry("deleted", "Removed in the window"),
    ]);
    expect(b.sections.s1).toMatchObject({ name: "New name", note: "n", hue: 90 });
    expect(b.sections.deleted).toBeUndefined();
    expect(
      configEdits(
        b,
        knownOf(config([entry("s1", "New name", { note: "n", hue: 90 }), entry("deleted", "x")])),
      ),
    ).toEqual({ sections: [], removedSections: ["deleted"] });
  });

  it("moves a section whose parent changed into its new parent, with what it holds", () => {
    const b = board(
      { held: card(620, 90) },
      {
        a: section(0, 0, 560, 280, "A"),
        b: section(600, 0, 400, 300, "B"),
        below: section(0, 320, 560, 200, "Below"),
      },
    );
    const known = knownOf(config([entry("a", "A"), entry("b", "B"), entry("below", "Below")]));
    follow(b, known, [entry("a", "A"), entry("b", "B", { parent: "a" }), entry("below", "Below")]);
    expect(parentSection(b.sections, "b")).toBe("a");
    expect(sectionOfCard(b, "held")).toBe("b");
    expect(collisions(b)).toEqual([]);

    follow(b, knownOf(config([entry("a", "A"), entry("b", "B", { parent: "a" })])), [
      entry("a", "A"),
      entry("b", "B"),
    ]);
    expect(parentSection(b.sections, "b")).toBeNull();
    expect(sectionOfCard(b, "held")).toBe("b");
    expect(collisions(b)).toEqual([]);
  });

  it("does not hear its own write as a change", () => {
    const b = board({}, { s1: section(0, 0, 300, 300, "Inbox") });
    const edit = present(configEdits(b, new Map()));
    const written = applyConfigEdit(null, edit);
    const before = structuredClone(b);
    expect(followConfig(b, heightsOf(), withEdit(new Map(), edit), written.sections)).toBe(false);
    expect(b).toEqual(before);
    expect(configEdits(b, knownOf(written))).toBeNull();
    expect(recordOf(knownOf(written))).toEqual(["s1"]);
  });

  it("does not make a section again that the window removed and has not written yet", () => {
    const b = board({}, {});
    const known = knownOf(config([entry("s1", "Inbox")]));
    expect(follow(b, known, [entry("s1", "Inbox"), entry("s2", "New from a tool")]).changed).toBe(
      true,
    );
    expect(Object.keys(b.sections)).toEqual(["s2"]);
  });

  it("survives a parent loop and a parent that is not there", () => {
    const b = board({}, {});
    follow(b, new Map(), [
      entry("x", "X", { parent: "y" }),
      entry("y", "Y", { parent: "x" }),
      entry("z", "Z", { parent: "missing" }),
    ]);
    expect(Object.keys(b.sections).sort()).toEqual(["x", "y", "z"]);
    expect(collisions(b)).toEqual([]);
  });

  it("applies an edit the way the backend does", () => {
    const start: BoardConfig = {
      version: 1,
      theme: "dark",
      defaultSection: "s1",
      sections: [{ id: "s1", name: "Inbox", parent: "s0", pinned: true } as ConfigSection],
    };
    const next = applyConfigEdit(start, {
      sections: [{ id: "s1", name: "Inbox", parent: null, note: "", hue: 10 }, entry("s2", "Done")],
      tags: [{ name: "plan", hue: 210 }],
      removedTags: ["idea"],
    });
    expect(next.sections).toEqual([
      { id: "s1", name: "Inbox", hue: 10, pinned: true },
      { id: "s2", name: "Done", hue: 200 },
    ]);
    expect(next).toMatchObject({ theme: "dark", defaultSection: "s1" });
    expect(next.tags?.map((tag) => tag.name)).toEqual([
      "feature",
      "decision",
      "question",
      "lesson",
      "session",
      "plan",
    ]);
    expect(applyConfigEdit(start, { removedSections: ["s1"] }).sections).toEqual([]);
  });

  it("knows the default section only when it is on the board", () => {
    const b = board({}, { s1: section(0, 0, 300, 300) });
    expect(defaultSectionOf(config([], { defaultSection: "s1" }), b)).toBe("s1");
    expect(defaultSectionOf(config([], { defaultSection: "gone" }), b)).toBeNull();
    expect(defaultSectionOf(null, b)).toBeNull();
  });
});

describe("boards", () => {
  it("reads cards kept by an older version, which all had a kind", () => {
    const old = { x: 0, y: 0, title: "", body: "", source: "" };
    const b = normalizeBoard({
      name: "Old",
      cards: {
        q: { ...old, kind: "question" },
        n: { ...old, kind: "note" },
        w: { ...old, kind: "board" },
      } as never,
    });
    expect(b.cards.q).toEqual({ ...old, tags: ["question"] });
    expect(b.cards.n).toEqual({ ...old, tags: [] });
    expect(b.cards.w).toEqual({ ...old, kind: "board", tags: [] });
  });

  it("fills in what a hand-edited board.json is missing", () => {
    const b = normalizeBoard({ name: "", view: { zoom: 0 } as never });
    expect(b).toMatchObject({
      name: "Untitled",
      view: { x: 0, y: 0, zoom: 1 },
      ui: { outlineOpen: true },
    });
  });

  it("drops the chat a board saved by an older version still carries", () => {
    const stored = {
      name: "Old",
      chats: [{ thread: "board", role: "user", text: "hello" }],
      ui: { ...DEFAULT_UI, chatOpen: true, chatWidth: 400 },
    };
    const b = normalizeBoard(stored);
    expect(b).not.toHaveProperty("chats");
    expect(b.ui).not.toHaveProperty("chatOpen");
    expect(b.ui).not.toHaveProperty("chatWidth");
    expect(b.ui).toEqual(DEFAULT_UI);
  });

  it("knows which board a board sits in", () => {
    expect(parentBoard("lumen-ideas/sync/deeper")).toBe("lumen-ideas/sync");
    expect(parentBoard("lumen-ideas")).toBeNull();
  });
});

describe("a section around the selection", () => {
  it("wraps the selected cards with the padding of a section, so each sits inside it", () => {
    const b = board({ a: card(100, 100), b: card(400, 300), other: card(1200, 0) });
    const rect = present(sectionAround(b, heightsOf({ b: 150 }), ["a", "b"]));
    expect(rect).toEqual({
      x: 100 - PAD,
      y: 100 - SECTION_HEADER,
      w: 400 + CARD_WIDTH - 100 + 2 * PAD,
      h: 300 + 150 - 100 + SECTION_HEADER + PAD,
    });
    b.sections.wrap = { name: "Wrap", note: "", hue: 0, ...rect };
    wrapCards(b, "wrap", ["a", "b"]);
    expect(sectionOfCard(b, "a")).toBe("wrap");
    expect(sectionOfCard(b, "b")).toBe("wrap");
    expect(sectionOfCard(b, "other")).toBeNull();
  });

  it("is never smaller than a section can be drawn, and nothing without cards", () => {
    const b = board({ tiny: card(0, 0, { w: 60 }), gone: card(500, 500, { deleted: true }) });
    const rect = present(sectionAround(b, heightsOf({ tiny: 20 }), ["tiny", "gone", "missing"]));
    expect([rect.w, rect.h]).toEqual([MIN_SECTION.w, MIN_SECTION.h]);
    expect(sectionAround(b, heightsOf(), ["gone", "missing"])).toBeNull();
    expect(cardsBounds(b, heightsOf(), [])).toBeNull();
  });

  it("nests inside the section the cards sit in, which grows to hold it", () => {
    const b = board(
      { a: card(20, 20), c: card(20, 140) },
      { outer: section(0, 0, 300, 300, "Outer") },
    );
    b.sections.inner = {
      name: "Inner",
      note: "",
      hue: 0,
      ...present(sectionAround(b, heightsOf(), ["a", "c"])),
    };
    expect(dropSection(b, "inner")).toBe(true);
    expect(parentSection(b.sections, "inner")).toBe("outer");
    fitSections(b, heightsOf());
    expect(right(present(b.sections.outer))).toBeGreaterThanOrEqual(
      right(present(b.sections.inner)),
    );
    expect(bottom(present(b.sections.outer))).toBeGreaterThanOrEqual(
      bottom(present(b.sections.inner)),
    );
  });
});

describe("the board colour", () => {
  it("is set by a hue, taken away by null and left alone when the edit does not name it", () => {
    const start = { version: 1, theme: "dark" };
    const coloured = applyConfigEdit(start, { hue: 140 });
    expect(coloured).toEqual({ version: 1, theme: "dark", hue: 140 });
    expect(applyConfigEdit(coloured, { tags: [{ name: "plan", hue: 210 }] }).hue).toBe(140);
    expect(applyConfigEdit(coloured, { hue: null })).toEqual({ version: 1, theme: "dark" });
    expect(applyConfigEdit(null, { hue: 0 }).hue).toBe(0);
  });

  it("reads as a whole hue under 360, and as none when it is not a number", () => {
    expect(boardHue({ hue: 140 })).toBe(140);
    expect(boardHue({ hue: 400.4 })).toBe(40);
    expect(boardHue({ hue: -30 })).toBe(330);
    expect(boardHue({ hue: "140" })).toBeUndefined();
    expect(boardHue({})).toBeUndefined();
    expect(boardHue(null)).toBeUndefined();
  });
});

describe("going back and forward between boards", () => {
  const all = () => true;

  it("goes back and forward like a browser, and a new visit forgets what was ahead", () => {
    let h = visited(EMPTY_HISTORY, "a", "a/b");
    h = visited(h, "a/b", "c");
    expect(h).toEqual({ back: ["a", "a/b"], forward: [] });
    const back = present(stepBack(h, "c", all));
    expect(back).toEqual({ to: "a/b", history: { back: ["a"], forward: ["c"] } });
    const forward = present(stepForward(back.history, "a/b", all));
    expect(forward).toEqual({ to: "c", history: { back: ["a", "a/b"], forward: [] } });
    expect(visited(back.history, "a/b", "d")).toEqual({ back: ["a", "a/b"], forward: [] });
    expect(stepForward(h, "c", all)).toBeNull();
    expect(stepBack(EMPTY_HISTORY, "c", all)).toBeNull();
  });

  it("remembers nothing for the first board or for opening the board that is open", () => {
    expect(visited(EMPTY_HISTORY, null, "a")).toBe(EMPTY_HISTORY);
    expect(visited(EMPTY_HISTORY, "a", "a")).toBe(EMPTY_HISTORY);
  });

  it("keeps a board once, at its latest visit", () => {
    let h = visited(EMPTY_HISTORY, "a", "b");
    h = visited(h, "b", "a");
    h = visited(h, "a", "c");
    expect(h.back).toEqual(["b", "a"]);
  });

  it("skips boards that were deleted, and forgets a deleted board with the boards inside it", () => {
    const h = { back: ["a", "gone", "gone/inner"], forward: ["x"] };
    expect(stepBack(h, "c", (id) => !id.startsWith("gone"))?.to).toBe("a");
    expect(forgetBoard(h, "gone")).toEqual({ back: ["a"], forward: ["x"] });
  });
});

describe("section settings", () => {
  it("reads the layout of a section from the config, with defaults for what is missing or odd", async () => {
    const { intentOf } = await import("./config");
    const config = {
      sections: [
        {
          id: "s1",
          name: "A",
          layout: { view: "list" as const, cardColumns: 2, cardOrder: "title" as const },
        },
        { id: "s2", name: "B", layout: { view: "grid" as never, cardColumns: 0, columns: 20 } },
      ],
    };
    expect(intentOf(config, "s1")).toMatchObject({
      view: "list",
      cardColumns: 2,
      cardOrder: "title",
      arrange: "free",
      columns: 3,
      align: "stretch",
      order: "manual",
    });
    expect(intentOf(config, "s2")).toMatchObject({
      view: "cards",
      cardColumns: null,
      cardOrder: "manual",
      columns: 8,
    });
    expect(intentOf(null, "s9")).toMatchObject({
      view: "cards",
      cardColumns: null,
      cardOrder: "manual",
    });
  });

  it("takes the notes settings a section leaves out from the sections around it and the board, and nothing else", async () => {
    const { intentOf } = await import("./config");
    const config = {
      layout: { view: "compact" as const, cardOrder: "tag" as const, arrange: "row" as const },
      sections: [
        { id: "year", name: "2025", layout: { arrange: "grid" as const, cardColumns: 2 } },
        { id: "month", name: "Jan", parent: "year", layout: { cardOrder: "title" as const } },
        { id: "loop", name: "Loop", parent: "loop" },
      ],
    };
    expect(intentOf(config, "month")).toMatchObject({
      cardOrder: "title",
      cardColumns: 2,
      view: "compact",
      arrange: "free",
    });
    expect(intentOf(config, "year")).toMatchObject({
      arrange: "grid",
      view: "compact",
      cardOrder: "tag",
    });
    expect(intentOf(config, "loop")).toMatchObject({ view: "compact", arrange: "free" });
  });

  it("keeps a section's layout and next when its entry is written again, and sets the default and archive sections", async () => {
    const { applyConfigEdit } = await import("./config");
    const config = applyConfigEdit(
      { sections: [{ id: "s1", name: "A", layout: { view: "list" }, next: "s2" }] },
      { sections: [{ id: "s1", name: "Renamed", hue: 30 }], defaultSection: "s1" },
    );
    expect(config.sections?.[0]).toMatchObject({
      id: "s1",
      name: "Renamed",
      layout: { view: "list" },
      next: "s2",
    });
    expect(config.defaultSection).toBe("s1");
    expect(applyConfigEdit(config, { defaultSection: null, archiveSection: "s1" })).toMatchObject({
      defaultSection: null,
      archiveSection: "s1",
    });
  });

  it("tidies into the asked number of columns, in the asked order, and closes the section around its cards", async () => {
    const { widthForColumns } = await import("./layout");
    const card = (title: string, x: number, y: number) => ({
      x,
      y,
      tags: [],
      title,
      body: "",
      source: "",
    });
    const board: Board = {
      name: "B",
      cards: { a: card("Zebra", 30, 40), b: card("Apple", 30, 200), c: card("Mango", 300, 40) },
      sections: { s: { name: "S", note: "", hue: 0, x: 0, y: 0, w: 900, h: 900 } },
      view: { x: 0, y: 0, zoom: 1 },
      ui: { ...DEFAULT_UI },
    };
    migrateMembership(board, () => 100);
    tidySection(board, () => 100, "s", { cardColumns: 1, cardOrder: "title" });
    expect(board.sections.s?.w).toBe(widthForColumns(1));
    const order = Object.entries(board.cards)
      .sort(([, x], [, y]) => x.y - y.y)
      .map(([, c]) => c.title);
    expect(order).toEqual(["Apple", "Mango", "Zebra"]);
    expect(new Set(Object.values(board.cards).map((c) => c.x)).size).toBe(1);
    expect(board.sections.s?.h).toBeLessThan(500);
  });

  it("tidies in the notes' own order when the section is ordered by hand", async () => {
    const card = (title: string, x: number, y: number, order?: number) => ({
      x,
      y,
      tags: [],
      title,
      body: "",
      source: "",
      ...(order === undefined ? {} : { order }),
    });
    const board: Board = {
      name: "B",
      cards: {
        a: card("First", 30, 400, 1024),
        b: card("Second", 30, 40, 2048),
        c: card("Unordered", 30, 200),
      },
      sections: { s: { name: "S", note: "", hue: 0, x: 0, y: 0, w: 900, h: 900 } },
      view: { x: 0, y: 0, zoom: 1 },
      ui: { ...DEFAULT_UI },
    };
    migrateMembership(board, () => 100);
    tidySection(board, () => 100, "s", { cardColumns: 1, cardOrder: "manual" });
    const order = Object.entries(board.cards)
      .sort(([, x], [, y]) => x.y - y.y)
      .map(([, c]) => c.title);
    expect(order).toEqual(["First", "Second", "Unordered"]);
  });

  it("grows a section around the cards an inner section pushed down", () => {
    const b = board(
      { under: card(PAD, 230), added: card(2000, 2000) },
      {
        outer: section(0, 0, 600, 360, "Outer"),
        inner: section(PAD, SECTION_HEADER, 400, 60, "Inner"),
      },
    );
    placeCard(b, () => 100, "added", "inner");
    expect(membership(b).ofCard.under).toBe("outer");
    expect(bottom(present(b.sections.outer))).toBeGreaterThanOrEqual(
      present(b.cards.under).y + 100 + PAD,
    );
  });

  describe("packing a section after its notes changed height", () => {
    const tall = () =>
      board(
        Object.fromEntries(
          Array.from({ length: 10 }, (_, i) => [
            `c${i}`,
            card(PAD, SECTION_HEADER + i * (250 + 14)),
          ]),
        ),
        { s: section(0, 0, 900, SECTION_HEADER + 10 * 264 + PAD) },
      );
    const rows = (b: Board) => Object.entries(b.cards).sort(([, x], [, y]) => x.y - y.y);
    const overlapping = (b: Board, height: (id: string) => number) => {
      const all = Object.entries(b.cards);
      return all.flatMap(([a, p], i) =>
        all
          .slice(i + 1)
          .filter(
            ([c, q]) =>
              p.x < q.x + CARD_WIDTH &&
              q.x < p.x + CARD_WIDTH &&
              p.y < q.y + height(c) &&
              q.y < p.y + height(a),
          )
          .map(([c]) => `${a}/${c}`),
      );
    };

    it("stacks each column again the normal gap apart, and closes the section around them on both sides", async () => {
      const { widthForColumns } = await import("./layout");
      const b = tall();
      packSection(b, () => 33, "s");
      const ys = rows(b).map(([, c]) => c.y);
      expect(ys.slice(1).map((y, i) => y - present(ys[i]))).toEqual(Array(9).fill(33 + 14));
      expect(ys[0]).toBe(SECTION_HEADER);
      expect(bottom(present(b.sections.s))).toBe(present(ys[9]) + 33 + PAD);
      expect(b.sections.s?.w).toBe(widthForColumns(1));
    });

    it("narrows only as far as its widest column or inner section", async () => {
      const b = board(
        { a: card(PAD, 300), b: card(PAD + CARD_WIDTH + 14, 300) },
        { s: section(0, 0, 1400, 900), inner: section(PAD, SECTION_HEADER, 700, 100, "Inner") },
      );
      packSection(b, () => 33, "s");
      expect(right(present(b.sections.s))).toBe(PAD + 700 + PAD);
      delete b.sections.inner;
      packSection(b, () => 33, "s");
      expect(right(present(b.sections.s))).toBe(PAD + 2 * CARD_WIDTH + 14 + PAD);
    });

    it("keeps every card it holds, however tall they have become", async () => {
      const b = tall();
      packSection(b, () => 33, "s");
      packSection(b, () => 250, "s");
      expect(overlapping(b, () => 250)).toEqual([]);
      expect(Object.keys(b.cards).every((id) => sectionOfCard(b, id) === "s")).toBe(true);
    });

    it("makes room again when the notes grow, without overlapping", async () => {
      const b = tall();
      packSection(b, () => 33, "s");
      const grown = (id: string) => (id === "c3" ? 400 : 250);
      packSection(b, grown, "s");
      expect(overlapping(b, grown)).toEqual([]);
      const ys = rows(b).map(([, c]) => c.y);
      expect(present(ys[4]) - present(ys[3])).toBe(400 + 14);
      expect(bottom(present(b.sections.s))).toBe(present(ys[9]) + 250 + PAD);
    });

    it("keeps the columns and their order, and starts under an inner section", async () => {
      const b = board(
        {
          a: card(PAD, 300),
          b: card(PAD, 600),
          c: card(PAD + CARD_WIDTH + 14, 900),
          d: card(PAD + CARD_WIDTH + 14, 400),
        },
        {
          s: section(0, 0, 900, 1200),
          inner: section(PAD, SECTION_HEADER, CARD_WIDTH, 120, "Inner"),
        },
      );
      packSection(b, () => 40, "s");
      expect([b.cards.a?.y, b.cards.b?.y]).toEqual([
        SECTION_HEADER + 120 + 14,
        SECTION_HEADER + 120 + 14 + 54,
      ]);
      expect([b.cards.d?.y, b.cards.c?.y]).toEqual([SECTION_HEADER, SECTION_HEADER + 54]);
      expect(b.cards.a?.x).toBe(PAD);
      expect(b.cards.c?.x).toBe(PAD + CARD_WIDTH + 14);
    });
  });
});

describe("arranging the sections inside a section", () => {
  const box = (name: string, x: number, y: number, w: number, h: number) => ({
    name,
    note: "",
    hue: 0,
    x,
    y,
    w,
    h,
  });
  const make = (): Board => {
    const b: Board = {
      name: "B",
      cards: {
        c1: { title: "In b", body: "", source: "", tags: [], x: 420, y: 80 },
        own: { title: "Own", body: "", source: "", tags: [], x: 40, y: 700 },
      },
      sections: {
        p: box("P", 0, 0, 1500, 900),
        c: box("Mar", 900, 60, 300, 200),
        a: box("Jan", 30, 60, 300, 150),
        b: box("Feb", 400, 60, 300, 400),
        out: box("Out", 1540, 0, 300, 300),
      },
      view: { x: 0, y: 0, zoom: 1 },
      ui: { ...DEFAULT_UI },
    };
    migrateMembership(b, () => 100);
    return b;
  };
  const h = () => 100;

  it("puts them side by side in a row as placed, stretched to the tallest, with fixed spacing", async () => {
    const { ARRANGE_GAP } = await import("./layout");
    const { PAD, SECTION_HEADER, SECTION_LABEL, GAP } = await import("./geometry");
    const b = make();
    arrangeSection(b, h, "p", { arrange: "row", align: "stretch" });
    const [a, feb, c, p] = [
      present(b.sections.a),
      present(b.sections.b),
      present(b.sections.c),
      present(b.sections.p),
    ];
    const top = SECTION_HEADER + SECTION_LABEL;
    expect([a.x, feb.x, c.x]).toEqual([
      PAD,
      PAD + a.w + ARRANGE_GAP.x,
      PAD + a.w + feb.w + 2 * ARRANGE_GAP.x,
    ]);
    expect([a.y, feb.y, c.y]).toEqual([top, top, top]);
    expect(new Set([a.h, feb.h, c.h]).size).toBe(1);
    expect(present(b.cards.c1).x - feb.x).toBe(20);
    expect(b.cards.own?.y).toBe(top + a.h + GAP);
    expect(p.w).toBe(c.x + c.w + PAD);
    expect(p.h).toBe(present(b.cards.own).y + 100 + PAD);
    const once = JSON.stringify(b);
    arrangeSection(b, h, "p", { arrange: "row", align: "stretch" });
    expect(JSON.stringify(b)).toBe(once);
  });

  it("lays out a grid by name with rows as tall as their tallest and columns as wide as their widest", async () => {
    const { ARRANGE_GAP } = await import("./layout");
    const b = make();
    arrangeSection(b, h, "p", { arrange: "grid", columns: 2, align: "stretch", order: "name" });
    const [a, feb, c] = [present(b.sections.a), present(b.sections.b), present(b.sections.c)];
    expect(feb.y).toBe(a.y);
    expect(a.x).toBe(feb.x + feb.w + ARRANGE_GAP.x);
    expect(c.x).toBe(feb.x);
    expect(c.y).toBe(feb.y + feb.h + ARRANGE_GAP.y);
    expect(a.h).toBe(feb.h);
    expect(c.w).toBe(feb.w);
  });

  it("keeps sizes without stretch, follows the listed order in a column, and leaves a free section alone", async () => {
    const b = make();
    const before = JSON.stringify(b);
    arrangeSection(b, h, "p", { arrange: "free" });
    expect(JSON.stringify(b)).toBe(before);
    arrangeSection(b, h, "p", {
      arrange: "column",
      align: "start",
      order: "listed",
      listed: ["c", "a", "b"],
    });
    const [a, feb, c] = [present(b.sections.a), present(b.sections.b), present(b.sections.c)];
    expect([c.h, a.h, feb.h]).toEqual([200, 150, 400]);
    expect(c.y).toBeLessThan(a.y);
    expect(a.y).toBeLessThan(feb.y);
    expect(new Set([a.x, feb.x, c.x]).size).toBe(1);
  });

  it("moves a neighbour aside when the arranged section has to grow", async () => {
    const b = make();
    present(b.sections.p).w = 700;
    present(b.sections.out).x = 740;
    present(b.sections.c).x = 380;
    present(b.sections.c).y = 500;
    arrangeSection(b, h, "p", { arrange: "row", align: "start" });
    expect(b.sections.out?.x).toBeGreaterThanOrEqual(
      present(b.sections.p).x + present(b.sections.p).w,
    );
  });
});
