import type { DragEvent as ReactDragEvent, PointerEvent as ReactPointerEvent } from "react";
import type { NoteReference } from "../domain/reference";
import { referencesText } from "../domain/reference";
import { cardSectionPath } from "../domain/sections";
import { cardLabel } from "../domain/text";
import type { NoteRef } from "../domain/transfer";
import { encodeRefs, NOTES_TYPE, SECTION_TYPE } from "../domain/transfer";
import type { Board } from "../domain/types";
import { foreignWorkspace, noteFile } from "../state/outside";
import { useApp } from "../state/store";

let generation = 0;
const NAMED_BY = ["title", "body", "kind", "deleted"] as const;
function renamed(cards: Board["cards"] | undefined, before: Board["cards"] | undefined): boolean {
  if (cards === before) return false;
  if (!cards || !before || Object.keys(cards).length !== Object.keys(before).length) return true;
  return Object.entries(cards).some(([id, card]) => {
    const was = before[id];
    return (
      card !== was &&
      (!was || NAMED_BY.some((key) => card[key] !== was[key]) || card.tags[0] !== was.tags[0])
    );
  });
}
useApp.subscribe((state, before) => {
  if (
    (state.save === "error" && before.save !== "error") ||
    state.boardId !== before.boardId ||
    renamed(state.board?.cards, before.board?.cards)
  )
    generation++;
});

const files = new Map<string, { generation: number; path: string | null }>();
let workspace: string | null = null;
export type Carried = { notes: NoteRef[] } | { section: NoteRef };
let outgoing: Carried | null = null;

export const carried = (): Carried | null => outgoing;

const key = (board: string, id: string) => `${board}#${id}`;

export function draggedFromCard(id: string): string[] {
  const { selected } = useApp.getState();
  return selected.length > 1 && selected.includes(id) ? selected : [id];
}

export function prepare(ids: string[]): void {
  outgoing = null;
  const { boardId, save } = useApp.getState();
  if (!boardId) return;
  void foreignWorkspace().then(
    (path) => (workspace = path),
    () => undefined,
  );
  if (save !== "saved") return;
  const asked = generation;
  for (const id of ids) {
    const known = files.get(key(boardId, id));
    if (known?.generation === asked && known.path) continue;
    void noteFile(boardId, id).then(
      (path) => files.set(key(boardId, id), { generation: asked, path }),
      () => files.delete(key(boardId, id)),
    );
  }
}

export function referenceOf(ids: string[]): string {
  const { board, boardId, save } = useApp.getState();
  if (!board || !boardId) return "";
  const notes: NoteReference[] = ids.flatMap((id) => {
    const card = board.cards[id];
    if (!card || card.deleted) return [];
    const file = files.get(key(boardId, id));
    const current = save === "saved" && file?.generation === generation;
    return [
      {
        board: boardId,
        boardName: board.name,
        id,
        title: cardLabel(card),
        section: cardSectionPath(board, id),
        tags: card.tags,
        file: current ? file.path : null,
        workspace,
      },
    ];
  });
  return referencesText(notes);
}

export function startDrag(event: ReactDragEvent, ids: string[]): void {
  const boardId = useApp.getState().boardId;
  if (!boardId || !writePayload(event.dataTransfer, ids)) return void event.preventDefault();
  event.dataTransfer.effectAllowed = "all";
  const card =
    (event.target as Element).closest<HTMLElement>("[data-card]") ??
    document.querySelector<HTMLElement>(`[data-card="${CSS.escape(ids[0] ?? "")}"]`);
  const box = card?.getBoundingClientRect();
  if (
    card &&
    box &&
    box.width > 0 &&
    box.bottom > 0 &&
    box.right > 0 &&
    box.top < window.innerHeight &&
    box.left < window.innerWidth
  ) {
    const inside = (value: number, size: number) => Math.round(Math.max(0, Math.min(size, value)));
    const onCard = card.contains(event.target as Element);
    event.dataTransfer.setDragImage(
      card,
      onCard ? inside(event.clientX - box.left, box.width) : 16,
      onCard ? inside(event.clientY - box.top, box.height) : 12,
    );
  }
  outgoing = { notes: ids.map((id) => ({ board: boardId, id })) };
}

export function writePayload(data: DataTransfer, ids: readonly string[]): boolean {
  const { boardId } = useApp.getState();
  const text = referenceOf([...ids]);
  if (!text || !boardId) return false;
  data.clearData();
  data.setData("text/plain", text);
  data.setData(NOTES_TYPE, encodeRefs(ids.map((id) => ({ board: boardId, id }))));
  return true;
}

export function startSectionDrag(event: ReactDragEvent, id: string, notes: string[]): void {
  const boardId = useApp.getState().boardId;
  if (!boardId) return void event.preventDefault();
  const text = referenceOf(notes);
  event.dataTransfer.clearData();
  if (text) event.dataTransfer.setData("text/plain", text);
  event.dataTransfer.setData(SECTION_TYPE, JSON.stringify({ board: boardId, id }));
  event.dataTransfer.effectAllowed = text ? "all" : "move";
  outgoing = { section: { board: boardId, id } };
}

export function endDrag(): void {
  outgoing = null;
  mark(null);
}

export function dragOutHandlers(ids: () => string[]) {
  return {
    draggable: true,
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.button === 0) prepare(ids());
    },
    onDragStart: (event: ReactDragEvent) => startDrag(event, ids()),
    onDragEnd: endDrag,
  };
}

export interface Landing {
  effect: "move" | "copy" | "link";
  mark?: { element: Element; className: string };
  drop(): void;
}

export interface DropZone {
  name: string;
  at(target: Element, what: Carried, point: { x: number; y: number }): Landing | null;
}

const zones: DropZone[] = [];

export function addDropZone(zone: DropZone): void {
  if (!zones.some((known) => known.name === zone.name)) zones.push(zone);
}

function landingFor(event: DragEvent): Landing | null {
  const target = event.target instanceof Element ? event.target : null;
  if (!outgoing || !target) return null;
  for (const zone of zones) {
    const landing = zone.at(target, outgoing, { x: event.clientX, y: event.clientY });
    if (landing) return landing;
  }
  return null;
}

let marked: { element: Element; className: string } | null = null;
function mark(next: { element: Element; className: string } | null | undefined): void {
  if (marked && (marked.element !== next?.element || marked.className !== next?.className))
    marked.element.classList.remove(marked.className);
  marked = next ?? null;
  marked?.element.classList.add(marked.className);
}

window.addEventListener("dragend", endDrag, true);
for (const type of ["dragenter", "dragover", "drop"] as const) {
  window.addEventListener(
    type,
    (event) => {
      if (!outgoing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const landing = landingFor(event);
      if (event.dataTransfer) event.dataTransfer.dropEffect = landing?.effect ?? "none";
      if (type !== "drop") return mark(landing?.mark);
      mark(null);
      landing?.drop();
    },
    true,
  );
}
window.addEventListener(
  "dragleave",
  (event) => {
    if (outgoing && !event.relatedTarget) mark(null);
  },
  true,
);
