import { backend } from "../bridge";
import type { BoardConfig, ConfigEdit, Intent, KnownSections } from "../domain/config";
import {
  applyConfigEdit,
  configEdits,
  defaultSectionOf,
  followConfig,
  knownFromRecord,
  knownOf,
  layoutsOf,
  recordOf,
  withEdit,
} from "../domain/config";
import { visited } from "../domain/history";
import { expired, readIntent } from "../domain/intent";
import { relayout } from "../domain/layout";
import { applyOutsideChanges, placeLoadedCards, withNote } from "../domain/notes";
import { withRecent } from "../domain/palette";
import { migrateMembership } from "../domain/placement";
import { cardSectionPath } from "../domain/sections";
import { stackKey } from "../domain/stacks";
import type { Board, BoardInfo, Card, NoteContent, OutsideChange } from "../domain/types";
import { parentBoard } from "../domain/types";
import { forgetHeights, heightOf, measuredHeight, onHeightChange } from "./heights";
import { forgetNoteTitles } from "./links";
import { stackIndex } from "./stacks";
import { useApp } from "./store";
import { getView, onViewChange, resetView } from "./view";

const SAVE_DELAY = 500;
const HISTORY_DELAY = 450;
const HISTORY_LIMIT = 100;
const LAST_BOARD = "whiteboard:last-board";

let saveTimer: number | undefined;
let historyTimer: number | undefined;
let settleTimer: number | undefined;
let drawn = false;
export interface HeadMove {
  board: string;
  note: string;
  from: string;
  to: string;
}
interface Step {
  snap: string;
  head?: HeadMove | undefined;
}
let past: Step[] = [];
let future: Step[] = [];
let headMoves: Promise<unknown> = Promise.resolve();
export const gesture = { active: false };

const snapshot = (board: Board): string =>
  JSON.stringify({ cards: board.cards, sections: board.sections });

function saveSoon(): void {
  if (useApp.getState().save !== "saving") useApp.setState({ save: "saving" });
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void saveNow(), SAVE_DELAY);
}

function apply(recipe: (board: Board) => void, lay = false): boolean {
  if (!useApp.getState().board) return false;
  useApp.setState((state) => {
    recipe(state.board as Board);
    if (lay && !gesture.active) layOut(state.board as Board, state.config, state.editing);
  });
  noteLayout();
  saveSoon();
  return true;
}

export function change(recipe: (board: Board) => void): void {
  if (!apply(recipe, true)) return;
  window.clearTimeout(historyTimer);
  historyTimer = window.setTimeout(recordStep, HISTORY_DELAY);
  if (!useApp.getState().canUndo) useApp.setState({ canUndo: true });
}

export function adjust(recipe: (board: Board) => void): void {
  if (!apply(recipe, true)) return;
  const board = useApp.getState().board;
  const last = past[past.length - 1];
  if (historyTimer === undefined && board && last)
    past[past.length - 1] = { ...last, snap: snapshot(board) };
}

export async function sealNote(id: string): Promise<void> {
  const boardId = useApp.getState().boardId;
  if (!boardId) return;
  await saveNow();
  await backend.sealNote(boardId, id).catch(() => undefined);
}

export function remember(recipe: (board: Board) => void): void {
  apply(recipe);
}

export function finishStep(): void {
  if (historyTimer !== undefined) recordStep();
}

function recordStep(head?: HeadMove): void {
  window.clearTimeout(historyTimer);
  historyTimer = undefined;
  const board = useApp.getState().board;
  if (!board) return;
  const now = snapshot(board);
  if (now !== past[past.length - 1]?.snap || head) {
    past.push({ snap: now, head });
    if (past.length > HISTORY_LIMIT) past.shift();
    future = [];
  }
  useApp.setState({ canUndo: past.length > 1, canRedo: future.length > 0 });
}

function restore(step: string): void {
  const { cards, sections } = JSON.parse(step) as Pick<Board, "cards" | "sections">;
  for (const card of Object.values(cards)) delete card.copying;
  useApp.setState((state) => {
    if (!state.board) return;
    state.board.cards = cards;
    state.board.sections = sections;
    const live = (id: string) => {
      const card = cards[id];
      return !!card && !card.deleted;
    };
    state.selected = state.selected.filter(live);
    state.editing = null;
    const open = state.open;
    if (open?.type === "card" && !live(open.id)) state.open = null;
    if (open?.type === "section" && !sections[open.id]) state.open = null;
    state.canUndo = past.length > 1;
    state.canRedo = future.length > 0;
  });
  saveSoon();
}

export function undo(): void {
  if (historyTimer !== undefined) recordStep();
  if (past.length < 2) return;
  const step = past.pop();
  if (!step) return;
  future.push(step);
  if (step.head) sendHead(step.head, step.head.from);
  const previous = past[past.length - 1];
  if (previous) restore(previous.snap);
}

export function redo(): void {
  const step = future.pop();
  if (!step) return;
  past.push(step);
  if (step.head) sendHead(step.head, step.head.to);
  restore(step.snap);
}

export function headMoved(move: HeadMove, content: NoteContent): void {
  if (useApp.getState().boardId !== move.board) return;
  finishStep();
  apply((board) => {
    const card = board.cards[move.note];
    if (card) {
      const { stack: _stack, order: _order, ...says } = content;
      board.cards[move.note] = withNote(card, {
        ...says,
        ...(card.stack === undefined ? {} : { stack: card.stack }),
        ...(card.order === undefined ? {} : { order: card.order }),
      });
    }
  }, true);
  recordStep(move);
  useApp.setState({ canUndo: past.length > 1 });
}

function sendHead(move: HeadMove, to: string): void {
  if (useApp.getState().boardId !== move.board) return;
  headMoves = headMoves
    .then(() => backend.setHead(move.board, move.note, to))
    .then(() =>
      useApp.setState((state) => {
        state.historyChanged += 1;
      }),
    )
    .catch(() => undefined);
}

function forSaving(board: Board): Board {
  const cards = Object.fromEntries(
    Object.entries(board.cards).map(([id, card]) => {
      const sectionPath = card.deleted ? "" : cardSectionPath(board, id);
      const {
        unplaced: _unplaced,
        requestedSection: _requested,
        sectionPath: _old,
        ...rest
      } = card;
      return [id, sectionPath ? { ...rest, sectionPath } : rest];
    }),
  );
  return { ...board, cards, view: getView() };
}

let savedWords = new Map<string, string>();

const wordsOf = (card: Card): string => JSON.stringify([card.title, card.body, card.tags]);

function rememberSaved(board: Board, ids: Iterable<string> = Object.keys(board.cards)): void {
  for (const id of ids) {
    const card = board.cards[id];
    if (card) savedWords.set(id, wordsOf(card));
  }
}

function writtenHere(board: Board, id: string): boolean {
  const card = board.cards[id];
  return !!card && !card.deleted && savedWords.get(id) !== wordsOf(card);
}

export async function saveNow(): Promise<void> {
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  const boardId = useApp.getState().boardId;
  if (!boardId) return;
  const configError = await inTurn(() => writeConfig(boardId)).then(
    () => "",
    (error) => String(error),
  );
  await headMoves;
  const board = useApp.getState().board;
  if (!board || useApp.getState().boardId !== boardId) return;
  try {
    await backend.saveBoard(boardId, forSaving(board));
    rememberSaved(board);
    if (configError)
      useApp.setState({
        save: "error",
        saveError: `board.config.json was not written: ${configError}`,
      });
    else if (saveTimer === undefined) useApp.setState({ save: "saved", saveError: "" });
  } catch (error) {
    useApp.setState({ save: "error", saveError: String(error) });
  }
}

let known: KnownSections = new Map();
let configReadable = true;
let configQueue: Promise<unknown> = Promise.resolve();

function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const run = configQueue.then(task);
  configQueue = run.catch(() => undefined);
  return run;
}

async function readConfig(
  boardId: string,
): Promise<{ config: BoardConfig | null; error?: string }> {
  try {
    return { config: await backend.loadConfig(boardId) };
  } catch (error) {
    return { config: null, error: String(error) };
  }
}

function configFailed(error: unknown): void {
  useApp.setState({
    save: "error",
    saveError: `board.config.json: ${String(error).replace(/^Error: /, "")}`,
  });
}

function configArrived(
  boardId: string,
  config: BoardConfig | null,
  expected: KnownSections,
): boolean {
  const { board } = useApp.getState();
  if (useApp.getState().boardId !== boardId || !board) return false;
  const trial = {
    ...board,
    cards: structuredClone(board.cards),
    sections: structuredClone(board.sections),
  };
  if (followConfig(trial, heightOf, expected, config?.sections))
    change((draft) => void followConfig(draft, heightOf, expected, config?.sections));
  known = knownOf(config);
  const record = recordOf(known);
  useApp.setState((state) => {
    state.config = config;
    if (state.board && JSON.stringify(state.board.configSections) !== JSON.stringify(record))
      state.board.configSections = record;
  });
  return true;
}

async function writeConfig(boardId: string): Promise<void> {
  const { board } = useApp.getState();
  if (!configReadable || !board || useApp.getState().boardId !== boardId) return;
  const edit = configEdits(board, known);
  if (!edit) return;
  const expected = withEdit(known, edit);
  configArrived(boardId, await backend.updateConfig(boardId, edit), expected);
}

export function editConfig(edit: ConfigEdit): void {
  const boardId = useApp.getState().boardId;
  if (!boardId || !configReadable) return;
  useApp.setState({ config: applyConfigEdit(useApp.getState().config, edit) });
  void inTurn(
    async () => void configArrived(boardId, await backend.updateConfig(boardId, edit), known),
  ).catch(configFailed);
}

function onConfigChanged(boardId: string): void {
  if (boardId !== useApp.getState().boardId) return;
  void inTurn(async () => {
    const { config, error } = await readConfig(boardId);
    if (boardId !== useApp.getState().boardId) return;
    configReadable = !error;
    if (error) return configFailed(error);
    if (configArrived(boardId, config, known)) saveSoon();
  });
}

function followLoadedConfig(board: Board, config: BoardConfig | null, error?: string): boolean {
  configReadable = !error;
  known = knownFromRecord(board.configSections);
  if (error) return false;
  const changed = followConfig(board, heightOf, known, config?.sections);
  known = knownOf(config);
  const record = recordOf(known);
  const recordChanged = JSON.stringify(board.configSections) !== JSON.stringify(record);
  board.configSections = record;
  return changed || recordChanged;
}

export function currentBoardId(): string {
  const id = useApp.getState().boardId;
  if (!id) throw new Error("no board is open");
  return id;
}

export async function refreshBoards(): Promise<void> {
  await boardsArrived(await backend.listBoards());
}

async function boardsArrived(boards: BoardInfo[]): Promise<void> {
  useApp.setState({ boards });
  const open = useApp.getState().boardId;
  if (!open || boards.some((board) => board.id === open)) return;
  const now = await backend.listBoards();
  useApp.setState({ boards: now });
  if (useApp.getState().boardId === open && !now.some((board) => board.id === open))
    await boardGone(open, now);
}

async function boardGone(id: string, boards: BoardInfo[]): Promise<void> {
  const name = useApp.getState().board?.name ?? id;
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  useApp.setState({ board: null, boardId: null });
  let next: string | undefined;
  for (let at = parentBoard(id); at && !next; at = parentBoard(at))
    if (boards.some((board) => board.id === at)) next = at;
  next ??= boards[0]?.id ?? (await backend.createBoard(null, "My first board"));
  await openBoard(next);
  showGoneNotice(
    `“${name}” was deleted outside the app, so ${useApp.getState().board?.name ?? "another board"} is shown instead.`,
  );
}

let goneTimer: number | undefined;

function showGoneNotice(text: string): void {
  window.clearTimeout(goneTimer);
  useApp.setState({ notice: text });
  goneTimer = window.setTimeout(
    () => useApp.getState().notice === text && useApp.setState({ notice: "" }),
    6000,
  );
}

function onBoardRenamed(boardId: string, name: string): void {
  if (boardId !== useApp.getState().boardId) return;
  useApp.setState((state) => {
    if (state.board) state.board.name = name;
    const listed = state.boards.find((board) => board.id === boardId);
    if (listed) listed.name = name;
  });
}

function recheck(): void {
  const boardId = useApp.getState().boardId;
  void backend.recheck(boardId).catch(() => undefined);
  void refreshBoards().catch(() => undefined);
}

const TICK = 5000;
let lastTick = Date.now();
window.setInterval(() => {
  const now = Date.now();
  if (now - lastTick > 4 * TICK) recheck();
  lastTick = now;
}, TICK);
window.addEventListener("focus", recheck);
document.addEventListener(
  "visibilitychange",
  () => document.visibilityState === "visible" && recheck(),
);

export async function openBoard(id: string, fromHistory = false): Promise<void> {
  const leaving = useApp.getState().boardId;
  const reading = useApp.getState().open;
  await saveNow();
  if (leaving && reading?.type === "card")
    await backend.sealNote(leaving, reading.id).catch(() => undefined);
  try {
    const board = await backend.loadBoard(id);
    const { config, error: configError } = await inTurn(() => readConfig(id));
    forgetHeights();
    drawn = false;
    laidOut.clear();
    forgetNoteTitles();
    const migrated = migrateMembership(board, heightOf);
    let unsaved = followLoadedConfig(board, config, configError) || migrated;
    placeLoadedCards(board, heightOf, defaultSectionOf(config, board));
    unsaved ||= !configError && configEdits(board, known) !== null;
    unsaved = layOut(board, config, null) || unsaved;
    savedWords = new Map();
    rememberSaved(board);
    past = [{ snap: snapshot(board) }];
    future = [];
    resetView(board.view);
    const history = fromHistory
      ? useApp.getState().history
      : visited(useApp.getState().history, leaving, id);
    const recent = withRecent(useApp.getState().recent, { type: "board", id });
    useApp.setState({
      status: "ready",
      error: "",
      boardId: id,
      board,
      config,
      history,
      recent,
      selected: [],
      open: null,
      editing: null,
      preview: true,
      search: "",
      save: "saved",
      canUndo: false,
      canRedo: false,
      layout: "estimated",
    });
    noteLayout();
    if (configError) configFailed(configError);
    if (unsaved) saveSoon();
    localStorage.setItem(LAST_BOARD, id);
    await refreshBoards();
  } catch (error) {
    useApp.setState({ status: "error", error: String(error) });
  }
}

export async function start(): Promise<void> {
  try {
    useApp.setState({ workspace: await backend.workspacePath() });
    let boards = await backend.listBoards();
    if (!boards.length) {
      await backend.createBoard(null, "My first board");
      boards = await backend.listBoards();
    }
    const named = await backend.namedBoard();
    const last = localStorage.getItem(LAST_BOARD);
    const [first] = boards;
    if (!first) throw new Error("there are no boards");
    await openBoard(named ?? boards.find((b) => b.id === last)?.id ?? first.id);
  } catch (error) {
    useApp.setState({ status: "error", error: String(error) });
  }
}

function onBoardHealth(boardId: string, problem: string | null): void {
  if (boardId !== useApp.getState().boardId) return;
  if (problem !== null) useApp.setState({ save: "error", saveError: problem });
  else if (useApp.getState().save === "error") saveSoon();
}

function onNotesChanged(boardId: string, changes: OutsideChange[]): void {
  if (boardId !== useApp.getState().boardId) return;
  void inTurn(async () => {
    const { board: shown, config } = useApp.getState();
    if (boardId !== useApp.getState().boardId || !shown) return;
    const followed = changes.filter(
      (outside) => outside.type === "added" || !writtenHere(shown, outside.id),
    );
    change((board) =>
      applyOutsideChanges(board, heightOf, followed, Date.now(), defaultSectionOf(config, board)),
    );
    const now = useApp.getState().board;
    if (now)
      rememberSaved(
        now,
        followed.map((outside) => outside.id),
      );
  });
}

backend.onNotesChanged(onNotesChanged);
backend.onConfigChanged(onConfigChanged);
backend.onBoardsChanged((boards) => void boardsArrived(boards));
backend.onBoardRenamed(onBoardRenamed);
backend.onBoardHealth(onBoardHealth);
onViewChange(() => useApp.getState().board && saveSoon());

const laidOut = new Map<string, number>();
let layoutFrame = 0;

function layOut(
  board: Board,
  config: BoardConfig | null,
  editing: string | null,
  tidy?: ReadonlyMap<string | null, Partial<Intent>>,
): boolean {
  const open = board.ui.openStacks ?? {};
  const moved = relayout(board, {
    ...layoutsOf(config),
    heights: heightOf,
    laidOut: (id) => laidOut.get(id),
    ...(editing ? { frozen: new Set([editing]) } : {}),
    ...(tidy === undefined ? {} : { tidy }),
    openStacks: (section, name) => !!open[stackKey(section, name)],
  });
  for (const [id, card] of Object.entries(board.cards))
    if (!card.deleted) laidOut.set(id, heightOf(id));
  return moved;
}

function relayoutSoon(): void {
  if (layoutFrame) return;
  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = 0;
    if (!gesture.active) adjust(() => undefined);
    noteLayout();
  });
}

function shownCardsLaidOut(board: Board | null): boolean {
  if (!board || layoutFrame) return false;
  const stacks = stackIndex(board).ofCard;
  return Object.entries(board.cards).every(([id, card]) => {
    const stack = stacks.get(id);
    if (card.deleted || (stack && !stack.open && stack.cards[0] !== id)) return true;
    const height = measuredHeight(id);
    return height !== undefined && laidOut.get(id) === height;
  });
}

function noteLayout(): void {
  const layout = shownCardsLaidOut(useApp.getState().board) ? "settled" : "estimated";
  if (useApp.getState().layout !== layout) useApp.setState({ layout });
}

onHeightChange(() => {
  noteLayout();
  if (gesture.active) return;
  if (drawn) return relayoutSoon();
  window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    drawn = true;
    const board = useApp.getState().board;
    for (const [id, card] of Object.entries(board?.cards ?? {}))
      if (!card.deleted) laidOut.set(id, heightOf(id));
    settle();
  }, 120);
});

useApp.subscribe((state, previous) => {
  if (
    state.config === previous.config ||
    state.boardId !== previous.boardId ||
    !state.board ||
    !previous.config
  )
    return;
  queueMicrotask(() => useApp.getState().boardId === state.boardId && change(() => undefined));
});

export function tidyNow(section: string | null): void {
  change(
    (draft) =>
      void layOut(
        draft,
        useApp.getState().config,
        useApp.getState().editing,
        new Map([[section, {}]]),
      ),
  );
}

const carriedOut = new Set<string>();

function carryOutRequests(): void {
  const { board, config, boardId } = useApp.getState();
  const waiting = (config?.requests ?? []).filter(
    (request) => typeof request?.id === "string" && !carriedOut.has(request.id),
  );
  if (!board || !boardId || !waiting.length) return;
  for (const request of waiting) carriedOut.add(request.id);
  const tidies = waiting.filter((request) => request.kind === "tidy" && !expired(request));
  const once = new Map<string | null, Partial<Intent>>(
    tidies.map((request) => [
      request.target && board.sections[request.target] ? request.target : null,
      readIntent(request.layout),
    ]),
  );
  if (tidies.length) change((draft) => layOut(draft, config, useApp.getState().editing, once));
  editConfig({ removedRequests: waiting.map((request) => request.id) });
}

useApp.subscribe((state, previous) => {
  if (state.config !== previous.config && state.config?.requests?.length && state.board)
    queueMicrotask(carryOutRequests);
});

export function settle(): void {
  adjust(() => undefined);
}

window.addEventListener("beforeunload", () => {
  if (saveTimer !== undefined || useApp.getState().save === "error") void saveNow();
});
