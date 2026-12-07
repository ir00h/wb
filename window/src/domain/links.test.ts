import { describe, expect, it } from "vitest";
import { completeLink, linkBeingTyped } from "./editing";
import { isShown, passesFilter, tagChoices, tagUse, withFilterTags } from "./filter";
import {
  backlinkIds,
  isBoardId,
  isWellFormed,
  linkChoices,
  linksTo,
  parseLinks,
  renderLink,
} from "./links";
import type { Card } from "./types";
import { normalizeBoard } from "./types";

function present<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

const targets = (body: string): string[] =>
  parseLinks(body).map(
    (l) =>
      `${l.board === null ? "" : `${l.board}#`}${l.id}${l.label === null ? "" : `|${l.label}`}`,
  );

const card = (more: Partial<Card> = {}): Card => ({
  x: 0,
  y: 0,
  tags: [],
  title: "",
  body: "",
  source: "",
  ...more,
});

describe("links, as crates/core/src/links.rs reads them", () => {
  it("reads the three forms with and without a label", () => {
    const body =
      "Builds on [[n2]]. See [[acme-webapp/research#k81x2a|the load test]] and [[n3|that]], [[other#n4]].";
    expect(targets(body)).toEqual([
      "n2",
      "acme-webapp/research#k81x2a|the load test",
      "n3|that",
      "other#n4",
    ]);
    const first = present(parseLinks(body)[0]);
    expect(body.slice(first.start, first.end)).toBe("[[n2]]");
    expect(parseLinks(body).every(isWellFormed)).toBe(true);
  });

  it("ignores code spans and fenced blocks", () => {
    const body =
      "Real [[a1]] and `[[not1]]` and ``code with ` [[not2]]``.\n\n```rust\nlet x = [[not3]];\n```\n\n~~~~\n[[not4]]\n~~~\n~~~~\nAfter [[b2]].\n    ```\nstill [[c3]]";
    expect(targets(body)).toEqual(["a1", "b2", "c3"]);
  });

  it("handles an unclosed backtick or fence", () => {
    expect(targets("a ` [[x1]]")).toEqual(["x1"]);
    expect(targets("```\n[[x1]]")).toEqual([]);
    expect(targets("`a\n\n[[x1]]` b")).toEqual(["x1"]);
  });

  it("copes with odd brackets and bad targets", () => {
    expect(targets("[[[x1]]] [[ ]] [[a\nb]] [[y2")).toEqual(["x1"]);
    const bad = parseLinks("[[My note title]] [[UPPER#x]] [[ok#]]");
    expect(bad).toHaveLength(3);
    expect(bad.some(isWellFormed)).toBe(false);
    expect(isWellFormed(present(parseLinks("[[ spaced | label ]]")[0]))).toBe(true);
  });

  it("writes a link back the way it reads", () => {
    expect(renderLink({ board: "other", id: "n2", label: "two" })).toBe("[[other#n2|two]]");
    expect(renderLink({ board: null, id: "n3", label: null })).toBe("[[n3]]");
  });

  it("follows the folder rule for board ids", () => {
    expect(isBoardId("acme-webapp/research")).toBe(true);
    expect(["Acme", "a//b", "", "../x"].some(isBoardId)).toBe(false);
  });
});

describe("links on a board", () => {
  it("knows which notes link to a note, on this board or naming it from another", () => {
    expect(linksTo("See [[n2]].", "b", "b", "n2")).toBe(true);
    expect(linksTo("See [[b#n2|it]].", "a", "b", "n2")).toBe(true);
    expect(linksTo("See [[n2]].", "a", "b", "n2")).toBe(false);
    expect(linksTo("See `[[n2]]` and [[n22]].", "b", "b", "n2")).toBe(false);
    const b = normalizeBoard({
      cards: {
        n1: card({ body: "[[n2]]" }),
        n2: card({ body: "[[n2]]" }),
        n3: card({ body: "[[n2]]", deleted: true }),
        n4: card({ body: "[[here#n2]]" }),
      },
    });
    expect(backlinkIds(b, "here", "n2")).toEqual(["n1", "n4"]);
  });

  it("offers the notes of the board by title while a link is written", () => {
    const b = normalizeBoard({
      cards: {
        n1: card({ title: "Retry queue" }),
        n2: card({ title: "Queue length" }),
        n3: card({ body: "A sticky about queues" }),
        n4: card({ title: "Gone", deleted: true }),
      },
    });
    expect(linkChoices(b.cards, "queue", "n9").map((c) => c.id)).toEqual(["n2", "n3", "n1"]);
    expect(linkChoices(b.cards, "", "n1").map((c) => c.label)).toEqual([
      "A sticky about queues",
      "Queue length",
    ]);
    expect(linkChoices(b.cards, "N2", "n9").map((c) => c.id)).toEqual(["n2"]);
  });

  it("sees a link being typed, and writes the chosen one in its place", () => {
    expect(linkBeingTyped("See [[ret", 9)).toEqual({ start: 4, query: "ret" });
    expect(linkBeingTyped("See [[", 6)).toEqual({ start: 4, query: "" });
    expect(linkBeingTyped("See [[n2]] and", 14)).toBeNull();
    expect(linkBeingTyped("See [[n2|la", 11)).toBeNull();
    expect(linkBeingTyped("`code [[x", 9)).toBeNull();
    expect(linkBeingTyped("[[x\nnext", 8)).toBeNull();
    const text = "See [[ret]] now";
    expect(completeLink(text, { start: 4, query: "ret" }, 9, "n1")).toEqual({
      from: 4,
      to: 11,
      insert: "[[n1]]",
      select: [10, 10],
    });
    expect(completeLink("See [[re", { start: 4, query: "re" }, 8, "n1")).toEqual({
      from: 4,
      to: 8,
      insert: "[[n1]]",
      select: [10, 10],
    });
  });
});

describe("the tag filter", () => {
  it("passes a card only when it carries every picked tag, and combines with the search", () => {
    const c = card({ title: "Retry", tags: ["plan", "branch/x"] });
    expect(passesFilter(c, [])).toBe(true);
    expect(passesFilter(c, ["plan", "branch/x"])).toBe(true);
    expect(passesFilter(c, ["plan", "review"])).toBe(false);
    expect(isShown(c, "retry", ["plan"])).toBe(true);
    expect(isShown(c, "nothing", ["plan"])).toBe(false);
    expect(isShown(c, "retry", ["review"])).toBe(false);
  });

  it("gives a card made while filtering the filter tags", () => {
    expect(withFilterTags(["idea"], ["branch/x", "idea"])).toEqual(["idea", "branch/x"]);
  });

  it("offers the tags in use, the coloured ones and the picked ones, grouped by namespace", () => {
    const use = tagUse([
      card({ tags: ["plan", "branch/b"] }),
      card({ tags: ["plan", "branch/a", "auth"] }),
      card({ tags: ["gone"], deleted: true }),
    ]);
    expect(Object.fromEntries(use)).toEqual({ plan: 2, "branch/b": 1, "branch/a": 1, auth: 1 });
    const groups = tagChoices(
      use,
      [
        { name: "review", hue: 30 },
        { name: "plan", hue: 210 },
      ],
      ["plan", "branch/old"],
    );
    expect(
      groups.map((g) => [
        g.namespace,
        g.tags.map(
          (t) =>
            `${t.name}:${t.count}${t.picked ? "*" : ""}${t.hue === undefined ? "" : `@${t.hue}`}`,
        ),
      ]),
    ).toEqual([
      [null, ["plan:2*@210", "auth:1", "review:0@30"]],
      ["branch", ["branch/a:1", "branch/b:1", "branch/old:0*"]],
    ]);
    expect(tagChoices(use, [], [], "#BRANCH/A").flatMap((g) => g.tags.map((t) => t.name))).toEqual([
      "branch/a",
    ]);
  });

  it("is remembered with the board, and a hand-edited one is cleaned up", () => {
    expect(normalizeBoard({}).ui.filter).toEqual([]);
    expect(normalizeBoard({ ui: { filter: ["Plan", 3, "plan"] } as never }).ui.filter).toEqual([
      "plan",
    ]);
    expect(normalizeBoard({ ui: { filter: "plan" } as never }).ui.filter).toEqual([]);
  });
});
