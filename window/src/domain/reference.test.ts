import { describe, expect, it } from "vitest";
import type { NoteReference } from "./reference";
import { referencesText, referenceText, shellQuote } from "./reference";

const note: NoteReference = {
  board: "whiteboard",
  boardName: "whiteboard",
  id: "nua2y8z",
  title: "Feature request: put notes into a stack",
  section: "Inbox",
  tags: ["spec", "branch/wb-cli"],
  file: "/srv/boards/garden/plant-list-nua2y8z.md",
};

describe("the text a note is dragged out as", () => {
  it("names the note, where it is and how to read it", () => {
    expect(referenceText(note)).toBe(
      [
        "Whiteboard note: Feature request: put notes into a stack",
        "- id: whiteboard#nua2y8z",
        "- board: whiteboard",
        "- section: Inbox",
        "- tags: spec, branch/wb-cli",
        "- file: /srv/boards/garden/plant-list-nua2y8z.md",
        "- read it with: wb note show 'whiteboard#nua2y8z'",
      ].join("\n"),
    );
  });

  it("leaves out the section, the tags and the file when there are none", () => {
    const text = referenceText({ ...note, section: "", tags: [], file: null });
    expect(text).not.toMatch(/- (section|tags|file):/);
    expect(text.split("\n")).toHaveLength(4);
  });

  it("gives the board's name and its folder path in the id", () => {
    const text = referenceText({ ...note, board: "clients/acme", boardName: "Acme research" });
    expect(text).toContain("- id: clients/acme#nua2y8z\n- board: Acme research\n");
    expect(text).toContain("wb note show 'clients/acme#nua2y8z'");
  });

  it("names the workspace only when it is not the one wb opens by itself", () => {
    expect(referenceText(note)).not.toContain("--workspace");
    expect(referenceText({ ...note, workspace: "/tmp/other place" })).toContain(
      "- read it with: wb --workspace '/tmp/other place' note show 'whiteboard#nua2y8z'",
    );
  });

  it("cannot be broken by odd characters in a title, a name, a section, a tag or a path", () => {
    const odd = {
      ...note,
      board: "it's #1\nboard",
      boardName: "A\nB",
      title: "Line one\nLine two # 'quoted'",
      section: "Plans\r\n/ Done",
      tags: ["a\nb"],
      workspace: "/tmp/we'ird\nplace",
    };
    const lines = referenceText(odd).split("\n");
    expect(lines).toHaveLength(7);
    expect(lines.every((line, i) => i === 0 || line.startsWith("- "))).toBe(true);
    expect(lines[0]).toBe("Whiteboard note: Line one Line two # 'quoted'");
    expect(referenceText({ ...note, file: "/tmp/a\nb.md" })).not.toContain("- file:");
  });

  it("quotes for a shell so the id arrives as written", () => {
    expect(shellQuote("whiteboard#nua2y8z")).toBe("'whiteboard#nua2y8z'");
    expect(shellQuote("it's #1 board#n1")).toBe(`'it'\\''s #1 board#n1'`);
    expect(shellQuote('a b$HOME `x` "y"#n1')).toBe(`'a b$HOME \`x\` "y"#n1'`);
    expect(shellQuote("two\nlines it's\\#n1")).toBe(`$'two\\nlines it\\'s\\\\#n1'`);
  });

  it("gives one block per note", () => {
    const text = referencesText([note, { ...note, id: "b" }, { ...note, id: "c" }]);
    expect(text.split("\n\n")).toHaveLength(3);
    expect(text.match(/^Whiteboard note:/gm)).toHaveLength(3);
  });
});
