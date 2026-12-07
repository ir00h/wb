import { describe, expect, it } from "vitest";
import { escapeText } from "./escape";

const alone = { before: "", after: "", cell: false, label: false };
const escaped = (words: string, where = alone) => escapeText(words, where);

describe("escaping words for Markdown", () => {
  it("escapes what would otherwise start a block or a mark", () => {
    expect(escaped("# not a heading")).toBe("\\# not a heading");
    expect(escaped("- not a list")).toBe("\\- not a list");
    expect(escaped("1. not a list")).toBe("1\\. not a list");
    expect(escaped("*not em*")).toBe("\\*not em\\*");
    expect(escaped("a `tick`")).toBe("a \\`tick\\`");
    expect(escaped("<b>tag</b>")).toBe("\\<b>tag\\</b>");
    expect(escaped("[a](b)")).toBe("\\[a](b)");
  });

  it("leaves alone what reads as words", () => {
    expect(escaped("#tag, snake_case, a * b, [x] and 5 > 3")).toBe(
      "#tag, snake_case, a * b, [x] and 5 > 3",
    );
    expect(escaped("a price of $5 and $10")).toBe("a price of $5 and $10");
  });

  it("knows where the words sit: mid-line, in a cell, in a link", () => {
    expect(escaped("# mid-line", { ...alone, before: "x" })).toBe("# mid-line");
    expect(escaped("a | b", { ...alone, cell: true })).toBe("a \\| b");
    expect(escaped("a ] b", { ...alone, label: true })).toBe("a \\] b");
  });
});
