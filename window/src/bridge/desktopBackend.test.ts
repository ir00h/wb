import { describe, expect, it } from "vitest";
import type { BoardEvent } from "../bindings/BoardEvent";
import type { BoardId } from "../bindings/BoardId";
import type { Calls, Events } from "../bindings/Calls";
import type { ListedBoard } from "../bindings/ListedBoard";
import type { ConfigEdit } from "../domain/config";
import type { Board, BoardInfo, Card, NoteContent, OutsideChange } from "../domain/types";
import { normalizeBoard } from "../domain/types";
import type { Answer, CallName, EventName } from "./desktop";
import type { ShellChannel } from "./desktopBackend";
import { desktopBackendOver, fromBase64, toBase64 } from "./desktopBackend";

type Replies = {
  [K in CallName]?: (args: Calls[K]["args"]) => Promise<Calls[K]["reply"]>;
};

type Listeners = { [K in EventName]: Array<(payload: Events[K]) => void> };

const GARDEN = "garden";

const id = (name: string): BoardId => name as BoardId;

const listed = (name: string, label: string, hue: number | null = null): ListedBoard => ({
  id: id(name),
  name: label,
  cards: 0,
  hue,
});

const card = (title: string, more: Partial<Card> = {}): Card => ({
  x: 0,
  y: 0,
  tags: [],
  title,
  body: "",
  source: "",
  ...more,
});

const garden = (): Board =>
  normalizeBoard({
    version: 2,
    name: "Garden",
    cards: {
      n1: card("Plant list", { sectionPath: "Beds", created: 1 }),
      n2: card("Seed order", { tags: ["shop"], created: 2 }),
    },
    sections: { s1: { name: "Beds", note: "", hue: 120, x: 0, y: 0, w: 400, h: 300 } },
  });

const withBody = (board: Board, note: string, body: string): Board => {
  const typed = structuredClone(board);
  const shown = typed.cards[note];
  if (shown) shown.body = body;
  return typed;
};

const listing = (name = "Garden"): ListedBoard[] => [
  { ...listed(GARDEN, name), cards: 2 },
  listed("kitchen/recipes", "Recipes", 30),
];

interface Deferred {
  promise: Promise<void>;
  resolve(): void;
}

function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = () => done();
  });
  return { promise, resolve };
}

const settle = async () => {
  for (let round = 0; round < 5; round++) await new Promise((done) => setTimeout(done, 0));
};

const plantList: NoteContent = { tags: [], title: "Plant list", body: "tomatoes", source: "" };

function fakeShell() {
  const disk = {
    board: garden(),
    boards: listing(),
    pictures: new Map<string, string>(),
    chosen: null as string | null,
  };
  const sent: { kind: string; args: unknown }[] = [];
  const listeners: Listeners = { board: [], boardHealth: [], closeRequested: [] };
  const replies: Replies = {
    listBoards: async () => ({ boards: structuredClone(disk.boards) }),
    loadBoard: async () => structuredClone(disk.board),
    saveBoard: async ({ content }) => {
      const { cards, ...parts } = structuredClone(content as Partial<Board>);
      disk.board = { ...disk.board, ...parts, cards: { ...disk.board.cards, ...cards } };
      return null;
    },
    loadConfig: async () => null,
    updateConfig: async () => ({ sections: [] }),
    workspacePath: async () => "/boards",
    createBoard: async () => id("garden/shed"),
    deleteBoard: async () => null,
    duplicateBoard: async () => id("garden-copy"),
    renameBoard: async () => null,
    noteTitles: async () => ({ n1: "Plant list" }),
    noteFile: async () => "/boards/garden/plant-list.md",
    openLink: async () => null,
    answerClose: async () => null,
    noteHistory: async () => ({
      head: "v1",
      created: 1,
      versions: [
        { id: "x1", v: "v1", parents: [], hash: "h1", at: 1, author: "app", sealed: true },
      ],
    }),
    noteVersion: async ({ v }) => ({ ...plantList, body: `tomatoes in ${v}` }),
    sealNote: async () => true,
    moveHead: async ({ v }) => ({ ...plantList, body: `back at ${v}` }),
    mergeDraft: async ({ a, b }) => ({
      a,
      b,
      base: "v1",
      ours: "beans",
      theirs: "peas",
      text: "beans\npeas",
      conflicts: 0,
    }),
    mergeVersions: async ({ text }) => ({ ...plantList, body: text }),
    copyNotes: async ({ copies }) => copies.map(({ of, id }) => ({ of, id, ...plantList })),
    backlinks: async () => [
      { board: "kitchen", id: "n5", title: "Soup", section: null, label: "the beds" },
    ],
    searchNotes: async ({ text }) => [
      {
        board: "kitchen",
        boardName: "Kitchen",
        id: "n5",
        title: "Soup",
        section: null,
        tags: [],
        excerpt: text,
      },
    ],
    saveImage: async ({ extension, bytes }) => {
      const name = `assets/${disk.pictures.size}.${extension}`;
      disk.pictures.set(name, bytes);
      return name;
    },
    readImage: async ({ name }) => {
      const bytes = disk.pictures.get(name);
      if (bytes === undefined) throw new Error(`no picture ${name}`);
      return { mediaType: "image/png", bytes };
    },
    openBoardFile: async ({ path }) => (path.endsWith(".sh") ? "revealed" : "opened"),
    starterRules: async () => ({ title: "Rules for this board", body: "## Sections" }),
    foreignWorkspace: async () => "/boards",
    namedBoard: async () => id("kitchen/recipes"),
    chooseWorkspace: async () => disk.chosen,
  };
  const channel: ShellChannel = {
    async call<K extends CallName>(kind: K, args: Calls[K]["args"]): Promise<Answer<K>> {
      sent.push({ kind, args });
      const reply = replies[kind];
      try {
        if (!reply) throw new Error(`the fake shell has no reply for ${kind}`);
        return { kind: "replied", reply: await reply(args) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { kind: "failed", failure: { kind: "io", message, note: null, path: null } };
      }
    },
    listen<K extends EventName>(name: K, handler: (payload: Events[K]) => void) {
      listeners[name].push(handler);
      return () => undefined;
    },
  };
  const emit = <K extends EventName>(name: K, payload: Events[K]) => {
    for (const handler of listeners[name]) handler(payload);
  };
  const folderChanged = (...events: BoardEvent[]) =>
    emit("board", {
      board: id(GARDEN),
      events: events.length ? events : [{ type: "straysChanged", strays: [] }],
    });
  return { disk, sent, replies, channel, emit, folderChanged };
}

function harness() {
  const shell = fakeShell();
  const page = new EventTarget();
  const backend = desktopBackendOver(shell.channel, page);
  const log: string[] = [];
  const notes: OutsideChange[][] = [];
  const boards: BoardInfo[][] = [];
  const renamed: [string, string][] = [];
  backend.onNotesChanged((board, changes) => {
    log.push(`notes ${board}`);
    notes.push(changes);
  });
  backend.onConfigChanged((board) => log.push(`config ${board}`));
  backend.onBoardsChanged((list) => boards.push(list));
  backend.onBoardRenamed((board, name) => renamed.push([board, name]));
  return { shell, page, backend, log, notes, boards, renamed };
}

const sentLast = (sent: { kind: string; args: unknown }[]) => sent[sent.length - 1];

describe("desktopBackend calls", () => {
  it("sends each board call under the contract's wire name with its arguments", async () => {
    const { shell, backend } = harness();
    const board = garden();
    const edit: ConfigEdit = { hue: 40 };
    const cases: [() => Promise<unknown>, string, unknown][] = [
      [() => backend.workspacePath(), "workspacePath", null],
      [() => backend.listBoards(), "listBoards", null],
      [() => backend.loadBoard(GARDEN), "loadBoard", { board: GARDEN }],
      [
        () => backend.saveBoard(GARDEN, withBody(board, "n1", "beans")),
        "saveBoard",
        {
          board: GARDEN,
          content: {
            version: 2,
            name: "Garden",
            cards: { n1: withBody(board, "n1", "beans").cards.n1 },
          },
        },
      ],
      [() => backend.loadConfig(GARDEN), "loadConfig", { board: GARDEN }],
      [() => backend.updateConfig(GARDEN, edit), "updateConfig", { board: GARDEN, edit }],
      [() => backend.createBoard(GARDEN, "Shed"), "createBoard", { parent: GARDEN, name: "Shed" }],
      [() => backend.createBoard(null, "Shed"), "createBoard", { parent: null, name: "Shed" }],
      [() => backend.deleteBoard("kitchen"), "deleteBoard", { board: "kitchen" }],
      [() => backend.duplicateBoard(GARDEN), "duplicateBoard", { board: GARDEN }],
      [() => backend.renameBoard(GARDEN, "Yard"), "renameBoard", { board: GARDEN, name: "Yard" }],
      [() => backend.noteTitles(GARDEN), "noteTitles", { board: GARDEN }],
      [() => backend.noteFile(GARDEN, "n1"), "noteFile", { board: GARDEN, note: "n1" }],
      [
        () => backend.openLink("https://example.org"),
        "openLink",
        { address: "https://example.org" },
      ],
      [() => backend.noteHistory(GARDEN, "n1"), "noteHistory", { board: GARDEN, note: "n1" }],
      [
        () => backend.noteVersion(GARDEN, "n1", "v2"),
        "noteVersion",
        { board: GARDEN, note: "n1", v: "v2" },
      ],
      [() => backend.sealNote(GARDEN, "n1"), "sealNote", { board: GARDEN, note: "n1" }],
      [
        () => backend.setHead(GARDEN, "n1", "v1"),
        "moveHead",
        { board: GARDEN, note: "n1", v: "v1" },
      ],
      [
        () => backend.mergeDraft(GARDEN, "n1", "v2", "v3"),
        "mergeDraft",
        { board: GARDEN, note: "n1", a: "v2", b: "v3" },
      ],
      [
        () => backend.mergeVersions(GARDEN, "n1", "v2", "v3", "beans"),
        "mergeVersions",
        { board: GARDEN, note: "n1", a: "v2", b: "v3", text: "beans" },
      ],
      [
        () => backend.copyNotes(GARDEN, "kitchen", [{ of: "n1", id: "n9", section: "Shelf" }]),
        "copyNotes",
        { board: GARDEN, to: "kitchen", copies: [{ of: "n1", id: "n9", section: "Shelf" }] },
      ],
      [() => backend.backlinks(GARDEN, "n1"), "backlinks", { board: GARDEN, note: "n1" }],
      [
        () => backend.searchNotes("soup", GARDEN, 5),
        "searchNotes",
        { text: "soup", except: GARDEN, limit: 5 },
      ],
      [
        () => backend.searchNotes("soup", null, 5),
        "searchNotes",
        { text: "soup", except: null, limit: 5 },
      ],
      [
        () => backend.saveImage(GARDEN, "png", new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
        "saveImage",
        { board: GARDEN, extension: "png", bytes: "iVBORw==" },
      ],
      [
        () => backend.readImage(GARDEN, "assets/0.png"),
        "readImage",
        { board: GARDEN, name: "assets/0.png" },
      ],
      [
        () => backend.openBoardFile(GARDEN, "files/n1/map.pdf"),
        "openBoardFile",
        { board: GARDEN, path: "files/n1/map.pdf" },
      ],
      [() => backend.starterRules(GARDEN), "starterRules", { board: GARDEN }],
      [() => backend.namedBoard(), "namedBoard", null],
    ];
    for (const [run, kind, args] of cases) {
      shell.sent.length = 0;
      await run();
      expect(shell.sent[0]).toEqual({ kind, args });
    }
  });

  it("answers the shell's replies in the window's shapes", async () => {
    const { backend } = harness();
    expect(await backend.listBoards()).toEqual([
      { id: GARDEN, name: "Garden", cards: 2 },
      { id: "kitchen/recipes", name: "Recipes", cards: 0, hue: 30 },
    ]);
    expect(await backend.loadBoard(GARDEN)).toEqual(garden());
    expect(await backend.noteFile(GARDEN, "n1")).toBe("/boards/garden/plant-list.md");
    expect(await backend.duplicateBoard(GARDEN)).toBe("garden-copy");
  });

  it("rejects a failed call with the shell's sentence, readable on its own", async () => {
    const { shell, backend } = harness();
    shell.replies.saveBoard = async () => {
      throw new Error("the folder of `garden` cannot be written");
    };
    const error = await backend.saveBoard(GARDEN, garden()).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof Error && error.message).toBe(
      "the folder of `garden` cannot be written",
    );
    expect(String(error)).toBe("the folder of `garden` cannot be written");
  });

  it("answers the note tools with the shell's replies as the window's types", async () => {
    const { backend } = harness();
    expect(await backend.noteHistory(GARDEN, "n1")).toEqual({
      head: "v1",
      created: 1,
      versions: [
        { id: "x1", v: "v1", parents: [], hash: "h1", at: 1, author: "app", sealed: true },
      ],
    });
    expect(await backend.noteVersion(GARDEN, "n1", "v2")).toEqual({
      ...plantList,
      body: "tomatoes in v2",
    });
    await expect(backend.sealNote(GARDEN, "n1")).resolves.toBeUndefined();
    expect(await backend.setHead(GARDEN, "n1", "v1")).toEqual({ ...plantList, body: "back at v1" });
    expect(await backend.mergeDraft(GARDEN, "n1", "v2", "v3")).toEqual({
      a: "v2",
      b: "v3",
      base: "v1",
      ours: "beans",
      theirs: "peas",
      text: "beans\npeas",
      conflicts: 0,
    });
    expect(await backend.mergeVersions(GARDEN, "n1", "v2", "v3", "beans")).toEqual({
      ...plantList,
      body: "beans",
    });
    expect(await backend.copyNotes(GARDEN, "kitchen", [{ of: "n1", id: "n9" }])).toEqual([
      { of: "n1", id: "n9", ...plantList },
    ]);
    expect(await backend.backlinks(GARDEN, "n1")).toEqual([
      { board: "kitchen", id: "n5", title: "Soup", section: null, label: "the beds" },
    ]);
    expect((await backend.searchNotes("soup", null, 5)).map((hit) => hit.excerpt)).toEqual([
      "soup",
    ]);
    expect(await backend.openBoardFile(GARDEN, "files/n1/setup.sh")).toBe("revealed");
    expect(await backend.starterRules(GARDEN)).toEqual({
      title: "Rules for this board",
      body: "## Sections",
    });
  });

  it("asks the shell which workspace is foreign and which one the person chose", async () => {
    const { shell, backend } = harness();
    expect(await backend.foreignWorkspace()).toBe("/boards");
    expect(sentLast(shell.sent)).toEqual({ kind: "foreignWorkspace", args: null });
    shell.disk.chosen = null;
    expect(await backend.chooseWorkspace()).toBeNull();
    expect(sentLast(shell.sent)).toEqual({ kind: "chooseWorkspace", args: null });
    shell.disk.chosen = "/shed";
    expect(await backend.chooseWorkspace()).toBe("/shed");
    expect(sentLast(shell.sent)).toEqual({ kind: "chooseWorkspace", args: null });
  });

  it("serves the chosen workspace's boards and reports nothing of the last one as changed", async () => {
    const { shell, backend, notes, boards } = harness();
    await backend.listBoards();
    await backend.loadBoard(GARDEN);
    shell.emit("boardHealth", { board: id(GARDEN), problem: "the board cannot be read" });
    shell.disk.chosen = "/shed";
    const shed = normalizeBoard({
      version: 2,
      name: "Garden",
      cards: { n7: card("Spade", { created: 7 }) },
      sections: {},
    });
    shell.disk.board = shed;
    shell.disk.boards = [listed(GARDEN, "Garden")];
    expect(await backend.chooseWorkspace()).toBe("/shed");

    await backend.recheck(GARDEN);
    shell.folderChanged();
    await settle();
    expect(notes).toEqual([]);
    expect(boards).toEqual([[{ id: GARDEN, name: "Garden", cards: 0 }]]);
    expect(await backend.listBoards()).toEqual([{ id: GARDEN, name: "Garden", cards: 0 }]);
    expect(await backend.loadBoard(GARDEN)).toEqual(shed);
    const spade = withBody(shed, "n7", "Sharpen it.");
    await backend.saveBoard(GARDEN, spade);
    expect(sentLast(shell.sent)).toEqual({
      kind: "saveBoard",
      args: {
        board: GARDEN,
        content: { version: 2, name: "Garden", cards: { n7: spade.cards.n7 } },
      },
    });
  });

  it("keeps the open board when the person cancels the choice", async () => {
    const { shell, backend, notes } = harness();
    await backend.loadBoard(GARDEN);
    shell.disk.chosen = null;
    expect(await backend.chooseWorkspace()).toBeNull();
    const board = garden();
    board.cards.n1 = card("Plant list", { sectionPath: "Beds", created: 1, body: "beans" });
    shell.disk.board = board;
    await backend.recheck(GARDEN);
    expect(notes.flat().map((change) => [change.type, change.id])).toEqual([["updated", "n1"]]);
  });

  it("sends a picture as base64 and reads it back as a blob of the picture's type", async () => {
    const { shell, backend } = harness();
    const bytes = Uint8Array.from({ length: 70_000 }, (_, at) => (at * 7) % 256);
    const name = await backend.saveImage(GARDEN, "png", bytes);
    expect(shell.disk.pictures.get(name)).toBe(toBase64(bytes));
    const picture = await backend.readImage(GARDEN, name);
    expect(picture.type).toBe("image/png");
    expect(new Uint8Array(await picture.arrayBuffer())).toEqual(bytes);
  });

  it("writes base64 as the shell reads it", () => {
    expect(toBase64(new Uint8Array())).toBe("");
    expect(toBase64(new TextEncoder().encode("fooba"))).toBe("Zm9vYmE=");
    expect(new TextDecoder().decode(fromBase64("Zm9vYmFy"))).toBe("foobar");
  });

  it("tells the window each time a board becomes unreadable or readable again", async () => {
    const { shell, backend } = harness();
    const told: [string, string | null][] = [];
    backend.onBoardHealth((board, problem) => told.push([board, problem]));
    const problem = "`garden/board.config.json` cannot be read as written: line 1";
    shell.emit("boardHealth", { board: id(GARDEN), problem });
    shell.emit("boardHealth", { board: id(GARDEN), problem: null });
    expect(told).toEqual([
      [GARDEN, problem],
      [GARDEN, null],
    ]);
  });

  it("refuses to save a board the shell reports unreadable, until it is readable again", async () => {
    const { shell, backend } = harness();
    const board = withBody(await backend.loadBoard(GARDEN), "n1", "beans");
    const problem = "`garden/board.json` cannot be read as written: line 1";
    shell.emit("boardHealth", { board: id(GARDEN), problem });
    shell.sent.length = 0;
    const refused = await backend.saveBoard(GARDEN, board).catch((thrown: unknown) => thrown);
    expect(String(refused)).toBe(problem);
    expect(shell.sent).toEqual([]);
    shell.emit("boardHealth", { board: id("kitchen/recipes"), problem: null });
    await expect(backend.saveBoard(GARDEN, board)).rejects.toThrow(problem);
    shell.emit("boardHealth", { board: id(GARDEN), problem: null });
    await backend.saveBoard(GARDEN, board);
    expect(shell.sent.map((sent) => sent.kind)).toEqual(["saveBoard"]);
  });
});

describe("desktopBackend saves", () => {
  it("hands over only the cards the window changed since its copy of the board", async () => {
    const { shell, backend } = harness();
    const board = await backend.loadBoard(GARDEN);
    shell.disk.board.cards.n2 = card("Seed order", { tags: ["shop"], body: "Peas", created: 2 });
    delete shell.disk.board.cards.n1;
    board.cards.c9 = card("Compost", { x: 300 });
    await backend.saveBoard(GARDEN, board);
    expect(sentLast(shell.sent)?.args).toEqual({
      board: GARDEN,
      content: { version: 2, name: "Garden", cards: { c9: card("Compost", { x: 300 }) } },
    });
    expect(shell.disk.board.cards.n2?.body).toBe("Peas");
    expect(shell.disk.board.cards.n1).toBeUndefined();
  });

  it("hands over a card that moved, was resized or deleted, every section once one changed, and nothing when nothing changed", async () => {
    const { shell, backend } = harness();
    const board = await backend.loadBoard(GARDEN);
    const moved = structuredClone(board);
    moved.cards.n1 = { ...card("Plant list", { sectionPath: "Beds", created: 1 }), x: 40, w: 320 };
    moved.cards.n2 = { ...card("Seed order", { tags: ["shop"], created: 2 }), deleted: true };
    moved.sections.s2 = { name: "Harvest", note: "", hue: 30, x: 500, y: 0, w: 300, h: 200 };
    moved.view = { x: 10, y: 20, zoom: 2 };
    await backend.saveBoard(GARDEN, moved);
    const sent = sentLast(shell.sent)?.args as { content: Partial<Board> };
    expect(Object.keys(sent.content.cards ?? {}).sort()).toEqual(["n1", "n2"]);
    expect(sent.content.sections).toEqual(moved.sections);
    expect(sent.content.view).toEqual({ x: 10, y: 20, zoom: 2 });
    expect(sent.content.ui).toBeUndefined();
    const calls = shell.sent.length;
    await backend.saveBoard(GARDEN, moved);
    expect(shell.sent).toHaveLength(calls);
  });
});

describe("desktopBackend outside changes", () => {
  it("reports nothing for the echo of the window's own save", async () => {
    const { shell, backend, notes } = harness();
    const board = await backend.loadBoard(GARDEN);
    board.cards.n1 = { ...card("Plant list, spring"), sectionPath: "Beds", created: 1 };
    board.cards.c9 = card("Compost", { x: 300 });
    board.cards.n2 = { ...card("Seed order"), deleted: true, deletedAt: 5 };
    await backend.saveBoard(GARDEN, board);
    shell.folderChanged();
    await settle();
    expect(notes).toEqual([]);
    expect(shell.sent.filter((sent) => sent.kind === "loadBoard")).toHaveLength(2);
  });

  it("reports an edit made outside as one update with the note's content", async () => {
    const { shell, backend, notes } = harness();
    await backend.loadBoard(GARDEN);
    shell.disk.board.cards.n2 = card("Seed order", { tags: ["shop"], body: "Peas", created: 2 });
    shell.folderChanged();
    await settle();
    expect(notes).toEqual([
      [
        {
          type: "updated",
          id: "n2",
          tags: ["shop"],
          title: "Seed order",
          body: "Peas",
          source: "",
          created: 2,
        },
      ],
    ]);
  });

  it("names the new section path of a note moved outside", async () => {
    const { shell, backend, notes } = harness();
    await backend.loadBoard(GARDEN);
    shell.disk.board.cards.n2 = card("Seed order", {
      tags: ["shop"],
      created: 2,
      sectionPath: "Beds",
    });
    shell.disk.board.cards.n1 = card("Plant list", { created: 1 });
    shell.folderChanged();
    await settle();
    expect(notes).toEqual([
      [
        {
          type: "updated",
          id: "n1",
          tags: [],
          title: "Plant list",
          body: "",
          source: "",
          created: 1,
          section: "",
        },
        {
          type: "updated",
          id: "n2",
          tags: ["shop"],
          title: "Seed order",
          body: "",
          source: "",
          created: 2,
          section: "Beds",
        },
      ],
    ]);
  });

  it("reports a note added outside as one addition in the section its file names", async () => {
    const { shell, backend, notes } = harness();
    await backend.loadBoard(GARDEN);
    shell.disk.board.cards.n3 = card("Tomatoes", {
      sectionPath: "Beds",
      unplaced: true,
      created: 3,
    });
    shell.folderChanged();
    await settle();
    expect(notes).toEqual([
      [
        {
          type: "added",
          id: "n3",
          tags: [],
          title: "Tomatoes",
          body: "",
          source: "",
          created: 3,
          section: "Beds",
        },
      ],
    ]);
  });

  it("reports a note removed or trashed outside as one removal", async () => {
    const { shell, backend, notes } = harness();
    await backend.loadBoard(GARDEN);
    delete shell.disk.board.cards.n1;
    shell.folderChanged();
    await settle();
    shell.disk.board.cards.n2 = card("Seed order", { tags: ["shop"], created: 2, deleted: true });
    shell.folderChanged();
    await settle();
    expect(notes).toEqual([[{ type: "removed", id: "n1" }], [{ type: "removed", id: "n2" }]]);
  });

  it("reports a trashed note that comes back as an addition", async () => {
    const { shell, backend, notes } = harness();
    shell.disk.board.cards.n2 = card("Seed order", { created: 2, deleted: true });
    await backend.loadBoard(GARDEN);
    shell.disk.board.cards.n2 = card("Seed order", { created: 2 });
    shell.folderChanged();
    await settle();
    expect(notes.flat().map(({ type, id }) => `${type} ${id}`)).toEqual(["added n2"]);
  });

  it("does not report a card the window saves while a reload is asked for", async () => {
    const { shell, backend, notes } = harness();
    const board = await backend.loadBoard(GARDEN);
    const saving = deferred();
    const save = shell.replies.saveBoard;
    shell.replies.saveBoard = async (args) => {
      await saving.promise;
      return save ? save(args) : null;
    };
    board.cards.c9 = card("Compost");
    const saved = backend.saveBoard(GARDEN, board);
    shell.folderChanged();
    await settle();
    expect(shell.sent.map((sent) => sent.kind)).toEqual(["loadBoard", "saveBoard"]);
    saving.resolve();
    await saved;
    await settle();
    expect(shell.sent.map((sent) => sent.kind)).toContain("loadBoard");
    expect(notes).toEqual([]);
  });

  it("does not report a card the window saves while a reload is reading", async () => {
    const { shell, backend, notes } = harness();
    const board = await backend.loadBoard(GARDEN);
    const reading = deferred();
    shell.replies.loadBoard = async () => {
      const before = structuredClone(shell.disk.board);
      await reading.promise;
      return before;
    };
    shell.folderChanged();
    await settle();
    board.cards.c9 = card("Compost");
    const saved = backend.saveBoard(GARDEN, board);
    reading.resolve();
    await saved;
    shell.folderChanged();
    await settle();
    expect(notes).toEqual([]);
  });

  it("tells the config handlers before the notes handlers of the same change", async () => {
    const { shell, backend, log } = harness();
    await backend.loadBoard(GARDEN);
    shell.disk.board.cards.n1 = card("Plant list", { created: 1, sectionPath: "Raised beds" });
    shell.folderChanged({ type: "sectionsChanged", sections: [] });
    await settle();
    expect(log).toEqual([`config ${GARDEN}`, `notes ${GARDEN}`]);
  });

  it("ignores a change to a board the window does not show", async () => {
    const { shell, backend, log } = harness();
    await backend.loadBoard(GARDEN);
    shell.emit("board", {
      board: id("kitchen/recipes"),
      events: [{ type: "sectionsChanged", sections: [] }],
    });
    await settle();
    expect(log).toEqual([]);
  });
});

describe("desktopBackend recheck", () => {
  it("reports a changed board list and a board renamed outside", async () => {
    const { shell, backend, boards, renamed } = harness();
    await backend.listBoards();
    await backend.loadBoard(GARDEN);
    await backend.recheck(GARDEN);
    expect(boards).toEqual([]);
    expect(renamed).toEqual([]);
    shell.disk.boards = [...listing("Back yard"), listed("shed", "Shed")];
    await backend.recheck(GARDEN);
    expect(renamed).toEqual([[GARDEN, "Back yard"]]);
    expect(boards.map((list) => list.map((board) => board.name))).toEqual([
      ["Back yard", "Recipes", "Shed"],
    ]);
  });

  it("reports outside note changes of the open board", async () => {
    const { shell, backend, notes } = harness();
    await backend.loadBoard(GARDEN);
    delete shell.disk.board.cards.n2;
    await backend.recheck(GARDEN);
    expect(notes).toEqual([[{ type: "removed", id: "n2" }]]);
  });

  it("compares the board list after the window's own board changes", async () => {
    const { shell, backend, boards } = harness();
    await backend.listBoards();
    shell.disk.boards = [...listing(), listed("garden/shed", "Shed")];
    await backend.createBoard(GARDEN, "Shed");
    await settle();
    expect(boards.map((list) => list.length)).toEqual([3]);
  });
});

describe("desktopBackend quit", () => {
  const answers = (sent: { kind: string; args: unknown }[]) =>
    sent.filter((one) => one.kind === "answerClose").map((one) => one.args);

  it("lets the window flush and answers leave once its save is written", async () => {
    const { shell, page, backend } = harness();
    const board = withBody(await backend.loadBoard(GARDEN), "n1", "beans");
    const saving = deferred();
    const save = shell.replies.saveBoard;
    shell.replies.saveBoard = async (args) => {
      await saving.promise;
      return save ? save(args) : null;
    };
    page.addEventListener("beforeunload", () => {
      void Promise.resolve()
        .then(() => backend.updateConfig(GARDEN, { hue: 10 }))
        .then(() => backend.saveBoard(GARDEN, board));
    });
    shell.emit("closeRequested", null);
    await settle();
    expect(shell.sent.map((one) => one.kind)).toContain("saveBoard");
    expect(answers(shell.sent)).toEqual([]);
    saving.resolve();
    await settle();
    expect(answers(shell.sent)).toEqual([{ type: "leave" }]);
    expect(sentLast(shell.sent)?.kind).toBe("answerClose");
  });

  it("answers stay when the last save failed, so nothing typed is lost", async () => {
    const { shell, page, backend } = harness();
    const board = withBody(await backend.loadBoard(GARDEN), "n1", "beans");
    shell.replies.saveBoard = async () => {
      throw new Error("the disk is full");
    };
    page.addEventListener("beforeunload", () => {
      void backend.saveBoard(GARDEN, board).catch(() => undefined);
    });
    shell.emit("closeRequested", null);
    await settle();
    expect(answers(shell.sent)).toEqual([{ type: "stay" }]);
  });
});
