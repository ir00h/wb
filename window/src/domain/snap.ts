import type { Rect } from "./geometry";
import { bottom, right } from "./geometry";

export interface Guide {
  axis: "x" | "y";
  at: number;
  from: number;
  to: number;
}

type Axis = Guide["axis"];
type LineKind = "start" | "middle" | "end";

const SAME = 0.01;

const ALL: readonly LineKind[] = ["start", "middle", "end"];

function lineOf(rect: Rect, axis: Axis, kind: LineKind): number {
  const [start, size] = axis === "x" ? [rect.x, rect.w] : [rect.y, rect.h];
  return kind === "start" ? start : kind === "end" ? start + size : start + size / 2;
}

function targetsOf(other: Rect, axis: Axis, kind: LineKind): number[] {
  return kind === "middle"
    ? [lineOf(other, axis, "middle")]
    : [lineOf(other, axis, "start"), lineOf(other, axis, "end")];
}

function offsetFor(
  rect: Rect,
  others: readonly Rect[],
  axis: Axis,
  kinds: readonly LineKind[],
  distance: number,
): number {
  let best = 0;
  let bestGap = Infinity;
  for (const kind of kinds) {
    const line = lineOf(rect, axis, kind);
    for (const other of others) {
      for (const target of targetsOf(other, axis, kind)) {
        const gap = Math.abs(target - line);
        if (gap <= distance && gap < bestGap) [best, bestGap] = [target - line, gap];
      }
    }
  }
  return best;
}

function guidesFor(
  rect: Rect,
  others: readonly Rect[],
  axis: Axis,
  kinds: readonly LineKind[],
): Guide[] {
  const across = (r: Rect): [number, number] => (axis === "x" ? [r.y, bottom(r)] : [r.x, right(r)]);
  const found = new Map<LineKind, Guide>();
  for (const kind of kinds) {
    const at = lineOf(rect, axis, kind);
    const on = others.filter((other) =>
      targetsOf(other, axis, kind).some((target) => Math.abs(target - at) < SAME),
    );
    if (!on.length) continue;
    const spans = [rect, ...on].map(across);
    found.set(kind, {
      axis,
      at,
      from: Math.min(...spans.map(([from]) => from)),
      to: Math.max(...spans.map(([, to]) => to)),
    });
  }
  if (found.has("start") && found.has("end")) found.delete("middle");
  return [...found.values()];
}

export function snapMove(
  moving: Rect,
  others: readonly Rect[],
  distance: number,
): { dx: number; dy: number; guides: Guide[] } {
  const dx = offsetFor(moving, others, "x", ALL, distance);
  const dy = offsetFor(moving, others, "y", ALL, distance);
  const at = { ...moving, x: moving.x + dx, y: moving.y + dy };
  return {
    dx,
    dy,
    guides: [...guidesFor(at, others, "x", ALL), ...guidesFor(at, others, "y", ALL)],
  };
}

export function snapResize(
  rect: Rect,
  edges: string,
  others: readonly Rect[],
  distance: number,
  min: { w: number; h: number },
  max: { w: number } = { w: Infinity },
): { rect: Rect; guides: Guide[] } {
  const next = { ...rect };
  const pulled: [Axis, "start" | "end"][] = [];
  const pull = (axis: Axis, kind: "start" | "end") => {
    const by = offsetFor(next, others, axis, [kind], distance);
    const [at, size] = axis === "x" ? (["x", "w"] as const) : (["y", "h"] as const);
    const grown = kind === "end" ? next[size] + by : next[size] - by;
    if (grown < min[size] || (size === "w" && grown > max.w)) return;
    if (kind === "start") next[at] += by;
    next[size] = grown;
    pulled.push([axis, kind]);
  };
  if (edges.includes("w")) pull("x", "start");
  if (edges.includes("e")) pull("x", "end");
  if (edges.includes("n")) pull("y", "start");
  if (edges.includes("s")) pull("y", "end");
  return {
    rect: next,
    guides: pulled.flatMap(([axis, kind]) => guidesFor(next, others, axis, [kind])),
  };
}
