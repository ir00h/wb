import { describe, expect, it } from "vitest";
import type { NoteHistory } from "./types";
import {
  authorWords,
  contentText,
  hasConflicts,
  parseContentText,
  stepVersion,
  tipsOf,
} from "./versions";

const version = (v: string, parents: string[]) => ({
  id: `id-${v}`,
  v,
  parents,
  hash: v,
  at: 0,
  author: "app",
  sealed: true,
});
const branched: NoteHistory = {
  head: "v4",
  created: 0,
  versions: [
    version("v1", []),
    version("v2", ["v1"]),
    version("v3", ["v2"]),
    version("v4", ["v1"]),
  ],
};

describe("a note history in the window", () => {
  it("steps through the versions in the order they were made, across branches", () => {
    expect(stepVersion(branched, "v3", 1)).toBe("v4");
    expect(stepVersion(branched, "v1", -1)).toBeNull();
    expect(stepVersion(branched, "v9", 1)).toBeNull();
  });

  it("finds the tips of its branches, and one after a merge", () => {
    expect(tipsOf(branched).map((tip) => tip.v)).toEqual(["v3", "v4"]);
    const merged = { ...branched, versions: [...branched.versions, version("v5", ["v4", "v3"])] };
    expect(tipsOf(merged).map((tip) => tip.v)).toEqual(["v5"]);
  });

  it("names who made a version", () => {
    expect(["app", "wb", "outside", "agent:claude"].map(authorWords)).toEqual([
      "you, in the app",
      "wb",
      "another program",
      "agent claude",
    ]);
  });

  it("tells a merge with a conflict still marked", () => {
    expect(hasConflicts("a\n<<<<<<< v2\nx\n=======\ny\n>>>>>>> v3\n")).toBe(true);
    expect(hasConflicts("a\n=======\n")).toBe(false);
  });

  it("writes and reads a version as the core keeps it", () => {
    const note = { title: "Plan", body: "one\n\ntwo", tags: ["plan", "auth"], source: "agent" };
    expect(contentText(note)).toBe(
      "---\ntags: [plan, auth]\nsource: agent\n---\n\n# Plan\n\none\n\ntwo\n",
    );
    expect(parseContentText(contentText(note))).toEqual(note);
    expect(parseContentText("just words\n")).toEqual({
      title: "",
      body: "just words",
      tags: [],
      source: "",
    });
  });
});
