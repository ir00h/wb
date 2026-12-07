import { describe, expect, it } from "vitest";
import { keyCaps, middleTruncate, place, pointBox, splitTip } from "./floating";

const view = { w: 1000, h: 800 };
const button = { left: 100, top: 10, right: 160, bottom: 40 };

describe("placing a floating box", () => {
  it("goes under its anchor, lined up as asked", () => {
    expect(place({ w: 200, h: 100 }, button, "below", "start", view)).toEqual({
      left: 100,
      top: 46,
      side: "below",
    });
    expect(place({ w: 200, h: 100 }, button, "below", "end", view)).toEqual({
      left: 8,
      top: 46,
      side: "below",
    });
    expect(place({ w: 40, h: 20 }, button, "below", "center", view).left).toBe(110);
  });

  it("flips to the other side when it does not fit and the other side has more room", () => {
    const low = { left: 100, top: 760, right: 160, bottom: 790 };
    expect(place({ w: 200, h: 300 }, low, "below", "start", view)).toEqual({
      left: 100,
      top: 454,
      side: "above",
    });
    const nearRight = { left: 950, top: 300, right: 980, bottom: 330 };
    expect(place({ w: 120, h: 20 }, nearRight, "right", "center", view).side).toBe("left");
  });

  it("stays where asked when neither side fits better, and shifts inside the window", () => {
    const placed = place({ w: 300, h: 900 }, button, "below", "start", view);
    expect(placed.side).toBe("below");
    expect(placed.top).toBe(8);
    expect(place({ w: 300, h: 50 }, pointBox(950, 100), "below", "start", view, 2).left).toBe(692);
  });
});

describe("key-caps", () => {
  it("cuts a shortcut into one cap per key", () => {
    expect(keyCaps("⇧⌘Z")).toEqual(["⇧", "⌘", "Z"]);
    expect(keyCaps("⌥⌘\\")).toEqual(["⌥", "⌘", "\\"]);
    expect(keyCaps("⌘k")).toEqual(["⌘", "K"]);
    expect(keyCaps("↑ ↓")).toEqual(["↑", "↓"]);
    expect(keyCaps("Esc")).toEqual(["Esc"]);
    expect(keyCaps("⌫")).toEqual(["⌫"]);
    expect(keyCaps("⇧1")).toEqual(["⇧", "1"]);
  });

  it("takes the shortcut off the end of a tooltip", () => {
    expect(splitTip("Undo  ⌘Z")).toEqual({ label: "Undo", keys: "⌘Z" });
    expect(splitTip("Sticky note — or double-click empty space  T")).toEqual({
      label: "Sticky note — or double-click empty space",
      keys: "T",
    });
    expect(splitTip("Close  Esc")).toEqual({ label: "Close", keys: "Esc" });
    expect(splitTip("Every change is saved")).toEqual({
      label: "Every change is saved",
      keys: null,
    });
  });

  it("cuts a long path in the middle", () => {
    expect(middleTruncate("/srv/someone/Documents/Whiteboard", 20)).toBe("/srv/some…Whiteboard");
    expect(middleTruncate("short", 20)).toBe("short");
  });
});
