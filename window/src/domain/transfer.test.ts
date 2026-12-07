import { describe, expect, it } from "vitest";
import { decodeRefs, decodeSection, encodeRefs, linkTo } from "./transfer";

describe("the payload notes carry", () => {
  it("names notes by board and id, and nothing more", () => {
    const text = encodeRefs([
      { board: "welcome", id: "c1", title: "not carried" } as never,
      { board: "projects/web", id: "n2" },
    ]);
    expect(JSON.parse(text)).toEqual([
      { board: "welcome", id: "c1" },
      { board: "projects/web", id: "n2" },
    ]);
    expect(decodeRefs(text)).toEqual([
      { board: "welcome", id: "c1" },
      { board: "projects/web", id: "n2" },
    ]);
  });

  it("reads nothing from what this app did not write", () => {
    for (const text of [
      null,
      "",
      "plain words",
      "{}",
      "[]",
      '[{"board":"welcome"}]',
      '[{"board":"Welcome!","id":"c1"}]',
      '[{"board":"welcome","id":"c 1"}]',
      '[{"board":"a","id":"b"},3]',
    ])
      expect(decodeRefs(text), String(text)).toBeNull();
  });

  it("reads a section dragged in the outline", () => {
    expect(decodeSection('{"board":"welcome","id":"s1"}')).toEqual({ board: "welcome", id: "s1" });
    expect(decodeSection("nonsense")).toBeNull();
  });

  it("links to a note as a note on that board writes it", () => {
    expect(linkTo({ board: "welcome", id: "c1" }, "welcome")).toBe("[[c1]]");
    expect(linkTo({ board: "projects/web", id: "n2" }, "welcome")).toBe("[[projects/web#n2]]");
  });
});
