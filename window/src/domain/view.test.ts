import { describe, expect, it } from "vitest";
import { between, DEFAULT_VIEW, glideShare, inSight } from "./view";

describe("a glide", () => {
  it("starts at the view it leaves and ends exactly at the view it goes to", () => {
    expect(glideShare(0)).toBe(0);
    expect(glideShare(1)).toBe(1);
    const to = { x: 90, y: 272.5, zoom: 0.83 };
    expect(between({ x: 0, y: 0, zoom: 1 }, to, glideShare(1))).toEqual(to);
  });

  it("covers most of the way early and never turns back", () => {
    const shares = Array.from({ length: 101 }, (_, index) => glideShare(index / 100));
    expect(shares.every((share, index) => index === 0 || share >= (shares[index - 1] ?? 0))).toBe(
      true,
    );
    expect(glideShare(0.25)).toBeGreaterThan(0.5);
  });

  it("moves offset and zoom by the same share", () => {
    expect(between({ x: 0, y: 10, zoom: 0.04 }, { x: 100, y: -10, zoom: 1 }, 0.5)).toEqual({
      x: 50,
      y: 0,
      zoom: 0.52,
    });
  });
});

describe("a saved view", () => {
  const board = { x: 40, y: 44, width: 900, height: 600 };
  const window = { width: 1200, height: 800 };

  it("opens as saved while some of the board is in sight", () => {
    const view = { x: -800, y: -400, zoom: 1 };
    expect(inSight(view, board, window)).toEqual(view);
  });

  it("opens at the start when no card or section is in sight", () => {
    expect(inSight({ x: 10_000_000, y: 0, zoom: 1 }, board, window)).toEqual(DEFAULT_VIEW);
    expect(inSight({ x: -5000, y: -5000, zoom: 0.5 }, board, window)).toEqual(DEFAULT_VIEW);
  });

  it("opens as saved on a board with nothing on it", () => {
    const view = { x: 10_000_000, y: 0, zoom: 1 };
    expect(inSight(view, null, window)).toEqual(view);
  });
});
