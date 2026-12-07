import { backend } from "../bridge";
import type { LayoutPatch } from "../domain/config";
import { applyDrop, resolveDrop } from "../domain/drop";
import { withFilterTags } from "../domain/filter";
import type { Rect } from "../domain/geometry";
import { parentSection } from "../domain/geometry";
import { forgetBoard, stepBack, stepForward } from "../domain/history";
import { newId } from "../domain/ids";
import { removeSectionBox, sectionAround } from "../domain/layout";
import { withNote } from "../domain/notes";
import { withRecent } from "../domain/palette";
import type { Node } from "../domain/placement";
import { dropCards, moveNode, placeNewSection, wrapCards } from "../domain/placement";
import { placeRules, rulesCardOf } from "../domain/rules";
import { cardSectionPath, nextHue } from "../domain/sections";
import { joinStack, makeStack, renameStack, stackOfCard, unstack } from "../domain/stacks";
import { normalizeTags } from "../domain/tags";
import { cardLabel, imageMarkdown } from "../domain/text";
import type { Card, CopiedNote, NoteCopy, Section, Ui } from "../domain/types";
import { moveToNext } from "../domain/workflow";
import { heightOf } from "./heights";
import {
  adjust,
  change,
  currentBoardId,
  editConfig,
  openBoard,
  refreshBoards,
  remember,
  saveNow,
  settle,
  tidyNow,
} from "./session";
import type { AppState, OpenItem } from "./store";
import { currentBoard, useApp } from "./store";
import { requestGoTo } from "./view";

const set = useApp.setState;

export function select(ids: string[]): void {
  set({ selected: ids });
}

export function toggleSelected(id: string): void {
  set((state) => {
    state.selected = state.selected.includes(id)
      ? state.selected.filter((other) => other !== id)
      : [...state.selected, id];
  });
}

let lastOpen: OpenItem | null = null;

export function open(item: OpenItem | null): void {
  if (item) lastOpen = item;
  set((state) => {
    const card = item?.type === "card" && state.board?.cards[item.id];
    if (card && state.boardId)
      state.recent = withRecent(state.recent, {
        type: "note",
        board: state.boardId,
        id: item.id,
        title: cardLabel(card),
      });
    const was = state.open;
    if (
      state.fullScreen &&
      was?.type === "card" &&
      item?.type === "card" &&
      item.id !== was.id &&
      state.boardId
    )
      state.noteTrail.push({ board: state.boardId, id: was.id });
    if (item?.type !== "card" || !was) {
      state.fullScreen = false;
      state.noteTrail = [];
    }
    state.open = item;
    state.preview = true;
    if (state.versions && (item?.type !== "card" || item.id !== state.versions.note))
      state.versions = null;
  });
}

export function togglePanel(): void {
  const { open: shown, board } = useApp.getState();
  if (shown) {
    open(null);
    return;
  }
  const last = lastOpen;
  const exists =
    last?.type === "card"
      ? !!board?.cards[last.id] && !board.cards[last.id]?.deleted
      : last?.type === "section"
        ? !!board?.sections[last.id]
        : last?.type === "settings";
  open(last && exists ? last : { type: "settings" });
}

export const setPreview = (preview: boolean): void => set({ preview });

export function setFullScreen(on: boolean): void {
  set((state) => {
    state.fullScreen = on && state.open?.type === "card";
    if (!state.fullScreen) state.noteTrail = [];
  });
}

export const keepFullScreen = (noteTrail: { board: string; id: string }[]): void =>
  set({ fullScreen: true, noteTrail });
export const setSearch = (search: string): void => set({ search });
export const setEditing = (id: string | null): void => set({ editing: id });

let noticeTimer: number | undefined;

export function showNotice(text: string): void {
  window.clearTimeout(noticeTimer);
  set({ notice: text });
  noticeTimer = window.setTimeout(() => set({ notice: "" }), 4000);
}

export function setFilter(tags: string[]): void {
  setUi({ filter: normalizeTags(tags) });
}

export function toggleFilterTag(tag: string): void {
  const filter = currentBoard().ui.filter;
  setFilter(filter.includes(tag) ? filter.filter((other) => other !== tag) : [...filter, tag]);
}

export function setUi(patch: Partial<Ui>): void {
  remember((board) => {
    Object.assign(board.ui, patch);
  });
}

export function resetOutlineWidth(): void {
  remember((board) => {
    delete board.ui.outlineWidth;
  });
}

export function addCard(x: number, y: number, more: Partial<Card> = {}): string {
  const id = newId("c", currentBoard().cards);
  const tags = withFilterTags(more.tags ?? [], currentBoard().ui.filter);
  change((board) => {
    board.cards[id] = {
      x,
      y,
      title: more.kind === "board" ? "New whiteboard" : "",
      body: "",
      source: "",
      ...more,
      tags,
    };
    dropCards(board, heightOf, [id]);
  });
  set({ selected: [id] });
  return id;
}

export function updateCard(id: string, patch: Partial<Card>): void {
  change((board) => {
    if (board.cards[id]) Object.assign(board.cards[id], patch);
  });
}

export function setTags(id: string, tags: string[]): void {
  updateCard(id, { tags: normalizeTags(tags) });
}

export function colourTag(tag: string, colour: { hue?: number } | null): void {
  editConfig(colour ? { tags: [{ name: tag, ...colour }] } : { removedTags: [tag] });
}

export function dropped(nodes: Node[]): void {
  change((board) => void applyDrop(board, heightOf, resolveDrop(board, heightOf, nodes)));
}

export function stackCards(ids: readonly string[], name: string): void {
  change((board) => void makeStack(board, heightOf, ids, name));
}

export function addToStack(ids: readonly string[], onto: string): void {
  change((board) => void joinStack(board, heightOf, ids, onto));
}

export function unstackCards(ids: readonly string[]): void {
  change((board) => void unstack(board, heightOf, ids));
}

export function renameStackOf(id: string, name: string): void {
  change((board) => {
    const stack = stackOfCard(board, id);
    if (stack) renameStack(board, stack.key, name);
  });
}

export function toggleStack(key: string, open?: boolean): void {
  remember((board) => {
    const now = { ...(board.ui.openStacks ?? {}) };
    if (open ?? !now[key]) now[key] = true;
    else delete now[key];
    board.ui.openStacks = now;
  });
  settle();
}

export function setPositions(
  cards: Record<string, { x: number; y: number }>,
  sections: Record<string, { x: number; y: number }> = {},
): void {
  change((board) => {
    for (const [id, at] of Object.entries(cards))
      if (board.cards[id]) Object.assign(board.cards[id], at);
    for (const [id, at] of Object.entries(sections))
      if (board.sections[id]) Object.assign(board.sections[id], at);
  });
}

export function deleteCards(ids: string[]): void {
  change((board) => {
    for (const id of ids) {
      if (!board.cards[id]) continue;
      board.cards[id].deleted = true;
      board.cards[id].deletedAt = Date.now();
    }
  });
  set((state) => {
    state.selected = state.selected.filter((id) => !ids.includes(id));
    if (state.open?.type === "card" && ids.includes(state.open.id)) state.open = null;
    if (state.editing && ids.includes(state.editing)) state.editing = null;
  });
}

export function duplicateCards(ids: string[], by = 24): string[] {
  const board = currentBoard();
  const boardId = currentBoardId();
  const taken: Record<string, unknown> = { ...board.cards };
  const shown = new Map<string, string>();
  for (const id of new Set(ids)) {
    if (!board.cards[id] || board.cards[id].deleted) continue;
    const copy = newId("c", taken);
    taken[copy] = true;
    shown.set(id, copy);
  }
  if (!shown.size) return [];
  change((draft) => {
    for (const [of, id] of shown) {
      const original = board.cards[of];
      if (!original) continue;
      const {
        board: _folder,
        unplaced: _unplaced,
        requestedSection: _requested,
        sectionPath: _path,
        order: _order,
        deletedAt: _at,
        kind,
        ...rest
      } = structuredClone(original);
      draft.cards[id] = {
        ...rest,
        ...(kind && kind !== "rules" ? { kind } : {}),
        x: rest.x + by,
        y: rest.y + by,
        copying: true,
      };
    }
  });
  set({ selected: [...shown.values()] });
  settle();
  const now = currentBoard();
  const requests: NoteCopy[] = [...shown].flatMap(([of, id]) => {
    const card = now.cards[of];
    if (!card) return [];
    const { kind, tags, title, body, source, extra, stack } = card;
    return [
      {
        of,
        id,
        note: {
          tags,
          title,
          body,
          source,
          ...(kind === undefined ? {} : { kind }),
          ...(extra === undefined ? {} : { extra }),
        },
        section: cardSectionPath(now, id),
        ...(stack === undefined ? {} : { stack }),
      },
    ];
  });
  backend.copyNotes(boardId, boardId, requests).then(
    (written) => copiesWritten(boardId, shown, written),
    (error) => {
      copiesWritten(boardId, shown, []);
      showNotice(
        `The copy was made without its attachments: ${String(error).replace(/^Error: /, "")}`,
      );
    },
  );
  return [...shown.values()];
}

function copiesWritten(boardId: string, shown: Map<string, string>, written: CopiedNote[]): void {
  if (useApp.getState().boardId !== boardId) return;
  const renamed = new Map<string, string>();
  adjust((board) => {
    for (const { of, id, section: _section, ...says } of written) {
      const at = shown.get(of);
      if (!at || !board.cards[at]) continue;
      const card = withNote(board.cards[at], says);
      delete board.cards[at];
      board.cards[id] = card;
      if (at !== id) renamed.set(at, id);
    }
    for (const id of shown.values()) {
      const card = board.cards[id];
      if (card) delete card.copying;
    }
    for (const id of renamed.values()) delete board.cards[id]?.copying;
  });
  if (renamed.size)
    set((state) => {
      state.selected = state.selected.map((id) => renamed.get(id) ?? id);
      if (state.editing) state.editing = renamed.get(state.editing) ?? state.editing;
      if (state.open?.type === "card")
        state.open = { ...state.open, id: renamed.get(state.open.id) ?? state.open.id };
    });
}

export function restoreLastDeleted(): void {
  const deleted = Object.entries(currentBoard().cards)
    .filter(([, card]) => card.deleted)
    .sort(([, a], [, b]) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
  if (!deleted.length) return;
  const first = deleted[0];
  if (!first) return;
  const [id] = first;
  change((board) => {
    const card = board.cards[id];
    if (!card) return;
    delete card.deleted;
    delete card.deletedAt;
  });
  set({ selected: [id] });
  settle();
}

export function addSection(rect: Rect, cards: readonly string[] = []): string {
  const id = newId("s", currentBoard().sections);
  change((board) => {
    board.sections[id] = { name: "New section", note: "", hue: nextHue(board), ...rect };
    placeNewSection(board, heightOf, id);
    wrapCards(board, id, cards);
  });
  return id;
}

export function wrapInSection(ids: string[]): string | null {
  const rect = sectionAround(currentBoard(), heightOf, ids);
  if (!rect) return null;
  const id = addSection(rect, ids);
  settle();
  open({ type: "section", id });
  return id;
}

export function updateSection(id: string, patch: Partial<Section>): void {
  change((board) => {
    if (board.sections[id]) Object.assign(board.sections[id], patch);
  });
}

export function removeSection(id: string): void {
  change((board) => {
    removeSectionBox(board, id);
  });
  set((state) => {
    if (state.open?.type === "section" && state.open.id === id) state.open = null;
  });
}

export function moveCardToSection(id: string, section: string | null): void {
  change((board) => {
    moveNode(board, heightOf, { kind: "card", id }, section);
  });
  settle();
}

export function moveToNextSection(ids: readonly string[]): number {
  let result = { moved: [] as string[], stayed: [] as string[] };
  const { config } = useApp.getState();
  const board = currentBoard();
  const trial = {
    ...board,
    cards: structuredClone(board.cards),
    sections: structuredClone(board.sections),
  };
  if (moveToNext(trial, heightOf, config, ids).moved.length) {
    change((draft) => {
      result = moveToNext(draft, heightOf, config, ids);
    });
    settle();
  } else result = { moved: [], stayed: ids.filter((id) => board.cards[id]) };
  const { moved, stayed } = result;
  if (!moved.length)
    showNotice(
      stayed.length > 1
        ? "These notes are in sections without a next section. Set one in a section’s settings."
        : "This section has no next section. Set one in its settings.",
    );
  else if (stayed.length)
    showNotice(
      `Moved ${moved.length} of ${moved.length + stayed.length} notes; the others are in sections without a next section.`,
    );
  return moved.length;
}

export function setNextSection(id: string, next: string | null): void {
  const board = currentBoard();
  const section = board.sections[id];
  if (!section || next === id) return;
  const entry = {
    id,
    name: section.name,
    parent: parentSection(board.sections, id),
    note: section.note,
    hue: section.hue,
  };
  editConfig({ sections: [entry], layouts: [{ section: id, next }] });
}

export function tidy(id: string): void {
  tidyNow(id);
}

export function setSectionLayout(id: string, patch: LayoutPatch): void {
  const board = currentBoard();
  const section = board.sections[id];
  if (!section) return;
  const entry = {
    id,
    name: section.name,
    parent: parentSection(board.sections, id),
    note: section.note,
    hue: section.hue,
  };
  editConfig({ sections: [entry], layouts: [{ section: id, layout: patch }] });
}

export function setSectionRole(id: string, role: "default" | "archive", on: boolean): void {
  editConfig(
    role === "default" ? { defaultSection: on ? id : null } : { archiveSection: on ? id : null },
  );
}

const extensionOf = (file: File): string =>
  (file.name.includes(".") ? (file.name.split(".").pop() ?? "") : file.type.split("/")[1] || "png")
    .toLowerCase()
    .replace("svg+xml", "svg");

export const picturesIn = (files: FileList | File[] | null | undefined): File[] =>
  [...(files ?? [])].filter((file) => file.type.startsWith("image/"));

export async function storePicture(file: File): Promise<string> {
  const ref = await backend.saveImage(
    currentBoardId(),
    extensionOf(file),
    new Uint8Array(await file.arrayBuffer()),
  );
  return imageMarkdown(ref);
}

export async function addPictures(files: File[], x: number, y: number): Promise<void> {
  let made = 0;
  for (const file of files) {
    try {
      addCard(x + made * 30, y + made * 30, {
        kind: "image",
        body: await storePicture(file),
        w: 340,
      });
      made++;
    } catch (error) {
      set({ save: "error", saveError: `The picture could not be added: ${error}` });
    }
  }
}

export async function createBoard(name: string): Promise<void> {
  await openBoard(await backend.createBoard(null, name.trim() || "New board"));
}

export async function duplicateBoard(): Promise<void> {
  await saveNow();
  await openBoard(await backend.duplicateBoard(currentBoardId()));
}

export async function deleteBoard(): Promise<void> {
  const id = currentBoardId();
  const others = useApp
    .getState()
    .boards.filter((board) => board.id !== id && !board.id.startsWith(`${id}/`));
  const [first] = others;
  if (!first) return;
  await backend.deleteBoard(id);
  useApp.setState((state) => {
    state.board = null;
    state.boardId = null;
    state.history = forgetBoard(state.history, id);
  });
  const parent = id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : null;
  await openBoard(others.find((board) => board.id === parent)?.id ?? first.id);
}

export function renameBoard(name: string): void {
  const [id, trimmed] = [currentBoardId(), name.trim().split(/\s+/).join(" ")];
  if (!trimmed) return;
  set((state) => {
    if (state.board && state.boardId === id) state.board.name = trimmed;
  });
  backend
    .renameBoard(id, trimmed)
    .then(refreshBoards, (error) =>
      set({ save: "error", saveError: `The board could not be renamed: ${error}` }),
    );
}

export function colourBoard(hue: number | null): void {
  const id = useApp.getState().boardId;
  if (!id) return;
  editConfig({ hue });
  set((state) => {
    const info = state.boards.find((board) => board.id === id);
    if (!info) return;
    if (hue === null) delete info.hue;
    else info.hue = hue;
  });
}

const boardExists = (id: string): boolean =>
  useApp.getState().boards.some((board) => board.id === id);

export async function goBack(): Promise<void> {
  const { history, boardId } = useApp.getState();
  const step = boardId && stepBack(history, boardId, boardExists);
  if (!step) return;
  set({ history: step.history });
  await openBoard(step.to, true);
}

export async function goForward(): Promise<void> {
  const { history, boardId } = useApp.getState();
  const step = boardId && stepForward(history, boardId, boardExists);
  if (!step) return;
  set({ history: step.history });
  await openBoard(step.to, true);
}

export async function openBoardCard(cardId: string): Promise<void> {
  const boardId = currentBoardId();
  const card = currentBoard().cards[cardId];
  if (!card) return;
  let folder = card.board;
  if (!folder) {
    const created = await backend.createBoard(boardId, cardLabel(card));
    folder = created.slice(created.lastIndexOf("/") + 1);
    updateCard(cardId, { kind: "board", board: folder });
  }
  await openBoard(`${boardId}/${folder}`);
}

export async function chooseWorkspace(): Promise<void> {
  await saveNow();
  const picked = await backend.chooseWorkspace();
  if (!picked) return;
  localStorage.removeItem("whiteboard:last-board");
  window.location.reload();
}

export const selectRulesCard = (state: AppState): string | null =>
  state.board ? rulesCardOf(state.board) : null;

export const selectHasRules = (state: AppState): boolean => selectRulesCard(state) !== null;

export const useHasRules = (): boolean => useApp(selectHasRules);

export async function openRules(): Promise<string | null> {
  const boardId = currentBoardId();
  let id = rulesCardOf(currentBoard());
  if (!id) {
    await saveNow();
    const starter = await backend.starterRules(boardId).catch(() => null);
    if (useApp.getState().boardId !== boardId) return null;
    id = rulesCardOf(currentBoard());
    if (!id) {
      const made = newId("c", currentBoard().cards);
      change((board) => {
        board.cards[made] = {
          x: 0,
          y: 0,
          kind: "rules",
          tags: [],
          title: starter?.title ?? "Rules for this board",
          body: starter?.body ?? "",
          source: "",
        };
        placeRules(board, heightOf, made);
      });
      id = made;
    }
  }
  select([id]);
  open({ type: "card", id });
  requestGoTo({ type: "card", id });
  return id;
}
