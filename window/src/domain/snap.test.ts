import { describe, expect, it } from "vitest";
import { snapMove, snapResize } from "./snap";

const box = (x: number, y: number, w = 100, h = 50) => ({ x, y, w, h });

describe("snapping a moved box", () => {
  it("pulls an edge onto a near edge of another box, each axis on its own", () => {
    const snap = snapMove(box(4, 300), [box(0, 0)], 6);
    expect(snap).toMatchObject({ dx: -4, dy: 0 });
    expect(snap.guides).toEqual([
      { axis: "x", at: 0, from: 0, to: 350 },
      { axis: "x", at: 100, from: 0, to: 350 },
    ]);
  });

  it("lines a left edge up with a right edge, and a top with a top", () => {
    const snap = snapMove(box(103, 2), [box(0, 0)], 6);
    expect(snap).toMatchObject({ dx: -3, dy: -2 });
    expect(snap.guides).toContainEqual({ axis: "x", at: 100, from: 0, to: 50 });
    expect(snap.guides).toContainEqual({ axis: "y", at: 0, from: 0, to: 200 });
  });

  it("pulls a middle onto a middle, and never an edge onto a middle", () => {
    expect(snapMove(box(123, 300, 60), [box(100, 0)], 6).dx).toBe(-3);
    expect(snapMove(box(152, 300, 300), [box(100, 0)], 6)).toEqual({
      dx: 0,
      dy: 300 - 300,
      guides: [],
    });
  });

  it("takes the nearest line and leaves a box alone that is near nothing", () => {
    expect(snapMove(box(5, 300), [box(0, 0), box(3, 100)], 6).dx).toBe(-2);
    expect(snapMove(box(7, 300), [box(0, 0)], 6)).toEqual({ dx: 0, dy: 0, guides: [] });
    expect(snapMove(box(7, 300), [], 6)).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  it("shows the guide of a box that is aligned already", () => {
    expect(snapMove(box(0, 300), [box(0, 0, 40)], 6)).toEqual({
      dx: 0,
      dy: 0,
      guides: [{ axis: "x", at: 0, from: 0, to: 350 }],
    });
  });
});

describe("snapping a resized box", () => {
  const min = { w: 80, h: 40 };

  it("pulls only the dragged edges", () => {
    const { rect, guides } = snapResize(
      box(0, 100, 197, 53),
      "se",
      [box(300, 0, 100, 150), box(0, 0, 200, 20)],
      6,
      min,
    );
    expect(rect).toEqual({ x: 0, y: 100, w: 200, h: 50 });
    expect(guides).toEqual([
      { axis: "x", at: 200, from: 0, to: 150 },
      { axis: "y", at: 150, from: 0, to: 400 },
    ]);
  });

  it("keeps the far edge in place when the near one snaps", () => {
    expect(snapResize(box(52, 100, 148, 50), "w", [box(50, 0)], 6, min).rect).toEqual({
      x: 50,
      y: 100,
      w: 150,
      h: 50,
    });
  });

  it("does not snap below the smallest or above the largest size", () => {
    expect(snapResize(box(0, 100, 82, 50), "e", [box(78, 0, 10)], 6, min).rect.w).toBe(82);
    expect(snapResize(box(0, 100, 198, 50), "e", [box(200, 0)], 6, min, { w: 199 }).rect.w).toBe(
      198,
    );
  });
});
