import { beforeEach, describe, expect, it } from "vitest";
import { backend } from "../bridge";
import type { OutsideChange } from "../domain/types";
import { normalizeBoard } from "../domain/types";
import { open, updateCard } from "./actions";
import { openBoard, redo, saveNow, undo } from "./session";
import { useApp } from "./store";
import {
  closeVersions,
  makeHead,
  openVersions,
  saveMerge,
  startMerge,
  stepVersions,
  versionsShown,
} from "./versions";

const note = "n1";
let board = "";
const card = () => {
  const found = useApp.getState().board?.cards[note];
  if (!found) throw new Error("the note is not on the board");
  return found;
};
const view = () => {
  const shown = versionsShown(useApp.getState());
  if (!shown) throw new Error("no versions are shown");
  return shown;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function session(body: string) {
  updateCard(note, { body });
  await saveNow();
  await backend.sealNote(board, note);
}

let boards = 0;
beforeEach(async () => {
  board = await backend.createBoard(null, `Versions ${++boards}`);
  await backend.saveBoard(
    board,
    normalizeBoard({
      name: "Versions",
      cards: {
        n1: { x: 0, y: 0, tags: [], title: "Plan", body: "", source: "" },
        n2: { x: 0, y: 300, tags: [], title: "Other", body: "", source: "" },
      },
    } as never),
  );
  useApp.setState({ versions: null });
  await openBoard(board);
  await session("first");
  await session("second");
  open({ type: "card", id: note });
});

describe("the versions of the open note", () => {
  it("are read at the head and stepped through without changing the note", async () => {
    await openVersions();
    expect(view().history.versions.map((version) => version.v)).toEqual(["v1", "v2"]);
    expect([view().shown, view().content?.body]).toEqual(["v2", "second"]);
    expect(stepVersions(1)).toBe(false);
    expect(stepVersions(-1)).toBe(true);
    await settle();
    expect([view().shown, view().content?.body]).toEqual(["v1", "first"]);
    expect(card().body).toBe("second");
    open({ type: "card", id: "n2" });
    expect(versionsShown(useApp.getState())).toBeNull();
  });

  it("make a version the head as one undo step that moves the head back", async () => {
    await openVersions();
    stepVersions(-1);
    await settle();
    expect(await makeHead()).toBe(true);
    expect(card().body).toBe("first");
    expect((await backend.noteHistory(board, note)).head).toBe("v1");
    expect(view().shown).toBe("v1");

    undo();
    expect(card().body).toBe("second");
    await saveNow();
    let history = await backend.noteHistory(board, note);
    expect([history.head, history.versions.length]).toEqual(["v2", 2]);
    redo();
    await saveNow();
    history = await backend.noteHistory(board, note);
    expect([card().body, history.head, history.versions.length]).toEqual(["first", "v1", 2]);
    closeVersions();
  });

  it("merge a branch into the head as a version with two parents", async () => {
    await backend.setHead(board, note, "v1");
    useApp.setState((state) => {
      const found = state.board?.cards[note];
      if (found) found.body = "first";
    });
    await session("first, another take");
    await openVersions();
    expect(view().history.versions.map((version) => [version.v, version.parents])).toEqual([
      ["v1", []],
      ["v2", ["v1"]],
      ["v3", ["v1"]],
    ]);
    stepVersions(-1);
    await settle();
    await startMerge();
    const draft = view().merging;
    if (!draft) throw new Error("no merge draft");
    expect([draft.a, draft.b, draft.base, draft.conflicts]).toEqual(["v3", "v2", "v1", 1]);
    expect(await saveMerge(draft.text)).toBe(false);
    expect(view().error).toMatch(/conflict/);

    expect(await saveMerge("# Plan\n\nsecond, and another take\n")).toBe(true);
    expect(card().body).toBe("second, and another take");
    const history = await backend.noteHistory(board, note);
    expect([history.head, history.versions[3]?.parents]).toEqual(["v4", ["v3", "v2"]]);
    expect([view().shown, view().merging]).toEqual(["v4", null]);
    undo();
    await saveNow();
    expect([card().body, (await backend.noteHistory(board, note)).head]).toEqual([
      "first, another take",
      "v3",
    ]);
  });
});

function theirs(id: string, body: string): OutsideChange {
  return { type: "updated", id, title: "Plan", body, tags: [], source: "" };
}

async function openTwoNotes(name: string): Promise<string> {
  const board = await backend.createBoard(null, name);
  await backend.saveBoard(
    board,
    normalizeBoard({
      name,
      cards: {
        n1: { x: 0, y: 0, tags: [], title: "Plan", body: "saved", source: "" },
        n2: { x: 0, y: 300, tags: [], title: "Plan", body: "saved", source: "" },
      },
    } as never),
  );
  await openBoard(board);
  return board;
}

function outside(board: string, changes: OutsideChange[]): void {
  if (!window.__whiteboard) throw new Error("the stand-in backend has no test hooks");
  window.__whiteboard.notesChanged(board, changes);
}

const bodyOf = (id: string) => useApp.getState().board?.cards[id]?.body;

describe("a change from outside", () => {
  it("leaves text typed and not yet saved in its note, and follows the notes not written in", async () => {
    const board = await openTwoNotes("Typed while changed");
    updateCard("n1", { body: "typed here" });
    outside(board, [theirs("n1", "written outside"), theirs("n2", "also outside")]);
    await settle();
    expect(bodyOf("n1")).toBe("typed here");
    expect(bodyOf("n2")).toBe("also outside");
    await saveNow();
    expect((await backend.loadBoard(board)).cards.n1?.body).toBe("typed here");
  });

  it("is followed once what was typed is saved", async () => {
    const board = await openTwoNotes("Saved, then changed");
    updateCard("n1", { body: "typed here" });
    await saveNow();
    outside(board, [theirs("n1", "written outside")]);
    await settle();
    expect(bodyOf("n1")).toBe("written outside");
  });

  it("does not take away a note that holds text typed and not yet saved", async () => {
    const board = await openTwoNotes("Typed while removed");
    updateCard("n1", { body: "typed here" });
    outside(board, [{ type: "removed", id: "n1" }]);
    await settle();
    expect(useApp.getState().board?.cards.n1?.deleted).toBeFalsy();
    expect(bodyOf("n1")).toBe("typed here");
  });
});
