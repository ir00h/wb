import type { List, Root } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import { NOTE_REMARK } from "./noteMarkdown";
import { preserveBlocks } from "./preserve";

function present<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

const read = (text: string) => {
  const processor = unified().use(remarkParse).use(NOTE_REMARK);
  return processor.runSync(processor.parse(text)) as Root;
};
const lists = (tree: { children: unknown[] }) =>
  tree.children.filter((node): node is List => (node as List).type === "list");

describe("the note dialect", () => {
  it("reads two lists of a kind that touch as one tight list", () => {
    const [list, ...rest] = lists(read("- a\n\n* b\n- c"));
    expect(rest).toEqual([]);
    expect(list?.children).toHaveLength(3);
    expect(list?.spread).toBe(false);
    expect(lists(read("1. a\n\n1) b"))).toHaveLength(1);
  });

  it("keeps lists of different kinds, and lists with something between, apart", () => {
    expect(lists(read("- a\n\n* [ ] task"))).toHaveLength(2);
    expect(lists(read("- a\n\n1. one"))).toHaveLength(2);
    expect(lists(read("- a\n\nWords.\n\n* b"))).toHaveLength(2);
  });

  it("joins lists inside an item too", () => {
    const [outer] = lists(read("- x\n  - a\n\n  * b"));
    expect(lists(present(outer).children[0] as never)).toHaveLength(1);
  });
});

describe("a list kept as written beside one written afresh", () => {
  it("is stored as the editor wrote it when the two would read as one list", () => {
    const original = "- a\n\nb\n\n* c\n\n- [ ] task";
    const baseline = "- a\n\nb\n\n- c\n\n* [ ] task";
    const written = "- a\n- b\n- c\n\n* [ ] task";
    expect(preserveBlocks(original, baseline, written)).toBe(written);
  });
});
