import type { BoardConfig } from "../domain/config";
import { applyConfigEdit, boardHue } from "../domain/config";
import { newId } from "../domain/ids";
import { isWellFormed, parseLinks } from "../domain/links";
import type { StarterRules, WorkspaceHit } from "../domain/outside";
import { excerptOf, queryWords } from "../domain/palette";
import { cardLabel } from "../domain/text";
import type { Board, BoardInfo, NoteContent, NoteVersion, OutsideChange } from "../domain/types";
import { BOARD_VERSION, normalizeBoard } from "../domain/types";
import { contentText, hasConflicts, parseContentText } from "../domain/versions";
import type { Backend } from "./Backend";

const KEY = "whiteboard:boards";
const CONFIG_KEY = "whiteboard:configs";

export interface TestHooks {
  notesChanged(board: string, changes: OutsideChange[]): void;
  configChanged(board: string, config: BoardConfig | null): void;
  config(board: string): BoardConfig | null;
  boardAdded(id: string, name: string): void;
  boardRenamed(id: string, name: string): void;
  boardRemoved(id: string): void;
}

declare global {
  interface Window {
    __whiteboard?: TestHooks;
  }
}

type Said = Pick<NoteContent, "title" | "body" | "tags" | "source">;

function commonVersion<V extends NoteVersion>(
  kept: { versions: V[] },
  a: string,
  b: string,
): V | null {
  const ancestors = (v: string): string[] => {
    const found: string[] = [];
    const queue = [v];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (found.includes(next)) continue;
      found.push(next);
      queue.push(...(kept.versions.find((version) => version.v === next)?.parents ?? []));
    }
    return found;
  };
  const ofA = ancestors(a);
  const shared = ancestors(b).find((v) => ofA.includes(v));
  return kept.versions.find((version) => version.v === shared) ?? null;
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "board";

function starterBoard(): Board {
  return normalizeBoard({
    name: "Welcome",
    sections: {
      s1: {
        name: "Start here",
        note: "This board lives in your browser only.",
        hue: 200,
        x: 0,
        y: 0,
        w: 560,
        h: 330,
      },
    },
    cards: {
      c1: {
        x: 20,
        y: 90,
        tags: ["idea"],
        title: "Cards hold a thought",
        body: "Click a card to open it on the right. Double-click to edit it in place.",
        source: "",
      },
      c2: {
        x: 270,
        y: 90,
        tags: ["question"],
        title: "What goes on this board?",
        body: "",
        source: "",
      },
      c3: {
        x: 640,
        y: 40,
        tags: [],
        title: "",
        body: "Double-click empty space to add a note like this one.",
        source: "",
      },
    },
  });
}

export function memoryBackend(): Backend {
  const stored = localStorage.getItem(KEY);
  const boards: Record<string, Board> = stored ? JSON.parse(stored) : { welcome: starterBoard() };
  const storedConfigs = localStorage.getItem(CONFIG_KEY);
  const configs: Record<string, BoardConfig> = storedConfigs ? JSON.parse(storedConfigs) : {};
  const pictures = new Map<string, Blob>();
  const listeners = new Set<(board: string, changes: OutsideChange[]) => void>();
  const configListeners = new Set<(board: string) => void>();
  const boardListeners = new Set<(boards: BoardInfo[]) => void>();
  const renameListeners = new Set<(board: string, name: string) => void>();
  const persist = () => {
    localStorage.setItem(KEY, JSON.stringify(boards));
    localStorage.setItem(CONFIG_KEY, JSON.stringify(configs));
  };
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const freeId = (parent: string | null, name: string) => {
    const base = (parent ? `${parent}/` : "") + slug(name);
    for (let n = 1; ; n++) {
      const id = n === 1 ? base : `${base}-${n}`;
      if (!boards[id]) return id;
    }
  };

  const boardAt = (id: string): Board => {
    const board = boards[id];
    if (!board) throw new Error(`there is no board at ${id}`);
    return board;
  };

  const list = (): BoardInfo[] =>
    Object.keys(boards)
      .sort()
      .map((id) => {
        const board = boardAt(id);
        const hue = boardHue(configs[id]);
        return {
          id,
          name: board.name,
          cards: Object.values(board.cards).filter((c) => !c.deleted).length,
          ...(hue === undefined ? {} : { hue }),
        };
      });
  const boardsChanged = () => {
    persist();
    const now = list();
    for (const listener of boardListeners) listener(now);
  };

  type Kept = { versions: (NoteVersion & { content: Said })[]; head: string | null };
  const histories = new Map<string, Kept>();
  const historyOf = (board: string, id: string): Kept => {
    const key = `${board}#${id}`;
    const kept = histories.get(key) ?? { versions: [], head: null };
    histories.set(key, kept);
    return kept;
  };
  const versionOf = (board: string, id: string, v: string) => {
    const found = historyOf(board, id).versions.find(
      (version) => version.v === v || version.id === v,
    );
    if (!found) throw new Error(`the note ${id} has no version ${v}`);
    return found;
  };
  const record = (board: string, id: string, content: Said, author: string, parents?: string[]) => {
    const kept = historyOf(board, id);
    const head = kept.versions.find((version) => version.v === kept.head);
    const same = head && JSON.stringify(head.content) === JSON.stringify(content);
    if (!parents && same) return;
    if (
      !parents &&
      head &&
      head === kept.versions[kept.versions.length - 1] &&
      !head.sealed &&
      author === "app" &&
      head.author === "app"
    ) {
      Object.assign(head, {
        content: copy(content),
        at: Date.now(),
        hash: JSON.stringify(content),
      });
      return;
    }
    const v = `v${kept.versions.length + 1}`;
    kept.versions.push({
      id: `${Date.now().toString(16)}-${v}`,
      v,
      parents: parents ?? (head ? [head.v] : []),
      hash: JSON.stringify(content),
      at: Date.now(),
      author,
      sealed: author !== "app" || !!parents,
      content: copy(content),
    });
    kept.head = v;
  };
  const seal = (board: string, id: string) => {
    const versions = historyOf(board, id).versions;
    const last = versions[versions.length - 1];
    if (last) last.sealed = true;
  };
  const writeNote = (board: string, id: string, content: Said): NoteContent => {
    const card = boards[board]?.cards[id];
    if (!card) throw new Error(`there is no note ${id} on board ${board}`);
    Object.assign(card, copy(content));
    persist();
    return { ...copy(content), ...(card.kind ? { kind: card.kind } : {}) };
  };
  const saidBy = (note: Said): Said => ({
    title: note.title,
    body: note.body,
    tags: [...note.tags],
    source: note.source,
  });

  window.__whiteboard = {
    notesChanged: (board, changes) => {
      for (const change of changes)
        if (change.type !== "removed") record(board, change.id, saidBy(change), "outside");
      for (const listener of listeners) listener(board, changes);
    },
    configChanged(board, config) {
      if (config) configs[board] = copy(config);
      else delete configs[board];
      persist();
      for (const listener of configListeners) listener(board);
    },
    config: (board) => (configs[board] ? copy(configs[board]) : null),
    boardAdded(id, name) {
      boards[id] = normalizeBoard({ version: BOARD_VERSION, name });
      boardsChanged();
    },
    boardRenamed(id, name) {
      const board = boards[id];
      if (!board) return;
      board.name = name;
      for (const listener of renameListeners) listener(id, name);
      boardsChanged();
    },
    boardRemoved(id) {
      for (const key of Object.keys(boards))
        if (key === id || key.startsWith(`${id}/`)) delete boards[key];
      boardsChanged();
    },
  };

  return {
    workspacePath: async () => "this browser",
    chooseWorkspace: async () => null,

    listBoards: async () => list(),
    async loadBoard(id) {
      return normalizeBoard(copy(boardAt(id)));
    },
    async saveBoard(id, board) {
      boards[id] = { ...copy(board), name: boardAt(id).name };
      for (const [card, note] of Object.entries(board.cards))
        if (!note.deleted) record(id, card, saidBy(note), "app");
      persist();
    },
    async copyNotes(board, to, copies) {
      const source = boards[board];
      const target = boards[to];
      if (!source || !target) throw new Error(`there is no board at ${source ? to : board}`);
      const taken: Record<string, unknown> = { ...target.cards };
      return copies.map(({ of, id: wanted, note: given }) => {
        const id = taken[wanted] ? newId("n", taken) : wanted;
        taken[id] = true;
        const card = source.cards[of];
        let note: NoteContent | undefined = given;
        if (!note) {
          if (!card || card.deleted) throw new Error(`there is no note ${of} on board ${board}`);
          note = {
            tags: card.tags,
            title: card.title,
            body: card.body,
            source: card.source,
            ...(card.kind ? { kind: card.kind } : {}),
            ...(card.extra ? { extra: card.extra } : {}),
          };
        }
        const { kind, board: _folder, section: _section, ...says } = note;
        const body = says.body.split(`files/${of}/`).join(`files/${id}/`);
        return { of, id, ...says, ...(kind && kind !== "rules" ? { kind } : {}), body };
      });
    },
    async noteHistory(board, id) {
      if (!boards[board]?.cards[id]) throw new Error(`there is no note ${id} on board ${board}`);
      const kept = historyOf(board, id);
      return {
        head: kept.head,
        created: kept.versions[0]?.at ?? null,
        versions: kept.versions.map(({ content: _content, ...version }) => copy(version)),
      };
    },
    async noteVersion(board, id, v) {
      return copy(versionOf(board, id, v).content);
    },
    async sealNote(board, id) {
      seal(board, id);
    },
    async setHead(board, id, v) {
      const version = versionOf(board, id, v);
      seal(board, id);
      historyOf(board, id).head = version.v;
      return writeNote(board, id, version.content);
    },
    async mergeDraft(board, id, a, b) {
      const [ours, theirs] = [versionOf(board, id, a), versionOf(board, id, b)];
      if (ours.v === theirs.v) throw new Error(`${a} and ${b} are one version; a merge needs two`);
      const base = commonVersion(historyOf(board, id), ours.v, theirs.v);
      const [mine, other, from] = [
        contentText(ours.content),
        contentText(theirs.content),
        base ? contentText(base.content) : "",
      ];
      const clean = mine === other || other === from ? mine : mine === from ? other : null;
      const text = clean ?? `<<<<<<< ${ours.v}\n${mine}=======\n${other}>>>>>>> ${theirs.v}\n`;
      return {
        a: ours.v,
        b: theirs.v,
        base: base?.v ?? null,
        ours: mine,
        theirs: other,
        text,
        conflicts: clean === null ? 1 : 0,
      };
    },
    async mergeVersions(board, id, a, b, text) {
      if (hasConflicts(text))
        throw new Error(
          "the merged text still has a conflict marked (<<<<<<< … >>>>>>>); settle it first",
        );
      const [ours, theirs] = [versionOf(board, id, a), versionOf(board, id, b)];
      const content = parseContentText(text);
      record(board, id, content, "app", [ours.v, theirs.v]);
      return writeNote(board, id, content);
    },
    async renameBoard(id, name) {
      boardAt(id).name = name.trim().split(/\s+/).join(" ");
      persist();
    },
    async createBoard(parent, name) {
      const id = freeId(parent, name);
      boards[id] = normalizeBoard({ version: BOARD_VERSION, name });
      persist();
      return id;
    },
    async deleteBoard(id) {
      for (const key of Object.keys(boards))
        if (key === id || key.startsWith(`${id}/`)) delete boards[key];
      for (const key of Object.keys(configs))
        if (key === id || key.startsWith(`${id}/`)) delete configs[key];
      persist();
    },
    async duplicateBoard(id) {
      const parent = id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : null;
      const original = boardAt(id);
      const copyId = freeId(parent, `${original.name} copy`);
      boards[copyId] = { ...copy(original), name: `${original.name} copy` };
      if (configs[id]) configs[copyId] = copy(configs[id]);
      persist();
      return copyId;
    },

    async loadConfig(board) {
      return configs[board] ? copy(configs[board]) : null;
    },
    async updateConfig(board, edit) {
      const next = applyConfigEdit(configs[board] ?? null, edit);
      if (configs[board] || JSON.stringify(next) !== JSON.stringify(applyConfigEdit(null, {}))) {
        configs[board] = next;
        persist();
      }
      return copy(next);
    },

    async noteTitles(board) {
      return Object.fromEntries(
        Object.entries(boardAt(board).cards)
          .filter(([, card]) => !card.deleted)
          .map(([id, card]) => [id, cardLabel(card)]),
      );
    },
    async backlinks(board, id) {
      return Object.keys(boards)
        .filter((other) => other !== board)
        .flatMap((other) =>
          Object.entries(boardAt(other).cards).flatMap(([from, card]) => {
            const link = card.deleted
              ? undefined
              : parseLinks(card.body).find(
                  (l) => isWellFormed(l) && l.id === id && (l.board ?? other) === board,
                );
            return link
              ? [
                  {
                    board: other,
                    id: from,
                    title: cardLabel(card),
                    section: card.sectionPath || null,
                    label: link.label,
                  },
                ]
              : [];
          }),
        );
    },

    async searchNotes(text, except, limit) {
      const words = queryWords(text);
      if (!words.length) return [];
      const hits: WorkspaceHit[] = [];
      for (const board of Object.keys(boards).sort()) {
        if (board === except) continue;
        const searched = boardAt(board);
        for (const [id, card] of Object.entries(searched.cards)) {
          if (card.deleted || card.kind === "rules") continue;
          const haystack = `${card.title}\n${card.body}\n${card.tags.join(" ")}`.toLowerCase();
          if (!words.every((word) => haystack.includes(word))) continue;
          const inTitle = words.every((word) => card.title.toLowerCase().includes(word));
          const excerpt =
            (inTitle ? null : excerptOf(card.body, words)) ??
            (inTitle ? card.title : `tags: ${card.tags.join(", ")}`);
          hits.push({
            board,
            boardName: searched.name,
            id,
            title: cardLabel(card),
            section: card.sectionPath || null,
            tags: [...card.tags],
            excerpt,
          });
          if (hits.length >= limit) return hits;
        }
      }
      return hits;
    },

    async saveImage(board, extension, bytes) {
      const name = `${Math.random().toString(16).slice(2, 14)}.${extension === "jpeg" ? "jpg" : extension}`;
      pictures.set(
        `${board}/${name}`,
        new Blob([bytes as BlobPart], {
          type: `image/${extension === "svg" ? "svg+xml" : extension}`,
        }),
      );
      return `assets/${name}`;
    },
    async readImage(board, name) {
      const picture = pictures.get(`${board}/${name}`);
      if (!picture) throw new Error("pictures are not kept across reloads in the browser");
      return picture;
    },

    async openLink(address) {
      window.open(address, "_blank", "noopener");
    },

    async noteFile() {
      return null;
    },
    async foreignWorkspace() {
      return null;
    },

    async namedBoard() {
      return null;
    },

    async openBoardFile() {
      return "unavailable";
    },

    onNotesChanged(handler) {
      listeners.add(handler);
      return () => listeners.delete(handler);
    },

    onConfigChanged(handler) {
      configListeners.add(handler);
      return () => configListeners.delete(handler);
    },

    onBoardsChanged(handler) {
      boardListeners.add(handler);
      return () => boardListeners.delete(handler);
    },

    onBoardRenamed(handler) {
      renameListeners.add(handler);
      return () => renameListeners.delete(handler);
    },

    onBoardHealth() {
      return () => undefined;
    },

    recheck: async () => {},

    async starterRules(board) {
      return starterRules(configs[board] ?? null, boardAt(board));
    },
  };
}

function starterRules(config: BoardConfig | null, board: Board): StarterRules {
  const listed =
    config?.sections ??
    Object.entries(board.sections).map(([id, s]) => ({
      id,
      name: s.name,
      note: s.note,
      parent: null,
    }));
  const lines: string[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const s of listed.filter((entry) => (entry.parent ?? null) === parent)) {
      let line = `${"  ".repeat(depth)}- **${s.name}**: ${s.note?.trim() || "(what is this section for?)"}`;
      if (config?.defaultSection === s.id)
        line += " The default section: a new note that names no section goes here.";
      if (config?.archiveSection === s.id)
        line += " The archive section: `wb archive` moves finished notes here.";
      lines.push(line);
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  const tags = (config?.tags ?? []).map((tag) => `\`${tag.name}\``);
  const body = [
    "How to work on this board. Agents read these rules before they change anything here, and they come before the generic whiteboard skill wherever the two differ.",
    "",
    "## Sections",
    "",
    ...(lines.length ? lines : ["The board has no sections yet."]),
    "",
    "## Tags",
    "",
    tags.length
      ? `- The board's tags: ${tags.join(", ")}.`
      : "- No tag has a colour on this board yet.",
    "",
    "## How agents should work here",
    "",
    "- Read these rules before writing anything on this board.",
    "- Never delete a note. Archive only when asked.",
  ].join("\n");
  return { title: "Rules for this board", body };
}
