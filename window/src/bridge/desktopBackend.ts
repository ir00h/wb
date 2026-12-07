import type { BoardId } from "../bindings/BoardId";
import type { Calls, Events } from "../bindings/Calls";
import type { ListedBoard } from "../bindings/ListedBoard";
import type { NoteId } from "../bindings/NoteId";
import type { BoardConfig } from "../domain/config";
import type { Board, BoardInfo, Card, NoteContent, OutsideChange } from "../domain/types";
import { normalizeBoard } from "../domain/types";
import type { Backend } from "./Backend";
import type { Answer, CallName, EventName } from "./desktop";
import { call, listen } from "./desktop";

export interface ShellChannel {
  call<K extends CallName>(kind: K, args: Calls[K]["args"]): Promise<Answer<K>>;
  listen<K extends EventName>(name: K, handler: (payload: Events[K]) => void): () => void;
}

export class ShellError extends Error {
  override toString(): string {
    return this.message;
  }
}

const boardId = (id: string): BoardId => id as BoardId;
const noteId = (id: string): NoteId => id as NoteId;

const BASE64_CHUNK = 0x8000;

export function toBase64(bytes: Uint8Array): string {
  let letters = "";
  for (let at = 0; at < bytes.length; at += BASE64_CHUNK)
    letters += String.fromCharCode(...bytes.subarray(at, at + BASE64_CHUNK));
  return btoa(letters);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
}

const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const asBoard = (reply: unknown): Board => normalizeBoard(reply as Partial<Board>);

const isLive = (card: Card | undefined): card is Card => card !== undefined && !card.deleted;

const sectionOf = (card: Card): string => card.sectionPath ?? "";

function contentOf(card: Card): NoteContent {
  return {
    tags: [...card.tags],
    title: card.title,
    body: card.body,
    source: card.source,
    ...(card.kind ? { kind: card.kind } : {}),
    ...(card.extra?.length
      ? { extra: card.extra.map(([key, value]): [string, string] => [key, value]) }
      : {}),
    ...(card.board ? { board: card.board } : {}),
    ...(card.stack ? { stack: card.stack } : {}),
    ...(typeof card.order === "number" ? { order: card.order } : {}),
    ...(typeof card.created === "number" ? { created: card.created } : {}),
  };
}

function saysTheSame(a: Card, b: Card): boolean {
  const { created: _a, ...left } = contentOf(a);
  const { created: _b, ...right } = contentOf(b);
  return JSON.stringify(left) === JSON.stringify(right) && sectionOf(a) === sectionOf(b);
}

function outsideChanges(before: Board, after: Board): OutsideChange[] {
  const changes: OutsideChange[] = [];
  for (const [id, card] of Object.entries(after.cards)) {
    const was = before.cards[id];
    if (!isLive(card)) continue;
    if (!isLive(was))
      changes.push({
        type: "added",
        id,
        ...contentOf(card),
        ...(card.sectionPath ? { section: card.sectionPath } : {}),
      });
    else if (!saysTheSame(was, card))
      changes.push({
        type: "updated",
        id,
        ...contentOf(card),
        ...(sectionOf(was) === sectionOf(card) ? {} : { section: sectionOf(card) }),
      });
  }
  for (const [id, card] of Object.entries(before.cards))
    if (isLive(card) && !isLive(after.cards[id])) changes.push({ type: "removed", id });
  return changes;
}

const SAVED_CARD_FIELDS = [
  "x",
  "y",
  "w",
  "unplaced",
  "deleted",
  "section",
  "sectionPath",
  "kind",
  "tags",
  "title",
  "body",
  "source",
  "board",
  "extra",
  "stack",
  "order",
] as const satisfies readonly (keyof Card)[];

const SAVED_BOARD_PARTS = [
  "sections",
  "view",
  "ui",
  "configSections",
] as const satisfies readonly (keyof Board)[];

const byKey = (_key: string, value: unknown): unknown =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value;

const sameJson = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a, byKey) === JSON.stringify(b, byKey);

const sameCard = (card: Card, was: Card | undefined): boolean =>
  was !== undefined && SAVED_CARD_FIELDS.every((key) => sameJson(card[key], was[key]));

function changesSince(board: Board, copy: Board | undefined): Partial<Board> {
  if (!copy) return board;
  const changes: Partial<Board> = {
    ...(board.version === undefined ? {} : { version: board.version }),
    name: board.name,
    cards: Object.fromEntries(
      Object.entries(board.cards).filter(([id, card]) => !sameCard(card, copy.cards[id])),
    ),
  };
  for (const part of SAVED_BOARD_PARTS)
    if (!sameJson(board[part], copy[part])) Object.assign(changes, { [part]: board[part] });
  return changes;
}

const changesNothing = (changes: Partial<Board>, copy: Board | undefined): boolean =>
  copy !== undefined &&
  changes.version === copy.version &&
  Object.keys(changes.cards ?? {}).length === 0 &&
  SAVED_BOARD_PARTS.every((part) => !(part in changes));

function remembered(board: Board): Board {
  const kept = structuredClone(board);
  for (const [id, card] of Object.entries(kept.cards)) if (card.copying) delete kept.cards[id];
  return kept;
}

const listed = ({ id, name, cards, hue }: ListedBoard): BoardInfo => ({
  id,
  name,
  cards,
  ...(hue === null ? {} : { hue }),
});

const within = (id: string, board: string): boolean => board === id || board.startsWith(`${id}/`);

export function desktopBackendOver(channel: ShellChannel, page: EventTarget): Backend {
  const notesHandlers = new Set<(board: string, changes: OutsideChange[]) => void>();
  const configHandlers = new Set<(board: string) => void>();
  const boardsHandlers = new Set<(boards: BoardInfo[]) => void>();
  const renameHandlers = new Set<(board: string, name: string) => void>();
  const healthHandlers = new Set<(board: string, problem: string | null) => void>();
  const cache = new Map<string, Board>();
  const inFlight = new Set<Promise<unknown>>();
  const lastWriteFailed = { save: false, config: false };
  const unreadable = new Map<string, string>();
  let watched: string | null = null;
  let lastList: string | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let waitingReload: Promise<void> | null = null;
  let started = 0;

  async function ask<K extends CallName>(
    kind: K,
    args: Calls[K]["args"],
  ): Promise<Calls[K]["reply"]> {
    started += 1;
    const sent = channel.call(kind, args);
    inFlight.add(sent);
    try {
      const answer = await sent;
      if (answer.kind === "failed") throw new ShellError(answer.failure.message);
      return answer.reply;
    } finally {
      inFlight.delete(sent);
    }
  }

  function inTurn<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  }

  async function written<T>(kind: keyof typeof lastWriteFailed, write: () => Promise<T>) {
    try {
      const reply = await write();
      lastWriteFailed[kind] = false;
      return reply;
    } catch (error) {
      lastWriteFailed[kind] = true;
      throw error;
    }
  }

  function reload(board: string): Promise<void> {
    if (waitingReload) return waitingReload;
    const reloading = inTurn(async () => {
      waitingReload = null;
      const before = cache.get(board);
      if (!before || watched !== board) return;
      const after = asBoard(await ask("loadBoard", { board: boardId(board) }));
      if (watched !== board) return;
      cache.set(board, remembered(after));
      const changes = outsideChanges(before, after);
      if (changes.length) for (const handler of notesHandlers) handler(board, changes);
    });
    waitingReload = reloading;
    return reloading;
  }

  async function fetchBoards(): Promise<BoardInfo[]> {
    return (await ask("listBoards", null)).boards.map(listed);
  }

  async function compareBoards(): Promise<void> {
    const boards = await fetchBoards();
    const open = watched === null ? undefined : boards.find((board) => board.id === watched);
    const cached = watched === null ? undefined : cache.get(watched);
    if (open && cached && open.name !== cached.name) {
      cached.name = open.name;
      for (const handler of renameHandlers) handler(open.id, open.name);
    }
    const seen = JSON.stringify(boards);
    if (seen === lastList) return;
    lastList = seen;
    for (const handler of boardsHandlers) handler(boards);
  }

  const boardsMayHaveChanged = (): void => void compareBoards().catch(() => undefined);

  async function settled(): Promise<void> {
    for (;;) {
      const before = started;
      await Promise.allSettled([queue, ...inFlight]);
      await nextTask();
      if (started === before && inFlight.size === 0) return;
    }
  }

  async function answerClose(): Promise<void> {
    page.dispatchEvent(new Event("beforeunload"));
    await settled();
    const keep = lastWriteFailed.save || lastWriteFailed.config;
    await channel.call("answerClose", { type: keep ? "stay" : "leave" });
  }

  channel.listen("board", (update) => {
    if (update.board !== watched) return;
    const configChanged = update.events.some(
      (event) => event.type === "sectionsChanged" || event.type === "tagsChanged",
    );
    if (configChanged) for (const handler of configHandlers) handler(update.board);
    void reload(update.board)
      .then(compareBoards)
      .catch(() => undefined);
  });
  channel.listen("closeRequested", () => void answerClose());
  channel.listen("boardHealth", ({ board, problem }) => {
    if (problem === null) unreadable.delete(board);
    else unreadable.set(board, problem);
    for (const handler of healthHandlers) handler(board, problem);
  });

  function forgetTheWorkspace(): void {
    cache.clear();
    unreadable.clear();
    watched = null;
    lastList = null;
  }

  return {
    chooseWorkspace: () =>
      inTurn(async () => {
        const chosen = await ask("chooseWorkspace", null);
        if (chosen !== null) forgetTheWorkspace();
        return chosen;
      }),

    foreignWorkspace: () => ask("foreignWorkspace", null),

    namedBoard: () => ask("namedBoard", null),

    workspacePath: () => ask("workspacePath", null),

    async listBoards() {
      const boards = await fetchBoards();
      lastList = JSON.stringify(boards);
      return boards;
    },

    loadBoard: (id) =>
      inTurn(async () => {
        const board = asBoard(await ask("loadBoard", { board: boardId(id) }));
        watched = id;
        cache.set(id, remembered(board));
        return board;
      }),

    saveBoard: (id, board) => {
      const copy = cache.get(id);
      return inTurn(() =>
        written("save", async () => {
          const problem = unreadable.get(id);
          if (problem !== undefined) throw new ShellError(problem);
          const changes = changesSince(board, copy);
          if (!changesNothing(changes, copy))
            await ask("saveBoard", { board: boardId(id), content: changes });
          cache.set(id, remembered(board));
        }),
      );
    },

    loadConfig: async (board) =>
      (await ask("loadConfig", { board: boardId(board) })) as BoardConfig | null,

    updateConfig: (board, edit) =>
      inTurn(() =>
        written(
          "config",
          async () => (await ask("updateConfig", { board: boardId(board), edit })) as BoardConfig,
        ),
      ),

    async createBoard(parent, name) {
      const id = await ask("createBoard", {
        parent: parent === null ? null : boardId(parent),
        name,
      });
      boardsMayHaveChanged();
      return id;
    },

    async deleteBoard(id) {
      await ask("deleteBoard", { board: boardId(id) });
      for (const board of [...cache.keys()]) if (within(id, board)) cache.delete(board);
      if (watched !== null && within(id, watched)) watched = null;
      boardsMayHaveChanged();
    },

    async duplicateBoard(id) {
      const copy = await ask("duplicateBoard", { board: boardId(id) });
      boardsMayHaveChanged();
      return copy;
    },

    async renameBoard(id, name) {
      await ask("renameBoard", { board: boardId(id), name });
      const cached = cache.get(id);
      if (cached) cached.name = name;
      boardsMayHaveChanged();
    },

    noteTitles: (board) => ask("noteTitles", { board: boardId(board) }),

    noteFile: (board, id) => ask("noteFile", { board: boardId(board), note: noteId(id) }),

    async openLink(address) {
      await ask("openLink", { address });
    },

    noteHistory: (board, id) => ask("noteHistory", { board: boardId(board), note: noteId(id) }),

    noteVersion: (board, id, v) =>
      ask("noteVersion", { board: boardId(board), note: noteId(id), v }),

    async sealNote(board, id) {
      await ask("sealNote", { board: boardId(board), note: noteId(id) });
    },

    setHead: (board, id, v) => ask("moveHead", { board: boardId(board), note: noteId(id), v }),

    mergeDraft: (board, id, a, b) =>
      ask("mergeDraft", { board: boardId(board), note: noteId(id), a, b }),

    mergeVersions: (board, id, a, b, text) =>
      ask("mergeVersions", { board: boardId(board), note: noteId(id), a, b, text }),

    copyNotes: (board, to, copies) =>
      ask("copyNotes", { board: boardId(board), to: boardId(to), copies }),

    backlinks: (board, id) => ask("backlinks", { board: boardId(board), note: noteId(id) }),

    searchNotes: (text, except, limit) =>
      ask("searchNotes", { text, except: except === null ? null : boardId(except), limit }),

    saveImage: (board, extension, bytes) =>
      ask("saveImage", { board: boardId(board), extension, bytes: toBase64(bytes) }),

    async readImage(board, name) {
      const picture = await ask("readImage", { board: boardId(board), name });
      return new Blob([fromBase64(picture.bytes)], { type: picture.mediaType });
    },

    openBoardFile: (board, path) => ask("openBoardFile", { board: boardId(board), path }),

    starterRules: (board) => ask("starterRules", { board: boardId(board) }),

    async recheck(board) {
      await Promise.all([
        compareBoards(),
        board !== null && board === watched ? reload(board) : undefined,
      ]);
    },

    onNotesChanged(handler) {
      notesHandlers.add(handler);
      return () => void notesHandlers.delete(handler);
    },

    onConfigChanged(handler) {
      configHandlers.add(handler);
      return () => void configHandlers.delete(handler);
    },

    onBoardsChanged(handler) {
      boardsHandlers.add(handler);
      return () => void boardsHandlers.delete(handler);
    },

    onBoardRenamed(handler) {
      renameHandlers.add(handler);
      return () => void renameHandlers.delete(handler);
    },

    onBoardHealth(handler) {
      healthHandlers.add(handler);
      return () => void healthHandlers.delete(handler);
    },
  };
}

const shell: ShellChannel = { call, listen };

export function desktopBackend(): Backend {
  return desktopBackendOver(shell, window);
}
