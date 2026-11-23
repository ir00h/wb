import { describe, expect, it } from "vitest";
import { parseFailure } from "./desktop";

describe("parseFailure", () => {
  it("reads the kind of the core's error, its sentence, and the note and the file it names", () => {
    const rejection = {
      error: { type: "boardNotFound", board: "kitchen" },
      message: "there is no board `kitchen` in this workspace",
    };
    expect(parseFailure("openBoard", rejection)).toEqual({
      kind: "boardNotFound",
      message: "there is no board `kitchen` in this workspace",
      note: null,
      path: null,
    });
    const gone = { error: { type: "noteNotFound", note: "n3peas1" }, message: "no note `n3peas1`" };
    expect(parseFailure("apply", gone)).toEqual({
      kind: "noteNotFound",
      message: "no note `n3peas1`",
      note: "n3peas1",
      path: null,
    });
  });

  it("keeps the path of the file the core could not read", () => {
    const rejection = {
      error: { type: "malformed", path: "/boards/garden/board.config.json", message: "line 1" },
      message: "`/boards/garden/board.config.json` cannot be read as written: line 1",
    };
    expect(parseFailure("openBoard", rejection).path).toBe("/boards/garden/board.config.json");
  });

  it("turns anything else into a call the app did not understand", () => {
    expect(parseFailure("apply", "the IPC channel closed")).toEqual({
      kind: "badCall",
      message: "the app answered apply in a form the window does not know: the IPC channel closed",
      note: null,
      path: null,
    });
    expect(parseFailure("apply", { error: { type: "eaten" }, message: "x" }).kind).toBe("badCall");
    expect(parseFailure("apply", { error: { type: "busy" } }).kind).toBe("badCall");
    expect(parseFailure("apply", { error: "busy", message: "x" }).kind).toBe("badCall");
  });

  it("keeps the shell's sentence when the kind of the error is one the window does not know", () => {
    const rejection = {
      error: { type: "soilTooWet", board: "garden" },
      message: "the soil of `garden` is too wet to plant",
    };
    expect(parseFailure("apply", rejection)).toEqual({
      kind: "badCall",
      message: "the soil of `garden` is too wet to plant",
      note: null,
      path: null,
    });
  });
});
