import { overlaps, type Rect } from "./geometry";

export type Point = { readonly x: number; readonly y: number };

export type Size = { readonly width: number; readonly height: number };

export type View = { readonly x: number; readonly y: number; readonly zoom: number };

export const DEFAULT_VIEW: View = { x: 0, y: 0, zoom: 1 };
export const MIN_ZOOM = 0.04;
export const MAX_ZOOM = 2.5;
export const ZOOM_IN = 1.25;
export const ZOOM_OUT = 0.8;
export const WHEEL_ZOOM_RATE = 0.01;
export const FIT_MARGIN = 120;
export const FIT_MAX_ZOOM = 1;

const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export function sameView(a: View, b: View): boolean {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}

export const FARTHEST_OFFSET = 1e7;

export function opened(view: View): View {
  const usable =
    [view.x, view.y, view.zoom].every(Number.isFinite) &&
    view.zoom > 0 &&
    Math.abs(view.x) <= FARTHEST_OFFSET &&
    Math.abs(view.y) <= FARTHEST_OFFSET;
  return usable ? { ...view, zoom: clampZoom(view.zoom) } : DEFAULT_VIEW;
}

export function inSight(view: View, bounds: Rect | null, viewport: Size): View {
  if (bounds === null || viewport.width <= 0 || viewport.height <= 0) {
    return view;
  }
  const corner = toWorld(view, { x: 0, y: 0 });
  const seen = {
    ...corner,
    width: viewport.width / view.zoom,
    height: viewport.height / view.zoom,
  };
  return overlaps(seen, bounds) ? view : DEFAULT_VIEW;
}

export function toWorld(view: View, at: Point): Point {
  return { x: (at.x - view.x) / view.zoom, y: (at.y - view.y) / view.zoom };
}

export function panBy(view: View, dx: number, dy: number): View {
  return { ...view, x: view.x + dx, y: view.y + dy };
}

export function zoomAt(view: View, at: Point, factor: number): View {
  const zoom = clampZoom(view.zoom * factor);
  const ratio = zoom / view.zoom;
  return { zoom, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio };
}

export function centreOf(viewport: Size): Point {
  return { x: viewport.width / 2, y: viewport.height / 2 };
}

export function actualSize(view: View, viewport: Size): View {
  return zoomAt(view, centreOf(viewport), 1 / view.zoom);
}

export function fitView(bounds: Rect, viewport: Size): View {
  const zoom = Math.max(
    MIN_ZOOM,
    Math.min(
      FIT_MAX_ZOOM,
      (viewport.width - FIT_MARGIN) / bounds.width,
      (viewport.height - FIT_MARGIN) / bounds.height,
    ),
  );
  return {
    zoom,
    x: viewport.width / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: viewport.height / 2 - (bounds.y + bounds.height / 2) * zoom,
  };
}

export function wheelZoomFactor(deltaY: number): number {
  return Math.exp(-deltaY * WHEEL_ZOOM_RATE);
}

const GLIDE_CURVE = { x1: 0.2, y1: 0.7, x2: 0.2, y2: 1 } as const;
const CURVE_STEPS = 24;

function bezier(a: number, b: number, t: number): number {
  const u = 1 - t;
  return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
}

export function glideShare(progress: number): number {
  if (progress <= 0) {
    return 0;
  }
  if (progress >= 1) {
    return 1;
  }
  let low = 0;
  let high = 1;
  for (let step = 0; step < CURVE_STEPS; step += 1) {
    const middle = (low + high) / 2;
    if (bezier(GLIDE_CURVE.x1, GLIDE_CURVE.x2, middle) < progress) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return bezier(GLIDE_CURVE.y1, GLIDE_CURVE.y2, (low + high) / 2);
}

export function between(from: View, to: View, share: number): View {
  return {
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
    zoom: from.zoom + (to.zoom - from.zoom) * share,
  };
}
