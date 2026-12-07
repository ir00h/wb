import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import { markdownFixtures } from "./fixtures/markdown";
import { canonical, MARKDOWN_STYLE, pairUp, preserveBlocks, splitBlocks } from "./preserve";

function present<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

const restyled = (text: string) =>
  String(
    unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(remarkMath)
      .use(remarkStringify, MARKDOWN_STYLE)
      .processSync(text),
  ).replace(/\n$/, "");

const fixtures = markdownFixtures;

describe("keeping the Markdown as written", () => {
  const original =
    "Some *words* and __strong__ ones.\n\n\n* one\n* two\n\n***\n\nLast   paragraph\nwith a break.\n";

  it("gives back the original when nothing changed, whatever style the editor writes in", () => {
    const baseline = restyled(original);
    expect(baseline).not.toBe(original);
    expect(preserveBlocks(original, baseline, baseline)).toBe(original);
  });

  it("writes only the block that changed, keeping the space around it", () => {
    const baseline = restyled(original);
    const written = baseline.replace("Last", "Final");
    expect(preserveBlocks(original, baseline, written)).toBe(
      "Some *words* and __strong__ ones.\n\n\n* one\n* two\n\n***\n\nFinal   paragraph\nwith a break.\n",
    );
  });

  it("adds a new block and drops a removed one without touching the others", () => {
    const baseline = restyled(original);
    const added = baseline.replace("---\n\n", "---\n\nA new one.\n\n");
    expect(preserveBlocks(original, baseline, added)).toBe(
      "Some *words* and __strong__ ones.\n\n\n* one\n* two\n\n***\n\nA new one.\n\nLast   paragraph\nwith a break.\n",
    );
    const removed = baseline.replace("---\n\n", "");
    expect(preserveBlocks(original, baseline, removed)).toBe(
      "Some *words* and __strong__ ones.\n\n\n* one\n* two\n\nLast   paragraph\nwith a break.\n",
    );
  });

  it("rewrites one item of a list, in the list's own marker", () => {
    const text = "Tasks:\n\n* [ ] first\n* [ ] second   thing\n* [x] third\n";
    const baseline = restyled(text);
    const written = baseline.replace("- [ ] first", "- [x] first");
    expect(preserveBlocks(text, baseline, written)).toBe(
      "Tasks:\n\n* [x] first\n* [ ] second   thing\n* [x] third\n",
    );
    const more = baseline.replace("- [x] third", "- [x] third\n- [ ] fourth");
    expect(preserveBlocks(text, baseline, more)).toBe(
      "Tasks:\n\n* [ ] first\n* [ ] second   thing\n* [x] third\n* [ ] fourth\n",
    );
    const ordered = "1) a\n2) b\n";
    expect(preserveBlocks(ordered, restyled(ordered), restyled(ordered).replace("b", "B"))).toBe(
      "1) a\n2) B\n",
    );
  });

  it("keeps what the editor never saw, even when everything else changed", () => {
    const text = "Read [the docs][d].\n\n[d]: https://example.com\n\nMore.";
    const baseline = "Read [the docs](https://example.com).\n\nMore.";
    expect(preserveBlocks(text, baseline, baseline)).toBe(text);
    expect(preserveBlocks(text, baseline, baseline.replace("More.", "Less."))).toBe(
      "Read [the docs][d].\n\n[d]: https://example.com\n\nLess.",
    );
  });

  it("keeps a group the editor split as it was, as long as all of it comes back unchanged", () => {
    const text = "Intro.\n\n<details>\n<summary>More</summary>\nHidden.\n</details>\n\nOutro.";
    const baseline =
      "Intro.\n\n<details>\n<summary>More</summary>\n\nHidden.\n</details>\n\nOutro.";
    expect(splitBlocks(baseline).spans.length).toBe(5);
    expect(preserveBlocks(text, baseline, baseline.replace("Outro.", "The end."))).toBe(
      "Intro.\n\n<details>\n<summary>More</summary>\nHidden.\n</details>\n\nThe end.",
    );
  });

  it("gives back every fixture unchanged, and changes only the block edited in it", () => {
    expect(Object.keys(fixtures).length).toBeGreaterThan(2);
    for (const [name, text] of Object.entries(fixtures)) {
      const baseline = restyled(text);
      expect(preserveBlocks(text, baseline, baseline), name).toBe(text);
      const blocks = splitBlocks(baseline).spans;
      const first = blocks.find((span) => span.node.type === "paragraph");
      if (!first) continue;
      const written = `${baseline.slice(0, first.start)}Edited.${baseline.slice(first.end)}`;
      const merged = preserveBlocks(text, baseline, written);
      expect(merged, name).toContain("Edited.");
      const original = splitBlocks(text).spans;
      const at = original.findIndex((span) => span.node.type === "paragraph");
      expect(merged.endsWith(text.slice(present(original[at]).end)), name).toBe(true);
    }
  });

  it("says two pieces of Markdown are the same when only their style differs", () => {
    expect(canonical("* a\n* b")).toBe(canonical("- a\n- b"));
    expect(canonical("__x__")).toBe(canonical("**x**"));
    expect(canonical("a")).not.toBe(canonical("b"));
  });

  it("pairs equal elements in order", () => {
    expect(pairUp([1, 2, 3, 4], [1, 3, 4, 5], (a, b) => a === b)).toEqual([
      [0, 0],
      [2, 1],
      [3, 2],
    ]);
    expect(pairUp([], [1], (a, b) => a === b)).toEqual([]);
  });
});
