import { describe, expect, it } from "vitest";
import { between, glideShare } from "./view";

describe("a glide", () => {
  it("starts at the view it leaves and ends at the view it goes to", () => {
    expect(glideShare(0)).toBeCloseTo(0, 6);
    expect(glideShare(1)).toBeCloseTo(1, 6);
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
