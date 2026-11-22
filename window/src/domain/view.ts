import type { Rect } from "./layout";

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
