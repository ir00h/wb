import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import { board } from "../domain/boards.fixture";

const shell = vi.hoisted(() => ({ snapshot: null as unknown, sent: [] as unknown[] }));

vi.mock("../bridge/desktop", () => ({
  runsInDesktopShell: () => true,
  listen: () => () => undefined,
  call: (kind: string, args: { op?: unknown }) => {
    if (kind === "openBoard") {
      return Promise.resolve({ kind: "replied", reply: shell.snapshot });
    }
    if (kind === "apply") {
      shell.sent.push(args.op);
    }
    return Promise.resolve({ kind: "failed", failure: { kind: "io", message: "not here" } });
  },
}));

const { input, start, useWindow, VIEW_SAVE_PAUSE_MS } = await import("./store");

const SAVED: BoardSnapshot = { ...board([], []), view: { x: -300, y: 40, zoom: 0.5 } };
const NONE = { meta: false, ctrl: false, alt: false, shift: false };

describe("the saved view", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    shell.snapshot = SAVED;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens the board where it was left and saves the view once it rests", async () => {
    await start();
    expect(useWindow.getState().input.view).toEqual({ x: -300, y: 40, zoom: 0.5 });
    await vi.advanceTimersByTimeAsync(VIEW_SAVE_PAUSE_MS * 2);
    expect(shell.sent).toEqual([]);

    for (const dx of [10, 20, 30]) {
      input({ type: "scrolled", at: { x: 0, y: 0 }, dx, dy: 0, mods: NONE, target: "empty" });
      await vi.advanceTimersByTimeAsync(VIEW_SAVE_PAUSE_MS / 2);
    }
    expect(shell.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(VIEW_SAVE_PAUSE_MS);
    expect(shell.sent).toEqual([{ type: "saveView", view: { x: -360, y: 40, zoom: 0.5 } }]);

    input({ type: "scrolled", at: { x: 0, y: 0 }, dx: -5, dy: 0, mods: NONE, target: "empty" });
    input({ type: "scrolled", at: { x: 0, y: 0 }, dx: 5, dy: 0, mods: NONE, target: "empty" });
    await vi.advanceTimersByTimeAsync(VIEW_SAVE_PAUSE_MS * 2);
    expect(shell.sent).toHaveLength(1);
  });
});
