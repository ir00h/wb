import { describe, expect, it } from "vitest";
import { ERROR_TYPES } from "../bindings/Calls";
import { noteId } from "./boards.fixture";
import { beginEditing, type EditSession, stepEdit } from "./editSession";
import { CAUSES, sentenceOf, unreadableSentence } from "./notices";
import { saveStateOf, saveWords } from "./saving";
import { placeTip } from "./tooltip";

describe("notices", () => {
  it("say every refusal and failure of the core in a sentence without a path or a code", () => {
    for (const kind of ERROR_TYPES) {
      const sentence = sentenceOf({ kind: "notSaved", error: kind });
      expect(sentence).toMatch(/^Your change was not saved\. [A-Z].*\.$/);
      expect(CAUSES[kind]).not.toMatch(/[`/\\]|\d|[a-z][A-Z]/);
    }
  });

  it("name the file of a board that cannot be read, not its path", () => {
    const sentence = unreadableSentence(
      "`/tmp/run-1/workspace/garden/board.config.json` cannot be read as written: expected value at line 1 column 3",
    );
    expect(sentence).toContain("board.config.json cannot be read");
    expect(sentence).not.toMatch(/\/|line 1|column/);
    expect(unreadableSentence("the folder is gone")).toContain(
      "A file of this board cannot be read",
    );
  });
});

const plants = noteId("n1");
const seeds = noteId("n2");

const typedIn = (note = plants): EditSession =>
  stepEdit(beginEditing(note, "Tomatoes."), { type: "typed", draft: "Tomatoes, basil." }).session;

describe("the save state", () => {
  it("is saved with nothing pending, saving while a change waits or is sent", () => {
    expect(saveStateOf([])).toEqual({ kind: "saved" });
    expect(saveStateOf([beginEditing(plants, "Tomatoes.")])).toEqual({ kind: "saved" });
    const dirty = typedIn();
    expect(saveStateOf([dirty])).toEqual({ kind: "saving" });
    expect(saveStateOf([stepEdit(dirty, { type: "saveDue" }).session])).toEqual({ kind: "saving" });
  });

  it("says a failure until a save of that note is applied", () => {
    const sent = stepEdit(typedIn(), { type: "saveDue" }).session;
    const failed = stepEdit(sent, { type: "failed", error: "busy" }).session;
    expect(saveStateOf([failed])).toEqual({ kind: "failed", error: "busy" });
    const resent = stepEdit(failed, { type: "saveDue" }).session;
    expect(saveStateOf([resent])).toEqual({ kind: "failed", error: "busy" });
    const applied = stepEdit(resent, { type: "applied", body: "Tomatoes, basil." }).session;
    expect(saveStateOf([applied])).toEqual({ kind: "saved" });
    expect(saveWords({ kind: "failed", error: "busy" }).tip).toBe(
      "Not saved. Another program is changing the note right now. Try again in a moment.",
    );
  });

  it("says a conflict on any card before anything else", () => {
    const sent = stepEdit(typedIn(), { type: "saveDue" }).session;
    const clash = stepEdit(sent, { type: "conflict", current: "Potatoes." });
    expect(clash.effects).toContainEqual({ type: "notice", notice: { kind: "conflict" } });
    const failed = stepEdit(stepEdit(typedIn(seeds), { type: "saveDue" }).session, {
      type: "failed",
      error: "io",
    }).session;
    expect(saveStateOf([failed, clash.session, typedIn()])).toEqual({ kind: "conflict" });
    const taken = stepEdit(clash.session, { type: "takeTheirs" }).session;
    expect(saveStateOf([taken])).toEqual({ kind: "saved" });
  });
});

describe("a tooltip", () => {
  const room = { width: 1440, height: 900 };

  it("sits above or below its button with a gap of 8, inside the window", () => {
    const button = { x: 1300, y: 840, width: 30, height: 30 };
    expect(placeTip(button, { width: 120, height: 26 }, "above", "centre", room)).toEqual({
      x: 1255,
      y: 806,
    });
    expect(placeTip(button, { width: 200, height: 26 }, "above", "end", room)).toEqual({
      x: 1130,
      y: 806,
    });
    const top = { x: 1396, y: 10, width: 28, height: 28 };
    expect(placeTip(top, { width: 160, height: 26 }, "above", "centre", room)).toEqual({
      x: 1272,
      y: 46,
    });
  });
});
