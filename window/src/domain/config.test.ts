import { describe, expect, it } from "vitest";
import type { BoardConfig, ConfigEdit } from "./config";
import { applyConfigEdit } from "./config";
import shared from "./fixtures/config-edits.json";
import { effectiveIntent, expired, patchLayout, REQUEST_TTL_MS, readIntent } from "./intent";

const fixtures: { name: string; before: BoardConfig; edit: ConfigEdit; after: BoardConfig }[] =
  shared as never;

describe("config edits, the same as the backend", () => {
  it.each(fixtures.map((fixture) => [fixture.name, fixture] as const))(
    "%s",
    (_, { before, edit, after }) => {
      expect(applyConfigEdit(before, edit)).toEqual(after);
    },
  );

  it("has the fixtures", () => {
    expect(fixtures.length).toBeGreaterThan(5);
  });
});

describe("layouts", () => {
  it("reads only what it understands", () => {
    expect(
      readIntent({ arrange: "spiral", columns: 12, cardColumns: 0, view: "list", gap: 3 }),
    ).toEqual({ columns: 8, view: "list" });
    expect(readIntent(null)).toEqual({});
  });

  it("fills in the defaults and takes only the notes settings from around", () => {
    const intent = effectiveIntent({ arrange: "grid" }, [
      { cardColumns: 2 },
      { cardColumns: 3, view: "compact", align: "start" },
    ]);
    expect(intent).toEqual({
      arrange: "grid",
      columns: 3,
      order: "manual",
      align: "stretch",
      view: "compact",
      cardColumns: 2,
      cardOrder: "manual",
    });
  });

  it("sets, clears and leaves keys, and an empty layout is none", () => {
    expect(patchLayout({ arrange: "row", view: "list" }, { arrange: null, columns: 2 })).toEqual({
      view: "list",
      columns: 2,
    });
    expect(patchLayout({ view: "list" }, { view: null })).toBeUndefined();
    expect(patchLayout(undefined, {})).toBeUndefined();
  });

  it("lets a request wait a day", () => {
    expect(expired({ at: 1000 }, 1000 + REQUEST_TTL_MS)).toBe(false);
    expect(expired({ at: 1000 }, 1001 + REQUEST_TTL_MS)).toBe(true);
  });
});
