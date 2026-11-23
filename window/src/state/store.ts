import { create } from "zustand";
import type { BoardId } from "../bindings/BoardId";
import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { Events } from "../bindings/Calls";
import type { Canvas } from "../bindings/Canvas";
import type { DraftSection } from "../bindings/DraftSection";
import type { NoteCard } from "../bindings/NoteCard";
import type { NoteId } from "../bindings/NoteId";
import type { Outcome } from "../bindings/Outcome";
import type { Place } from "../bindings/Place";
import type { SectionId } from "../bindings/SectionId";
import { type Answer, call, listen, runsInDesktopShell } from "../bridge/desktop";
import { applyEvents, withKeptCards } from "../domain/board";
import { type CloseEvent, type Closing, NOT_CLOSING, stepClose } from "../domain/closing";
import {
  beginEditing,
  closeVerdict,
  type EditEffect,
  type EditEvent,
  type EditSession,
  stepEdit,
} from "../domain/editSession";
import { unreachable } from "../domain/exhaustive";
import {
  type Context,
  type Dropped,
  type Input,
  type InputEvent,
  type InteractionEffect,
  START,
  step,
} from "../domain/interaction";
import { boundsOf, NOTHING_HELD } from "../domain/layout";
import { layoutEngine } from "../domain/layoutEngine";
import {
  type ErrorKind,
  NOTICE_MS,
  type Notice,
  sentenceOf,
  staysUntilDismissed,
} from "../domain/notices";
import {
  joined,
  NOTHING_DROPPED,
  type Placement,
  placementOf,
  shownPlacing,
  withoutNotes,
} from "../domain/placement";
import { DEFAULT_VIEW, inSight, sameView, opened as usableView } from "../domain/view";

export const SAVE_PAUSE_MS = 700;
export const VIEW_SAVE_PAUSE_MS = 500;
export const NUDGE_REST_MS = 500;
const GLIDE_MS = 420;
const CLOSE_WAIT_MS = 5_000;
const CLOSE_SEND_ROUNDS = 2;
const UNSAVED_ON_CLOSE = "Whiteboard did not quit, because typed text could not be saved.";
const NO_ANSWER_ON_CLOSE = "Whiteboard did not quit, because a save got no answer in time.";

type BoardUpdate = Events["board"];
type BoardHealth = Events["boardHealth"];

export type BoardState =
  | { readonly kind: "opening" }
  | {
      readonly kind: "open";
      readonly snapshot: BoardSnapshot;
      readonly problem: string | null;
    }
  | { readonly kind: "failed"; readonly error: ErrorKind; readonly path: string | null }
  | { readonly kind: "preview" };

export type WindowState = {
  readonly board: BoardState;
  readonly input: Input;
  readonly gliding: boolean;
  readonly sessions: ReadonlyMap<NoteId, EditSession>;
  readonly heights: ReadonlyMap<NoteId, number>;
  readonly placing: readonly Placement[];
  readonly notice: Notice | null;
};

export const useWindow = create<WindowState>(() => ({
  board: { kind: "opening" },
  input: START,
  gliding: false,
  sessions: new Map(),
  heights: new Map(),
  placing: [],
  notice: null,
}));

const saveTimers = new Map<NoteId, ReturnType<typeof setTimeout>>();
let glideTimer: ReturnType<typeof setTimeout> | undefined;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;

function openSnapshot(): BoardSnapshot | null {
  const board = useWindow.getState().board;
  return board.kind === "open" ? board.snapshot : null;
}

function withSession(note: NoteId, session: EditSession | null): void {
  useWindow.setState((state) => {
    const sessions = new Map(state.sessions);
    if (session === null) {
      sessions.delete(note);
    } else {
      sessions.set(note, session);
    }
    return { sessions };
  });
}

function cancelSave(note: NoteId): void {
  const timer = saveTimers.get(note);
  if (timer !== undefined) {
    clearTimeout(timer);
    saveTimers.delete(note);
  }
}

function showNotice(notice: Notice): void {
  clearTimeout(noticeTimer);
  useWindow.setState({ notice });
  if (!staysUntilDismissed(notice)) {
    noticeTimer = setTimeout(() => {
      if (useWindow.getState().notice === notice) {
        useWindow.setState({ notice: null });
      }
    }, NOTICE_MS);
  }
}

function applyUpdate(update: BoardUpdate): void {
  const board = useWindow.getState().board;
  if (board.kind !== "open" || board.snapshot.board.id !== update.board) {
    return;
  }
  const before = board.snapshot;
  useWindow.setState({ board: { ...board, snapshot: applyEvents(before, update.events) } });
  for (const event of update.events) {
    switch (event.type) {
      case "noteChanged":
        edit(event.note.id, { type: "changedOutside", body: event.note.body });
        break;
      case "noteRemoved": {
        const card = before.notes.find((note) => note.id === event.note);
        if (card !== undefined) {
          edit(event.note, { type: "removed", card });
        }
        if (!useWindow.getState().sessions.has(event.note)) {
          input({ type: "noteRemoved", note: event.note });
        }
        break;
      }
      case "sectionsChanged":
      case "tagsChanged":
      case "straysChanged":
      case "canvasChanged":
        break;
      default:
        unreachable(event);
    }
  }
}

function applyHealth(health: BoardHealth): void {
  const board = useWindow.getState().board;
  if (board.kind === "open" && board.snapshot.board.id === health.board) {
    useWindow.setState({ board: { ...board, problem: health.problem } });
  }
}

async function save(note: NoteId, base: string, to: string): Promise<void> {
  const snapshot = openSnapshot();
  if (snapshot === null) {
    return;
  }
  const answer = await call("apply", {
    board: snapshot.board.id,
    op: { type: "editNote", note, edit: { title: null, body: { type: "set", base, to } } },
  });
  switch (answer.kind) {
    case "replied":
      settle(snapshot.board.id, note, answer.reply);
      break;
    case "failed":
      edit(note, { type: "failed", error: answer.failure.kind });
      break;
    default:
      unreachable(answer);
  }
}

function settle(board: BoardId, note: NoteId, outcome: Outcome): void {
  switch (outcome.type) {
    case "applied":
      applyUpdate({ board, events: [{ type: "noteChanged", note: outcome.note }] });
      edit(note, { type: "applied", body: outcome.note.body });
      break;
    case "conflict":
      edit(note, { type: "conflict", current: outcome.current.body });
      break;
    case "sectionAdded":
    case "placed":
    case "placeConflict":
    case "sectionsChanged":
    case "sectionConflict":
    case "boardChanged":
    case "boardConflict":
      break;
    default:
      unreachable(outcome);
  }
}

let landings: Promise<void> = Promise.resolve();

export function shownBoard(
  snapshot: BoardSnapshot,
  sessions: ReadonlyMap<NoteId, EditSession>,
  placing: readonly Placement[],
): BoardSnapshot {
  return shownPlacing(withKeptCards(snapshot, sessions.values()), placing);
}

function planned(cards: readonly Dropped[]): Placement | null {
  const state = useWindow.getState();
  if (state.board.kind !== "open") {
    return null;
  }
  const shown = shownBoard(state.board.snapshot, state.sessions, state.placing);
  const placement = placementOf(shown, state.heights, cards);
  useWindow.setState({ placing: [...state.placing, placement] });
  return placement;
}

function send(placement: Placement): void {
  const board = openSnapshot()?.board.id;
  if (board === undefined) {
    useWindow.setState((state) => ({
      placing: state.placing.filter((entry) => entry !== placement),
    }));
    return;
  }
  landings = landings.then(() => land(board, placement));
}

function drop(cards: readonly Dropped[]): void {
  sendNudges();
  const placement = planned(cards);
  if (placement !== null) {
    send(placement);
  }
}

let nudges: readonly Placement[] = [];
let nudgeTimer: ReturnType<typeof setTimeout> | undefined;

function nudge(cards: readonly Dropped[]): void {
  const placement = planned(cards);
  if (placement === null) {
    return;
  }
  nudges = [...nudges, placement];
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(sendNudges, NUDGE_REST_MS);
}

function sendNudges(): void {
  clearTimeout(nudgeTimer);
  if (nudges.length === 0) {
    return;
  }
  const parts = nudges;
  nudges = [];
  const whole = joined(parts);
  useWindow.setState((state) => ({
    placing: [...state.placing.filter((entry) => !parts.includes(entry)), whole],
  }));
  send(whole);
}

async function canvasSettled(): Promise<void> {
  sendNudges();
  await Promise.all([landings, saveViewNow()]);
}

function placeFrom(card: NoteCard): Place | null {
  return card.section === null
    ? null
    : {
        section: { type: "id", id: card.section },
        stack: card.stack ?? null,
        order: card.order ?? null,
      };
}

async function moveInto(
  board: BoardId,
  card: NoteCard,
  to: SectionId | null,
  placement: Placement,
): Promise<boolean> {
  const answer = await call("apply", {
    board,
    op: {
      type: "moveNote",
      note: card.id,
      place: {
        base: placeFrom(card),
        to: { section: to === null ? null : { type: "id", id: to }, stack: null, order: null },
      },
    },
  });
  switch (answer.kind) {
    case "replied":
      switch (answer.reply.type) {
        case "applied":
          applyUpdate({ board, events: [{ type: "noteChanged", note: answer.reply.note }] });
          return true;
        case "conflict":
          applyUpdate({ board, events: [{ type: "noteChanged", note: answer.reply.current }] });
          return false;
        default:
          return false;
      }
    case "failed":
      if (answer.failure.kind === "noteNotFound") {
        sayRemoved(placement, card.id);
      } else {
        showNotice({ kind: "notMoved", error: answer.failure.kind });
      }
      return false;
    default:
      return unreachable(answer);
  }
}

type PlacedBy = "hand" | "layout";

async function placeWhatIsLeft(board: BoardId, placement: Placement, by: PlacedBy): Promise<void> {
  let left = placement;
  for (;;) {
    const answer = await call("apply", {
      board,
      op: { type: "placeCards", cards: [...left.cards], sections: [...left.sections] },
    });
    const gone =
      answer.kind === "failed" && answer.failure.kind === "noteNotFound"
        ? answer.failure.note
        : null;
    if (gone === null || !left.cards.some((card) => card.note === gone)) {
      settlePlacement(board, answer, by);
      return;
    }
    sayRemoved(placement, gone);
    left = withoutNotes(left, new Set([gone]));
    if (left.cards.length === 0 && left.sections.length === 0) {
      return;
    }
  }
}

function sayRemoved(placement: Placement, note: NoteId): void {
  const title = placement.dropped.get(note);
  if (title !== undefined) {
    showNotice({ kind: "placeOfRemoved", title });
  }
}

function settlePlacement(board: BoardId, answer: Answer<"apply">, by: PlacedBy): void {
  switch (answer.kind) {
    case "replied":
      switch (answer.reply.type) {
        case "placed":
          applyUpdate({ board, events: [{ type: "canvasChanged", canvas: answer.reply.canvas }] });
          break;
        case "placeConflict":
          applyUpdate({ board, events: [{ type: "canvasChanged", canvas: answer.reply.current }] });
          if (by === "hand") {
            showNotice({ kind: "placesNotKept", why: "changedElsewhere" });
          }
          break;
        default:
          break;
      }
      if (by === "layout" && answer.reply.type !== "placed") {
        givenRefusedOn = openSnapshot()?.canvas ?? null;
      }
      break;
    case "failed":
      if (by === "hand") {
        showNotice({ kind: "placesNotKept", why: "notWritten" });
      } else {
        givenRefusedOn = openSnapshot()?.canvas ?? null;
      }
      break;
    default:
      unreachable(answer);
  }
}

function notesNow(board: BoardId): ReadonlyMap<NoteId, NoteCard> {
  const now = openSnapshot();
  return new Map(now?.board.id === board ? now.notes.map((note) => [note.id, note]) : []);
}

async function land(board: BoardId, placement: Placement, by: PlacedBy = "hand"): Promise<void> {
  try {
    const left = new Set<NoteId>();
    for (const [moved, to] of placement.moves) {
      const note = notesNow(board).get(moved);
      if (note?.section === to) {
        continue;
      }
      if (note === undefined || !(await moveInto(board, note, to, placement))) {
        left.add(moved);
      }
    }
    const present = notesNow(board);
    for (const card of placement.cards) {
      if (!present.has(card.note)) {
        left.add(card.note);
      }
    }
    for (const note of placement.dropped.keys()) {
      if (!present.has(note)) {
        sayRemoved(placement, note);
      }
    }
    const kept = withoutNotes(placement, left);
    if ((kept.cards.length > 0 || kept.sections.length > 0) && openSnapshot()?.board.id === board) {
      await placeWhatIsLeft(board, kept, by);
    }
  } finally {
    useWindow.setState((state) => ({
      placing: state.placing.filter((entry) => entry !== placement),
    }));
  }
}

function draftSection(card: NoteCard): DraftSection {
  return card.section === null
    ? { type: "noSection" }
    : { type: "named", section: { type: "id", id: card.section } };
}

async function restore(note: NoteId, card: NoteCard, body: string): Promise<void> {
  const snapshot = openSnapshot();
  if (snapshot === null) {
    return;
  }
  const answer = await call("apply", {
    board: snapshot.board.id,
    op: {
      type: "addNote",
      draft: { title: card.title, body, section: draftSection(card), tags: card.tags, source: "" },
    },
  });
  switch (answer.kind) {
    case "replied":
      if (answer.reply.type === "applied") {
        applyUpdate({
          board: snapshot.board.id,
          events: [{ type: "noteChanged", note: answer.reply.note }],
        });
      }
      edit(note, { type: "restored" });
      break;
    case "failed":
      edit(note, { type: "failed", error: answer.failure.kind });
      break;
    default:
      unreachable(answer);
  }
}

function runEditEffect(note: NoteId, effect: EditEffect): void {
  switch (effect.type) {
    case "send":
      cancelSave(note);
      void save(effect.note, effect.base, effect.to);
      break;
    case "restore":
      void restore(note, effect.card, effect.body);
      break;
    case "saveLater":
      cancelSave(note);
      saveTimers.set(
        note,
        setTimeout(() => {
          saveTimers.delete(note);
          edit(note, { type: "saveDue" });
        }, SAVE_PAUSE_MS),
      );
      break;
    case "cancelSave":
      cancelSave(note);
      break;
    case "stayOpen":
      input({ type: "editorKept", note });
      break;
    case "end":
      cancelSave(note);
      withSession(note, null);
      if (openSnapshot()?.notes.some((card) => card.id === note) !== true) {
        input({ type: "noteRemoved", note });
      }
      break;
    case "notice":
      showNotice(effect.notice);
      break;
    default:
      unreachable(effect);
  }
}

export function edit(note: NoteId, event: EditEvent): void {
  const session = useWindow.getState().sessions.get(note);
  if (session === undefined) {
    return;
  }
  const next = stepEdit(session, event);
  withSession(note, next.session);
  for (const effect of next.effects) {
    runEditEffect(note, effect);
  }
}

let focusMover: ((backwards: boolean) => void) | null = null;

export function moveFocusWith(mover: (backwards: boolean) => void): () => void {
  focusMover = mover;
  return () => {
    if (focusMover === mover) {
      focusMover = null;
    }
  };
}

function runInteractionEffect(effect: InteractionEffect): void {
  switch (effect.type) {
    case "editorOpened": {
      const session = useWindow.getState().sessions.get(effect.note);
      if (session !== undefined) {
        withSession(effect.note, { ...session, open: true });
        return;
      }
      const card = openSnapshot()?.notes.find((note) => note.id === effect.note);
      if (card !== undefined) {
        withSession(effect.note, beginEditing(effect.note, card.body));
      }
      break;
    }
    case "editorClosed":
      edit(effect.note, { type: "closed" });
      break;
    case "moveFocus":
      focusMover?.(effect.backwards);
      break;
    case "glide":
      clearTimeout(glideTimer);
      useWindow.setState({ gliding: true });
      glideTimer = setTimeout(() => useWindow.setState({ gliding: false }), GLIDE_MS);
      break;
    case "dropped":
      drop(effect.cards);
      break;
    case "nudged":
      nudge(effect.cards);
      break;
    default:
      unreachable(effect);
  }
}

const NO_BOARD: Context = {
  boardShown: false,
  viewport: { width: 0, height: 0 },
  bounds: null,
  cards: [],
  frames: [],
};

let shownCanvas: (() => Context) | null = null;

export function showCanvas(read: () => Context): () => void {
  shownCanvas = read;
  return () => {
    if (shownCanvas === read) {
      shownCanvas = null;
    }
  };
}

export function input(event: InputEvent, context: Context = shownCanvas?.() ?? NO_BOARD): boolean {
  const before = useWindow.getState().input;
  const next = step(before, event, context);
  if (next.state !== before) {
    const glides = next.effects.some((effect) => effect.type === "glide");
    const pressed =
      next.state.interaction.kind === "pressing" && before.interaction.kind !== "pressing";
    if (pressed && !glides) {
      clearTimeout(glideTimer);
    }
    useWindow.setState(
      glides
        ? { input: next.state, gliding: true }
        : pressed
          ? { input: next.state, gliding: false }
          : { input: next.state },
    );
  }
  for (const effect of next.effects) {
    runInteractionEffect(effect);
  }
  return next.state !== before || next.effects.length > 0;
}

export function measured(sizes: readonly (readonly [NoteId, number])[]): void {
  const heights = useWindow.getState().heights;
  const changed = sizes.filter(([note, height]) => heights.get(note) !== height);
  if (changed.length === 0) {
    return;
  }
  const next = new Map(heights);
  for (const [note, height] of changed) {
    next.set(note, height);
  }
  useWindow.setState({ heights: next });
}

export function dismissNotice(): void {
  clearTimeout(noticeTimer);
  useWindow.setState({ notice: null });
}

function sessionsChange(until: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(done, Math.max(0, until - Date.now()));
    const unsubscribe = useWindow.subscribe((state, before) => {
      if (state.sessions !== before.sessions) {
        done();
      }
    });
  });
}

function stayOpen(reason: string): Promise<unknown> {
  const shown = useWindow.getState().notice;
  const failure = shown === null ? null : sentenceOf(shown);
  const text = failure === null || failure === reason ? reason : `${reason} ${failure}`;
  showNotice({ kind: "notQuit", text });
  return call("answerClose", { type: "stay" });
}

export function quitWithoutSaving(): void {
  void call("answerClose", { type: "leave" });
}

let closing: Closing = NOT_CLOSING;

function close(event: CloseEvent): void {
  const next = stepClose(closing, event);
  closing = next.state;
  if (next.answer) {
    void answerClose();
  }
}

async function answerClose(): Promise<void> {
  try {
    const deadline = Date.now() + CLOSE_WAIT_MS;
    let rounds = 0;
    for (;;) {
      const verdict = closeVerdict(useWindow.getState().sessions.values());
      switch (verdict.kind) {
        case "leave":
          await canvasSettled();
          await call("answerClose", { type: "leave" });
          return;
        case "stay":
          await stayOpen(verdict.reason);
          return;
        case "send":
          if (rounds === CLOSE_SEND_ROUNDS) {
            await stayOpen(UNSAVED_ON_CLOSE);
            return;
          }
          rounds += 1;
          for (const note of verdict.notes) {
            edit(note, { type: "saveDue" });
          }
          break;
        case "wait":
          if (Date.now() >= deadline) {
            await stayOpen(NO_ANSWER_ON_CLOSE);
            return;
          }
          await sessionsChange(deadline);
          break;
        default:
          unreachable(verdict);
      }
    }
  } finally {
    close({ type: "answered" });
  }
}

let viewTimer: ReturnType<typeof setTimeout> | undefined;
let saveViewNow: () => Promise<unknown> = () => Promise.resolve();

function saveViewWhenItRests(board: BoardId): void {
  let saved = useWindow.getState().input.view;
  saveViewNow = () => {
    clearTimeout(viewTimer);
    const view = useWindow.getState().input.view;
    if (openSnapshot()?.board.id !== board || sameView(view, saved)) {
      return Promise.resolve();
    }
    saved = view;
    return call("apply", { board, op: { type: "saveView", view } });
  };
  useWindow.subscribe((state, before) => {
    if (state.input.view !== before.input.view) {
      clearTimeout(viewTimer);
      viewTimer = setTimeout(() => void saveViewNow(), VIEW_SAVE_PAUSE_MS);
    }
  });
}

let givenRefusedOn: Canvas | null = null;

let givenCheck: ReturnType<typeof setTimeout> | undefined;

function storeGivenPlacesSoon(): void {
  if (givenCheck === undefined) {
    givenCheck = setTimeout(() => {
      givenCheck = undefined;
      storeGivenPlaces();
    }, 0);
  }
}

function storeGivenPlaces(): void {
  const state = useWindow.getState();
  if (
    state.board.kind !== "open" ||
    state.placing.length > 0 ||
    state.input.interaction.kind === "draggingCards" ||
    givenRefusedOn === state.board.snapshot.canvas
  ) {
    return;
  }
  const snapshot = state.board.snapshot;
  if (!snapshot.notes.every((note) => state.heights.has(note.id))) {
    return;
  }
  const drawn = layoutEngine.arrange(
    shownBoard(snapshot, state.sessions, state.placing),
    state.heights,
    NOTHING_HELD,
  );
  if (!drawn.settled || (drawn.given.cards.length === 0 && drawn.given.sections.length === 0)) {
    return;
  }
  const placement: Placement = { ...drawn.given, moves: new Map(), dropped: NOTHING_DROPPED };
  useWindow.setState({ placing: [placement] });
  const board = snapshot.board.id;
  landings = landings.then(() => land(board, placement, "layout"));
}

function windowSize(): { width: number; height: number } {
  return { width: globalThis.innerWidth ?? 0, height: globalThis.innerHeight ?? 0 };
}

let started = false;

export async function start(): Promise<void> {
  if (started) {
    return;
  }
  started = true;
  if (!runsInDesktopShell()) {
    useWindow.setState({ board: { kind: "preview" } });
    return;
  }
  const early: BoardUpdate[] = [];
  let opened = false;
  listen("boardHealth", applyHealth);
  listen("closeRequested", () => close({ type: "requested" }));
  listen("board", (update) => {
    if (opened) {
      applyUpdate(update);
    } else {
      early.push(update);
    }
  });
  const answer = await call("openBoard", { board: null });
  switch (answer.kind) {
    case "replied": {
      const snapshot = answer.reply;
      const events = early
        .filter((update) => update.board === snapshot.board.id)
        .flatMap((update) => update.events);
      const view = inSight(
        usableView(snapshot.view ?? DEFAULT_VIEW),
        boundsOf(layoutEngine.arrange(snapshot, new Map(), NOTHING_HELD)),
        windowSize(),
      );
      input({ type: "boardReplaced", view });
      useWindow.setState({
        board: { kind: "open", snapshot: applyEvents(snapshot, events), problem: null },
      });
      opened = true;
      saveViewWhenItRests(snapshot.board.id);
      useWindow.subscribe(storeGivenPlacesSoon);
      storeGivenPlacesSoon();
      break;
    }
    case "failed":
      useWindow.setState({
        board: { kind: "failed", error: answer.failure.kind, path: answer.failure.path },
      });
      break;
    default:
      unreachable(answer);
  }
}
