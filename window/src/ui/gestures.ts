import type { DragEvent as ReactDragEvent, PointerEvent as ReactPointerEvent } from "react";
import { useRef, useState } from "react";
import { dropTargets, resolveDrop } from "../domain/drop";
import type { Rect } from "../domain/geometry";
import { CARD_WIDTH, cardRect } from "../domain/geometry";
import { contentsOf, MIN_SECTION } from "../domain/layout";
import type { Node } from "../domain/placement";
import { stacksOf } from "../domain/stacks";
import {
  dropped,
  duplicateCards,
  select,
  setPositions,
  updateCard,
  updateSection,
} from "../state/actions";
import { heightOf } from "../state/heights";
import { finishStep, gesture as layoutPause, settle } from "../state/session";
import { currentBoard, useApp } from "../state/store";
import { getView, setView } from "../state/view";
import { draggedFromCard, prepare, startDrag } from "./dragOut";
import { heldNow, modifiersOf, onHeld, setHeld } from "./input";
import type { Intent, Target } from "./presses";
import { intentOfPress } from "./presses";
import { showGuides, snapDrag, snapEdges } from "./snapping";

type Point = { x: number; y: number };

type Gesture =
  | { kind: "pan"; view: Point }
  | { kind: "cards"; cards: Record<string, Point>; copy?: boolean }
  | { kind: "section"; id: string; cards: Record<string, Point>; sections: Record<string, Point> }
  | {
      kind: "resize-section";
      id: string;
      edge: string;
      rect: Rect;
      inside: { cards: string[]; sections: string[] };
    }
  | { kind: "resize-card"; id: string; width: number }
  | { kind: "box"; already: string[] };

const START_DISTANCE = 4;
const MIN_CARD_WIDTH = 120;
const MAX_CARD_WIDTH = 1600;
const NOT_DRAGGABLE = "button, a, input, textarea, select, [data-no-drag]";

const positions = (ids: string[], of: Record<string, Point>): Record<string, Point> =>
  Object.fromEntries(
    ids.flatMap((id) => {
      const p = of[id];
      return p ? [[id, { x: p.x, y: p.y }]] : [];
    }),
  );

const panFrom = (): Gesture => ({ kind: "pan", view: { x: getView().x, y: getView().y } });

function targetOf(element: HTMLElement): Target {
  if (element.closest(NOT_DRAGGABLE)) return "control";
  if (element.closest("[data-card-resize]")) return "card-resize";
  const card = element.closest<HTMLElement>("[data-card]");
  if (card) return card.classList.contains("editing") ? "editing-card" : "card";
  if (element.closest("[data-resize]")) return "edge";
  if (element.closest("[data-section]")) return "section-title";
  if (element.closest("[data-section-body]")) return "section-body";
  return "empty";
}

function intentOf(event: ReactPointerEvent): Intent {
  const button = event.button === 0 ? "primary" : event.button === 2 ? "secondary" : "other";
  return intentOfPress(targetOf(event.target as HTMLElement), {
    button,
    space: heldNow().space,
    ...modifiersOf(event),
  });
}

function begin(event: ReactPointerEvent, intent: Intent): Gesture | null {
  const target = event.target as HTMLElement;
  const board = currentBoard();
  switch (intent) {
    case "pan":
      return panFrom();
    case "box":
      return { kind: "box", already: useApp.getState().selected };
    case "resize": {
      const cardResize = target.closest<HTMLElement>("[data-card-resize]")?.dataset.cardResize;
      if (cardResize)
        return {
          kind: "resize-card",
          id: cardResize,
          width: board.cards[cardResize]?.w ?? CARD_WIDTH,
        };
      const edge = target.closest<HTMLElement>("[data-resize]");
      const id = edge?.dataset.resizeSection;
      const edgeName = edge?.dataset.resize;
      const section = id === undefined ? undefined : board.sections[id];
      if (id === undefined || edgeName === undefined || !section) return null;
      const { x, y, w, h } = section;
      return {
        kind: "resize-section",
        id,
        edge: edgeName,
        rect: { x, y, w, h },
        inside: contentsOf(board, id),
      };
    }
    case "move":
    case "copy": {
      const card = target.closest<HTMLElement>("[data-card]")?.dataset.card;
      if (card) {
        const selected = useApp.getState().selected;
        const ids = selected.length > 1 && selected.includes(card) ? selected : [card];
        const { ofCard } = stacksOf(board);
        const piled = ids.flatMap((id) => {
          const pile = ofCard.get(id);
          return pile && !pile.open ? pile.cards : [id];
        });
        return {
          kind: "cards",
          cards: positions([...new Set(piled)], board.cards),
          copy: intent === "copy",
        };
      }
      const section =
        target.closest<HTMLElement>("[data-section]")?.dataset.section ??
        target.closest<HTMLElement>("[data-section-body]")?.dataset.sectionBody;
      if (!section) return null;
      const inside = contentsOf(board, section);
      return {
        kind: "section",
        id: section,
        cards: positions(inside.cards, board.cards),
        sections: positions(inside.sections, board.sections),
      };
    }
    default:
      return null;
  }
}

let draggingOut: HTMLElement | null = null;

function readyDragOut(event: ReactPointerEvent): void {
  const card = (event.target as HTMLElement).closest<HTMLElement>("[data-card]");
  const id = card?.dataset.card;
  if (!card || id === undefined) return;
  draggingOut = card;
  card.draggable = true;
  prepare(draggedFromCard(id));
}

onHeld((now) => {
  for (const card of document.querySelectorAll<HTMLElement>(".canvas [data-card]")) {
    if (card === draggingOut) continue;
    if (now.meta && !card.classList.contains("editing")) card.draggable = true;
    else card.removeAttribute("draggable");
  }
});

function nodesOf(gesture: Gesture): Node[] {
  if (gesture.kind === "cards")
    return Object.keys(gesture.cards).map((id) => ({ kind: "card", id }));
  if (gesture.kind === "section") return [{ kind: "section", id: gesture.id }];
  return [];
}

let lit: string[] = [];
function showDropTargets(ids: string[]): void {
  if (ids.length === lit.length && ids.every((id, index) => id === lit[index])) return;
  for (const id of lit)
    document
      .querySelector(`[data-section-body="${CSS.escape(id)}"]`)
      ?.classList.remove("drop-target");
  for (const id of ids)
    document.querySelector(`[data-section-body="${CSS.escape(id)}"]`)?.classList.add("drop-target");
  lit = ids;
}

function dragCopies(gesture: Extract<Gesture, { kind: "cards" }>): void {
  if (!gesture.copy) return;
  gesture.copy = false;
  const ids = Object.keys(gesture.cards);
  const copies = duplicateCards(ids, 0);
  gesture.cards = Object.fromEntries(
    copies.flatMap((id, i) => {
      const source = ids[i];
      const point = source === undefined ? undefined : gesture.cards[source];
      return point ? [[id, point]] : [];
    }),
  );
}

const moved = (from: Record<string, Point>, dx: number, dy: number): Record<string, Point> =>
  Object.fromEntries(Object.entries(from).map(([id, p]) => [id, { x: p.x + dx, y: p.y + dy }]));

function cardsIn(box: Rect): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-card]")]
    .filter((element) => {
      const r = element.getBoundingClientRect();
      return r.left < box.x + box.w && r.right > box.x && r.top < box.y + box.h && r.bottom > box.y;
    })
    .flatMap((element) => {
      const id = element.dataset.card;
      return id === undefined ? [] : [id];
    });
}

export function useCanvasGestures(onDragStart: () => void = () => {}) {
  const active = useRef<{ gesture: Gesture; start: Point; moving: boolean } | null>(null);
  const justDragged = useRef(false);
  const dragEndedAt = useRef(0);
  const [box, setBox] = useState<Rect | null>(null);

  function onPointerDown(event: ReactPointerEvent) {
    setHeld(modifiersOf(event));
    const intent = intentOf(event);
    if (intent === "drag-out") return readyDragOut(event);
    const gesture = begin(event, intent);
    if (gesture)
      active.current = { gesture, start: { x: event.clientX, y: event.clientY }, moving: false };
  }

  function onHtmlDragStart(event: ReactDragEvent) {
    const target = event.target as HTMLElement;
    if (target.closest(".drag-out-grip")) return;
    const card = target.closest<HTMLElement>("[data-card]");
    if (!card?.draggable) return;
    if (card !== draggingOut) return void event.preventDefault();
    const id = card.dataset.card;
    if (id !== undefined) startDrag(event, draggedFromCard(id));
  }

  function onHtmlDragEnd() {
    if (draggingOut && !heldNow().meta) draggingOut.removeAttribute("draggable");
    draggingOut = null;
  }

  const latest = useRef<(Point & { free: boolean }) | null>(null);
  const frame = useRef(0);

  function onPointerMove(event: ReactPointerEvent) {
    setHeld(modifiersOf(event));
    const current = active.current;
    if (!current) return;
    if (!current.moving) {
      if (
        Math.hypot(event.clientX - current.start.x, event.clientY - current.start.y) <
        START_DISTANCE
      )
        return;
      current.moving = true;
      onDragStart();
      finishStep();
      if (current.gesture.kind === "cards") dragCopies(current.gesture);
      layoutPause.active = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
    latest.current = { x: event.clientX, y: event.clientY, free: event.metaKey || event.ctrlKey };
    if (!frame.current) frame.current = requestAnimationFrame(applyLatest);
  }

  function applyLatest() {
    frame.current = 0;
    const current = active.current;
    const pointer = latest.current;
    if (!current?.moving || !pointer) return;
    const [sx, sy] = [pointer.x - current.start.x, pointer.y - current.start.y];
    const { gesture } = current;
    const zoom = getView().zoom;
    const [dx, dy] = [sx / zoom, sy / zoom];
    const snap = currentBoard().ui.snap !== false && !pointer.free;

    switch (gesture.kind) {
      case "pan":
        setView({ zoom, x: gesture.view.x + sx, y: gesture.view.y + sy });
        break;
      case "cards": {
        const by = snapDrag(snap, gesture.cards, {}, null, dx, dy);
        setPositions(moved(gesture.cards, by.x, by.y));
        showDropTargets(dropTargets(resolveDrop(currentBoard(), heightOf, nodesOf(gesture))));
        break;
      }
      case "section": {
        const by = snapDrag(snap, gesture.cards, gesture.sections, gesture.id, dx, dy);
        setPositions(moved(gesture.cards, by.x, by.y), moved(gesture.sections, by.x, by.y));
        showDropTargets(dropTargets(resolveDrop(currentBoard(), heightOf, nodesOf(gesture))));
        break;
      }
      case "resize-card": {
        const card = currentBoard().cards[gesture.id];
        if (!card) break;
        const dragged = cardRect(
          { ...card, w: Math.max(MIN_CARD_WIDTH, Math.min(MAX_CARD_WIDTH, gesture.width + dx)) },
          heightOf(gesture.id),
        );
        updateCard(gesture.id, {
          w: Math.round(
            snapEdges(
              snap,
              dragged,
              "e",
              { cards: [gesture.id] },
              { w: MIN_CARD_WIDTH, h: 0 },
              { w: MAX_CARD_WIDTH },
            ).w,
          ),
        });
        break;
      }
      case "resize-section": {
        const { rect, edge } = gesture;
        const next = { ...rect };
        if (edge.includes("e")) next.w = Math.max(MIN_SECTION.w, rect.w + dx);
        if (edge.includes("s")) next.h = Math.max(MIN_SECTION.h, rect.h + dy);
        if (edge.includes("w")) {
          next.w = Math.max(MIN_SECTION.w, rect.w - dx);
          next.x = rect.x + rect.w - next.w;
        }
        if (edge.includes("n")) {
          next.h = Math.max(MIN_SECTION.h, rect.h - dy);
          next.y = rect.y + rect.h - next.h;
        }
        updateSection(gesture.id, snapEdges(snap, next, edge, gesture.inside, MIN_SECTION));
        break;
      }
      case "box": {
        const drawn = {
          x: Math.min(current.start.x, pointer.x),
          y: Math.min(current.start.y, pointer.y),
          w: Math.abs(sx),
          h: Math.abs(sy),
        };
        setBox(drawn);
        select([...new Set([...gesture.already, ...cardsIn(drawn)])]);
        break;
      }
    }
  }

  function onPointerUp() {
    cancelAnimationFrame(frame.current);
    applyLatest();
    latest.current = null;
    const current = active.current;
    active.current = null;
    if (!current?.moving) return;
    layoutPause.active = false;
    setBox(null);
    showGuides([]);
    showDropTargets([]);
    const nodes = nodesOf(current.gesture);
    if (nodes.length) dropped(nodes);
    if (current.gesture.kind !== "pan" && current.gesture.kind !== "box") settle();
    justDragged.current = true;
    dragEndedAt.current = performance.now();
    window.setTimeout(() => (justDragged.current = false), 0);
  }

  return {
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onDragStart: onHtmlDragStart,
      onDragEnd: onHtmlDragEnd,
    },
    justDragged,
    dragEndedAt,
    box,
  };
}
