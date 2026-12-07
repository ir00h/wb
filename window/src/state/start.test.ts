import { afterEach, describe, expect, it, vi } from "vitest";
import { backend } from "../bridge";
import { openBoard, start } from "./session";
import { useApp } from "./store";

describe("the board the window opens first", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is the one the shell names, and otherwise the one open last", async () => {
    await backend.createBoard(null, "Garden");
    const named = await backend.createBoard(null, "Kitchen");
    const last = await backend.createBoard(null, "Shed");
    await openBoard(last);

    vi.spyOn(backend, "namedBoard").mockResolvedValue(named);
    await start();
    expect(useApp.getState().boardId).toBe(named);

    vi.spyOn(backend, "namedBoard").mockResolvedValue(null);
    await openBoard(last);
    await start();
    expect(useApp.getState().boardId).toBe(last);
  });
});
