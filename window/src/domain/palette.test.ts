import { describe, expect, it } from "vitest";
import type { Recent } from "./palette";
import {
  boardPath,
  boardTree,
  excerptOf,
  findActions,
  findBoards,
  findNotes,
  findSections,
  initials,
  marked,
  noteDoc,
  queryWords,
  textScore,
  withRecent,
  wordScore,
} from "./palette";

function present<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

describe("matching words", () => {
  it("splits a query into lower-case words", () => {
    expect(queryWords("  Retry   QUEUE ")).toEqual(["retry", "queue"]);
    expect(queryWords("   ")).toEqual([]);
  });

  it("ranks a match at the start over one at a word over one inside a word", () => {
    expect(wordScore("retry queue", "retry")).toBe(3);
    expect(wordScore("the retry queue", "retry")).toBe(2);
    expect(wordScore("backretry", "retry")).toBe(1);
    expect(wordScore("backretry retry", "retry")).toBe(2);
    expect(wordScore("queue", "retry")).toBe(0);
  });

  it("needs every word, in any order, and favours the words as typed", () => {
    expect(textScore("retry queue design", ["queue", "retry"])).toBe(5);
    expect(textScore("retry queue design", ["retry", "queue"])).toBe(7);
    expect(textScore("retry design", ["retry", "queue"])).toBe(0);
  });
});

describe("finding notes", () => {
  const docs = [
    noteDoc(
      "n1",
      "Retry queue",
      "Builds the **queue** for retries.\nSecond line about backoff.",
      ["plan"],
      ["Plans"],
    ),
    noteDoc(
      "n2",
      "Backoff",
      "Exponential backoff, capped at a minute, for the retry queue.",
      ["question"],
      ["Plans", "In review"],
      30,
    ),
    noteDoc("n3", "Groceries", "Milk and eggs.", ["branch/retry-x"], []),
    noteDoc("n4", "Queue length", "How long may it grow?", [], []),
  ];

  it("finds nothing for an empty query", () => {
    expect(findNotes(docs, " ")).toEqual([]);
  });

  it("puts a title match before a tag match before a match in the text", () => {
    expect(findNotes(docs, "retry").map((hit) => hit.doc.id)).toEqual(["n1", "n3", "n2"]);
  });

  it("needs every word somewhere in the note", () => {
    expect(findNotes(docs, "queue backoff").map((hit) => hit.doc.id)).toEqual(["n2", "n1"]);
    expect(findNotes(docs, "queue milk")).toEqual([]);
  });

  it("matches the section path and the tags", () => {
    expect(findNotes(docs, "review").map((hit) => hit.doc.id)).toEqual(["n2"]);
    expect(findNotes(docs, "question").map((hit) => hit.doc.id)).toEqual(["n2"]);
  });

  it("gives an excerpt only when the words are not all in the title", () => {
    const [title, body] = [
      present(findNotes(docs, "retry")[0]),
      present(findNotes(docs, "capped")[0]),
    ];
    expect(title.excerpt).toBeNull();
    expect(body.excerpt).toBe("Exponential backoff, capped at a minute, for the retry queue.");
  });

  it("keeps the colour of the note", () => {
    expect(findNotes(docs, "backoff")[0]?.doc.hue).toBe(30);
  });
});

describe("excerpts", () => {
  it("takes the line holding most of the words, as plain words", () => {
    expect(
      excerptOf("# Title\n- [ ] a **bold** retry\n- retry and queue", ["retry", "queue"]),
    ).toBe("retry and queue");
    expect(excerptOf("See [the docs](https://x.y) on retry", ["retry"])).toBe(
      "See the docs on retry",
    );
  });

  it("cuts a long line around the first word, at spaces", () => {
    const long = `${"word ".repeat(40)}needle ${"more ".repeat(40)}`.trim();
    const cut = present(excerptOf(long, ["needle"], 60));
    expect(cut.startsWith("…")).toBe(true);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut).toContain("needle");
    expect(cut.length).toBeLessThanOrEqual(62);
  });

  it("says null when no line holds the words", () => {
    expect(excerptOf("nothing here", ["absent"])).toBeNull();
  });

  it("marks the words found, without regard to case", () => {
    expect(marked("The Retry queue", ["retry"])).toEqual([
      { text: "The ", hit: false },
      { text: "Retry", hit: true },
      { text: " queue", hit: false },
    ]);
    expect(marked("a.b", ["."])).toEqual([
      { text: "a", hit: false },
      { text: ".", hit: true },
      { text: "b", hit: false },
    ]);
  });
});

describe("sections, boards and actions", () => {
  it("finds sections by name first, then by the path around them", () => {
    const sections = [
      { id: "s1", name: "Plans", path: [], note: "", hue: 0 },
      { id: "s2", name: "In review", path: ["Plans"], note: "Waiting for me", hue: 30 },
    ];
    expect(findSections(sections, "plans").map((hit) => hit.section.id)).toEqual(["s1", "s2"]);
    expect(findSections(sections, "waiting").map((hit) => hit.section.id)).toEqual(["s2"]);
  });

  const boards = [
    { id: "lumen", name: "Lumen" },
    { id: "lumen-ideas", name: "Lumen ideas" },
    { id: "lumen/svg", name: "AI draws SVG" },
    { id: "lumen/svg/deep", name: "Deep" },
    { id: "orphan/child", name: "Orphan child" },
  ];

  it("lays boards out as a tree, each followed by the boards inside it", () => {
    expect(boardTree(boards).map(({ board, depth }) => `${depth}:${board.id}`)).toEqual([
      "0:lumen",
      "1:lumen/svg",
      "2:lumen/svg/deep",
      "0:lumen-ideas",
      "0:orphan/child",
    ]);
  });

  it("names the boards a board sits in", () => {
    expect(boardPath(boards, "lumen/svg/deep")).toEqual(["Lumen", "AI draws SVG"]);
    expect(boardPath(boards, "orphan/child")).toEqual(["orphan"]);
  });

  it("finds boards by name, then by the boards around them", () => {
    expect(findBoards(boards, "lumen").map((hit) => hit.board.id)).toEqual([
      "lumen",
      "lumen-ideas",
      "lumen/svg",
      "lumen/svg/deep",
    ]);
    expect(findBoards(boards, "svg")[0]?.path).toEqual(["Lumen"]);
  });

  it("gives a tile two letters", () => {
    expect(initials("Lumen ideas")).toBe("LI");
    expect(initials("acme-core")).toBe("AC");
    expect(initials("Lumen")).toBe("LU");
    expect(initials("  ")).toBe("··");
  });

  it("finds actions by title and other names, in their own order when nothing is typed", () => {
    const actions = [
      { title: "New card", keywords: "add" },
      { title: "Fit everything", keywords: "zoom view" },
      { title: "New section", keywords: "group" },
    ];
    expect(findActions(actions, "").map((a) => a.title)).toEqual([
      "New card",
      "Fit everything",
      "New section",
    ]);
    expect(findActions(actions, "new").map((a) => a.title)).toEqual(["New card", "New section"]);
    expect(findActions(actions, "zoom").map((a) => a.title)).toEqual(["Fit everything"]);
  });
});

describe("recents", () => {
  it("puts the latest first, once, and keeps a few", () => {
    let list: Recent[] = [];
    for (const id of ["a", "b", "c", "a"]) list = withRecent(list, { type: "board", id }, 3);
    expect(list).toEqual([
      { type: "board", id: "a" },
      { type: "board", id: "c" },
      { type: "board", id: "b" },
    ]);
    list = withRecent(list, { type: "note", board: "a", id: "n1", title: "One" }, 3);
    expect(list.map((item) => item.type)).toEqual(["note", "board", "board"]);
  });
});
