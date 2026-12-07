import type { Rect } from "../domain/geometry";
import { boardBounds, cardRect, cardsBounds, centre } from "../domain/geometry";
import { heightOf } from "../state/heights";
import { currentBoard, useApp } from "../state/store";
import { getView, setView } from "../state/view";

export const MIN_ZOOM = 0.04;
export const MAX_ZOOM = 2.5;

let canvas: HTMLElement | null = null;

export function setCanvasElement(element: HTMLElement | null): void {
  canvas = element;
}

export function canvasBox(): DOMRect {
  return (
    canvas?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight)
  );
}

export function toWorld(clientX: number, clientY: number): { x: number; y: number } {
  const view = getView();
  const box = canvasBox();
  return {
    x: (clientX - box.left - view.x) / view.zoom,
    y: (clientY - box.top - view.y) / view.zoom,
  };
}

export function viewCentre(): { x: number; y: number } {
  const box = canvasBox();
  return toWorld(box.left + box.width / 2, box.top + box.height / 2);
}

export function zoomAt(clientX: number, clientY: number, factor: number): void {
  const view = getView();
  const box = canvasBox();
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));
  const [px, py] = [clientX - box.left, clientY - box.top];
  setView({
    zoom,
    x: px - (px - view.x) * (zoom / view.zoom),
    y: py - (py - view.y) * (zoom / view.zoom),
  });
}

export function zoomBy(factor: number): void {
  const box = canvasBox();
  zoomAt(box.left + box.width / 2, box.top + box.height / 2, factor);
}

const TOOLS_LEFT = 64;

function show(rect: Rect, maxZoom: number, margin: number): void {
  const box = canvasBox();
  const width = box.width - TOOLS_LEFT;
  const zoom = Math.max(
    MIN_ZOOM,
    Math.min(maxZoom, (width - margin) / rect.w, (box.height - margin) / rect.h),
  );
  const c = centre(rect);
  animateNextMove();
  setView({ zoom, x: TOOLS_LEFT + width / 2 - c.x * zoom, y: box.height / 2 - c.y * zoom });
}

export function fitAll(): void {
  const bounds = boardBounds(currentBoard(), heightOf);
  if (bounds) show(bounds, 1, 120);
}

export function fitSelection(): boolean {
  const { selected, open } = useApp.getState();
  const board = currentBoard();
  const rect =
    cardsBounds(board, heightOf, selected) ??
    (open?.type === "section" ? board.sections[open.id] : undefined);
  if (!rect) return false;
  show(rect, 1, 120);
  return true;
}

export function zoomToActualSize(): void {
  zoomBy(1 / getView().zoom);
}

export function goTo(item: { type: "card" | "section"; id: string }): void {
  const board = currentBoard();
  const card = item.type === "card" ? board.cards[item.id] : undefined;
  if (card)
    show(cardRect(card, heightOf(item.id)), Math.max(0.85, Math.min(1.1, getView().zoom)), 60);
  const section = item.type === "section" ? board.sections[item.id] : undefined;
  if (section) show(section, 1, 100);
}

export function reveal(cardId: string): void {
  const board = currentBoard();
  const card = board.cards[cardId];
  if (!card) return;
  const box = canvasBox();
  const view = getView();
  const rect = cardRect(card, heightOf(cardId));
  const [left, top] = [rect.x * view.zoom + view.x, rect.y * view.zoom + view.y];
  const [right, bottom] = [left + rect.w * view.zoom, top + rect.h * view.zoom];
  const margin = 24;
  let [dx, dy] = [0, 0];
  if (right > box.width - margin) dx = box.width - margin - right;
  if (left + dx < margin) dx = margin - left;
  if (bottom > box.height - margin) dy = box.height - margin - bottom;
  if (top + dy < margin) dy = margin - top;
  if (!dx && !dy) return;
  animateNextMove();
  setView({ ...view, x: view.x + dx, y: view.y + dy });
}

function animateNextMove(): void {
  canvas?.classList.add("gliding");
  window.setTimeout(() => canvas?.classList.remove("gliding"), 420);
}
