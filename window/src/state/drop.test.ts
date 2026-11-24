import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { Canvas } from "../bindings/Canvas";
import type { NoteCard } from "../bindings/NoteCard";
import type { NoteId } from "../bindings/NoteId";
import type { Op } from "../bindings/Op";
import type { Outcome } from "../bindings/Outcome";
import { board, note, noteId, section, sectionId } from "../domain/boards.fixture";
import type { Button, Context, InputEvent } from "../domain/interaction";
import { keyEvent, US } from "../domain/keyboardLayouts.fixture";
import { arrange, CARD_GAP } from "../domain/makeRoom";
import {
  PLACES_CHANGED_ELSEWHERE,
  PLACES_NOT_WRITTEN,
  placeOfRemovedNote,
  sentenceOf,
} from "../domain/notices";
import { DEFAULT_VIEW } from "../domain/view";

type Answer =
  | { readonly kind: "replied"; readonly reply: Outcome }
  | { readonly kind: "failed"; readonly failure: { kind: string; message: string } };

const shell = vi.hoisted(() => ({
  snapshot: null as unknown,
  sent: [] as unknown[],
  answer: (_op: unknown): unknown => null,
}));

vi.mock("../bridge/desktop", () => ({
  runsInDesktopShell: () => true,
  listen: () => () => undefined,
  call: (kind: string, args: { op?: unknown }) => {
    if (kind === "openBoard") {
      return Promise.resolve({ kind: "replied", reply: shell.snapshot });
    }
    if (kind === "apply") {
      shell.sent.push(args.op);
      return Promise.resolve(shell.answer(args.op));
    }
    return Promise.resolve({ kind: "replied", reply: null });
  },
}));

const { input, NUDGE_REST_MS, shownBoard, start, useWindow } = await import("./store");

const noticeShown = (): string | null => {
  const notice = useWindow.getState().notice;
  return notice === null ? null : sentenceOf(notice);
};

const [plants, tomato, peas] = [noteId("n1"), noteId("n2"), noteId("n3")];
const [beds, harvest] = [sectionId("s1"), sectionId("s2")];
const GARDEN: BoardSnapshot = {
  ...board(
    [section("s1", "Beds"), section("s2", "Harvest")],
    [
      note("n1", "Plant list", "s1"),
      note("n2", "Tomato plan", "s1"),
      note("n3", "Pick peas", "s2"),
    ],
  ),
  canvas: {
    cards: [{ note: plants, x: 60, y: 64, section: { type: "section", id: beds } }],
    sections: [
      { section: beds, x: 40, y: 44, w: 400, h: 400 },
      { section: harvest, x: 600, y: 44, w: 1000, h: 400 },
    ],
  },
};
const HEIGHTS = new Map(GARDEN.notes.map((card) => [card.id, 100]));

function context(): Context {
  const state = useWindow.getState().board;
  if (state.kind !== "open") {
    throw new Error("the board is not open");
  }
  const { sessions, placing } = useWindow.getState();
  const placed = arrange(shownBoard(state.snapshot, sessions, placing), HEIGHTS);
  return {
    boardShown: true,
    viewport: { width: 1400, height: 900 },
    bounds: null,
    cards: placed.cards,
    frames: placed.frames,
  };
}

function centre(id: NoteId) {
  const rect = context().cards.find((card) => card.note === id)?.rect;
  if (rect === undefined) {
    throw new Error(`no card ${id}`);
  }
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

const NONE = { meta: false, ctrl: false, alt: false, shift: false };

function send(event: InputEvent) {
  input(event, context());
}

const moveTo = (x: number, y: number, buttons: readonly Button[] = ["primary"]): InputEvent => ({
  type: "moved",
  at: { x, y },
  buttons,
});

function dragBy(id: NoteId, dx: number, dy: number, mods = NONE) {
  const from = centre(id);
  send({ type: "pressed", at: from, button: "primary", target: "card", mods, card: id });
  send(moveTo(from.x + dx / 2, from.y + dy / 2));
  send(moveTo(from.x + dx, from.y + dy));
  send(moveTo(from.x + dx, from.y + dy, []));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function placesGivenStored() {
  await settle();
  await settle();
  shell.sent = [];
}

function cardNow(id: NoteId): NoteCard {
  const state = useWindow.getState().board;
  const card =
    state.kind === "open" ? state.snapshot.notes.find((entry) => entry.id === id) : undefined;
  if (card === undefined) {
    throw new Error(`no card ${id}`);
  }
  return card;
}

function canvasNow(): Canvas {
  const state = useWindow.getState().board;
  if (state.kind !== "open") {
    throw new Error("the board is not open");
  }
  return state.snapshot.canvas;
}

function applied(op: Op): Answer {
  switch (op.type) {
    case "moveNote": {
      const to = op.place.to.section;
      const moved = {
        ...cardNow(op.note),
        section: to === null ? null : to.type === "id" ? to.id : null,
      };
      return { kind: "replied", reply: { type: "applied", note: moved } };
    }
    case "placeCards": {
      const cards = canvasNow().cards.filter(
        (card) => !op.cards.some((entry) => entry.note === card.note),
      );
      for (const entry of op.cards) {
        if (entry.to !== null) {
          cards.push({ note: entry.note, ...entry.to });
        }
      }
      const sections = canvasNow().sections.filter(
        (frame) => !op.sections.some((entry) => entry.section === frame.section),
      );
      for (const entry of op.sections) {
        if (entry.to !== null) {
          sections.push({ section: entry.section, ...entry.to });
        }
      }
      return { kind: "replied", reply: { type: "placed", canvas: { cards, sections } } };
    }
    default:
      throw new Error(`unexpected ${op.type}`);
  }
}

function boxes() {
  const shown = context();
  return {
    cards: new Map(shown.cards.map((card) => [card.note, card.rect])),
    frames: new Map(shown.frames.map((frame) => [frame.section.id, frame.rect])),
  };
}

const NOTHING_STORED: BoardSnapshot = { ...GARDEN, canvas: { cards: [], sections: [] } };

describe("the first placement on a board with nothing stored", () => {
  beforeEach(async () => {
    shell.snapshot = NOTHING_STORED;
    shell.sent = [];
    shell.answer = (op) => applied(op as Op);
    useWindow.setState({ board: { kind: "opening" }, placing: [], heights: HEIGHTS, notice: null });
    await start();
    useWindow.setState({ board: { kind: "open", snapshot: NOTHING_STORED, problem: null } });
    send({ type: "boardReplaced", view: DEFAULT_VIEW });
    await placesGivenStored();
  });

  it("stores, once the layout stored the board, the dropped card and the card it covers", async () => {
    const before = boxes();
    const into = before.frames.get(harvest);
    const from = before.cards.get(plants);
    const dx = (into?.x ?? 0) + 20 - (from?.x ?? 0);
    const dy = (into?.y ?? 0) + 40 - (from?.y ?? 0);
    dragBy(plants, dx, dy);
    await settle();
    await settle();
    const sent = shell.sent as Op[];
    expect(sent.map((op) => op.type)).toEqual(["moveNote", "placeCards"]);
    const placement = sent[1]?.type === "placeCards" ? sent[1] : null;
    expect(placement?.cards.map((card) => card.note).sort()).toEqual([plants, peas].sort());
    expect(placement?.cards.every((card) => card.from !== null)).toBe(true);
    const after = boxes();
    expect(after.cards.get(tomato)).toEqual(before.cards.get(tomato));
    const dropped = after.cards.get(plants);
    expect(after.cards.get(peas)).toEqual({
      ...before.cards.get(peas),
      y: (dropped?.y ?? 0) + (dropped?.height ?? 0) + CARD_GAP,
    });
    expect(after.frames.get(beds)).toEqual(before.frames.get(beds));
    const was = before.cards.get(plants);
    expect(after.cards.get(plants)).toEqual(
      was === undefined ? undefined : { ...was, x: was.x + dx, y: was.y + dy },
    );
    expect(cardNow(plants).section).toBe(harvest);
  });

  it("keeps a card dropped inside its own section where it was dropped and moves the card it covers below it", async () => {
    const before = boxes();
    dragBy(plants, 0, 30);
    await settle();
    await settle();
    expect((shell.sent as Op[]).map((op) => op.type)).toEqual(["placeCards"]);
    const after = boxes();
    const was = before.cards.get(plants);
    expect(after.cards.get(plants)).toEqual(
      was === undefined ? undefined : { ...was, y: was.y + 30 },
    );
    const dropped = after.cards.get(plants);
    expect(after.cards.get(tomato)).toEqual({
      ...before.cards.get(tomato),
      y: (dropped?.y ?? 0) + (dropped?.height ?? 0) + CARD_GAP,
    });
    expect(after.frames.get(harvest)).toEqual(before.frames.get(harvest));
  });
});

describe("a drop", () => {
  beforeEach(async () => {
    shell.snapshot = GARDEN;
    shell.sent = [];
    shell.answer = (op) => applied(op as Op);
    useWindow.setState({ board: { kind: "opening" }, placing: [], heights: HEIGHTS, notice: null });
    await start();
    useWindow.setState({ board: { kind: "open", snapshot: GARDEN, problem: null } });
    send({ type: "boardReplaced", view: DEFAULT_VIEW });
    await placesGivenStored();
  });

  it("sends one move for each note whose section changes, then one placement of every card", async () => {
    const at = centre(plants);
    send({ type: "pressed", at, button: "primary", target: "card", mods: NONE, card: plants });
    send(moveTo(at.x, at.y, []));
    const other = centre(tomato);
    send({
      type: "pressed",
      at: other,
      button: "primary",
      target: "card",
      mods: { ...NONE, shift: true },
      card: tomato,
    });
    send(moveTo(other.x, other.y, []));
    const peasAt = centre(peas);
    send({
      type: "pressed",
      at: peasAt,
      button: "primary",
      target: "card",
      mods: { ...NONE, shift: true },
      card: peas,
    });
    send(moveTo(peasAt.x, peasAt.y, []));
    expect(shell.sent).toEqual([]);

    dragBy(tomato, 560, 0);
    await settle();
    await settle();
    const sent = shell.sent as Op[];
    expect(sent.map((op) => op.type)).toEqual(["moveNote", "moveNote", "placeCards"]);
    const moveOf = (id: NoteId) => ({
      type: "moveNote",
      note: id,
      place: {
        base: { section: { type: "id", id: beds }, stack: null, order: null },
        to: { section: { type: "id", id: harvest }, stack: null, order: null },
      },
    });
    expect(sent.slice(0, 2)).toEqual(expect.arrayContaining([moveOf(plants), moveOf(tomato)]));
    const placed = sent[2]?.type === "placeCards" ? sent[2].cards : [];
    expect(placed).toHaveLength(3);
    expect(placed).toEqual(
      expect.arrayContaining([
        {
          note: plants,
          from: { x: 60, y: 64, section: { type: "section", id: beds } },
          to: { x: 620, y: 64, section: { type: "section", id: harvest } },
        },
        expect.objectContaining({
          note: tomato,
          to: expect.objectContaining({ section: { type: "section", id: harvest } }),
        }),
        expect.objectContaining({ note: peas }),
      ]),
    );
    expect(cardNow(plants).section).toBe(harvest);
    expect(useWindow.getState().placing).toEqual([]);
  });

  it("leaves a card whose move conflicts out of the placement and shows it where its file says", async () => {
    shell.answer = (op) => {
      const sent = op as Op;
      if (sent.type === "moveNote" && sent.note === plants) {
        return {
          kind: "replied",
          reply: { type: "conflict", current: { ...cardNow(plants), section: null } },
        };
      }
      return applied(sent);
    };
    dragBy(plants, 560, 0);
    await settle();
    await settle();
    const sent = shell.sent as Op[];
    expect(sent.map((op) => op.type)).toEqual(["moveNote", "placeCards", "placeCards"]);
    const placed = sent[1]?.type === "placeCards" ? sent[1].cards.map((card) => card.note) : [];
    expect(placed).not.toContain(plants);
    expect(cardNow(plants).section).toBeNull();
    const given = sent[2]?.type === "placeCards" ? sent[2].cards : [];
    expect(given.map((card) => [card.note, card.to?.section])).toEqual([
      [plants, { type: "loose" }],
    ]);
    expect(useWindow.getState().placing).toEqual([]);
    const shown = context().cards.find((card) => card.note === plants);
    expect(shown?.section).toBeNull();
  });

  it("keeps the moves and shows the canvas as it is when the placement conflicts", async () => {
    const theirs: Canvas = {
      ...GARDEN.canvas,
      cards: [{ note: plants, x: 3000, y: 3000, section: { type: "loose" } }],
    };
    shell.answer = (op) =>
      (op as Op).type === "placeCards"
        ? { kind: "replied", reply: { type: "placeConflict", current: theirs } }
        : applied(op as Op);
    dragBy(plants, 560, 0);
    await settle();
    await settle();
    await settle();
    expect(shell.sent.map((op) => (op as Op).type)).toEqual([
      "moveNote",
      "placeCards",
      "placeCards",
    ]);
    expect(cardNow(plants).section).toBe(harvest);
    expect(canvasNow()).toEqual(theirs);
    expect(noticeShown()).toBe(PLACES_CHANGED_ELSEWHERE);
    const shown = context();
    const card = shown.cards.find((entry) => entry.note === plants);
    const frame = shown.frames.find((entry) => entry.section.id === harvest);
    expect(card?.section).toBe(harvest);
    expect(card !== undefined && frame !== undefined && card.rect.x >= frame.rect.x).toBe(true);
  });

  it("says in plain words that a placement could not be written, and shows the board as it is", async () => {
    shell.answer = (op) =>
      (op as Op).type === "placeCards"
        ? {
            kind: "failed",
            failure: {
              kind: "io",
              message: "/tmp/garden/board.json: Permission denied (os error 13)",
            },
          }
        : applied(op as Op);
    const stored = canvasNow();
    dragBy(plants, 560, 0);
    await settle();
    await settle();
    await settle();
    expect(cardNow(plants).section).toBe(harvest);
    expect(noticeShown()).toBe(PLACES_NOT_WRITTEN);
    expect(useWindow.getState().placing).toEqual([]);
    expect(canvasNow()).toEqual(stored);
  });

  it.each([
    ["into another section", 560, 0, harvest],
    ["inside their section", 0, 30, beds],
  ] as const)(
    "places the other cards of a drop %s right after another program removed one, and says which",
    async (_, dx, dy, into) => {
      const gone = {
        kind: "failed",
        failure: { kind: "noteNotFound", message: "gone", note: tomato },
      };
      shell.answer = (op) => {
        const sent = op as Op;
        if (sent.type === "moveNote" && sent.note === tomato) {
          return gone;
        }
        if (sent.type === "placeCards" && sent.cards.some((card) => card.note === tomato)) {
          return gone;
        }
        return applied(sent);
      };
      const at = centre(plants);
      send({ type: "pressed", at, button: "primary", target: "card", mods: NONE, card: plants });
      send(moveTo(at.x, at.y, []));
      const other = centre(tomato);
      send({
        type: "pressed",
        at: other,
        button: "primary",
        target: "card",
        mods: { ...NONE, shift: true },
        card: tomato,
      });
      send(moveTo(other.x, other.y, []));
      const before = canvasNow().cards.find((card) => card.note === plants);
      dragBy(plants, dx, dy);
      await settle();
      await settle();
      await settle();
      expect(cardNow(plants).section).toBe(into);
      const stored = canvasNow().cards.find((card) => card.note === plants);
      expect(stored?.section).toEqual({ type: "section", id: into });
      expect([stored?.x, stored?.y]).toEqual([(before?.x ?? 0) + dx, (before?.y ?? 0) + dy]);
      expect(noticeShown()).toBe(placeOfRemovedNote("Tomato plan"));
      expect(useWindow.getState().placing).toEqual([]);
    },
  );

  it("sends a move of a card that names no section without a base", async () => {
    const loose: BoardSnapshot = {
      ...GARDEN,
      notes: GARDEN.notes.map((card) => (card.id === plants ? { ...card, section: null } : card)),
      canvas: {
        ...GARDEN.canvas,
        cards: [{ note: plants, x: 1200, y: 64, section: { type: "loose" } }],
      },
    };
    useWindow.setState({ board: { kind: "open", snapshot: loose, problem: null } });
    await placesGivenStored();
    const into = boxes().frames.get(harvest);
    const card = boxes().cards.get(plants);
    dragBy(plants, (into?.x ?? 0) + 20 - (card?.x ?? 0), (into?.y ?? 0) + 30 - (card?.y ?? 0));
    await settle();
    await settle();
    expect(shell.sent[0]).toEqual({
      type: "moveNote",
      note: plants,
      place: { base: null, to: { section: { type: "id", id: harvest }, stack: null, order: null } },
    });
  });
});

describe("nudges", () => {
  beforeEach(async () => {
    shell.snapshot = GARDEN;
    shell.sent = [];
    shell.answer = (op) => applied(op as Op);
    useWindow.setState({ board: { kind: "opening" }, placing: [], heights: HEIGHTS, notice: null });
    await start();
    useWindow.setState({ board: { kind: "open", snapshot: GARDEN, problem: null } });
    send({ type: "boardReplaced", view: DEFAULT_VIEW });
    await placesGivenStored();
    const at = centre(plants);
    send({ type: "pressed", at, button: "primary", target: "card", mods: NONE, card: plants });
    send(moveTo(at.x, at.y, []));
  });

  const nudgeDown = () =>
    send({
      type: "keyDown",
      pressed: keyEvent(US, "ArrowDown", { ...NONE, alt: true }),
      focus: "canvas",
      repeat: true,
    });

  const rested = () => new Promise((resolve) => setTimeout(resolve, NUDGE_REST_MS + 50));

  it("held down are shown at once and sent as one placement once they rest", async () => {
    for (let press = 0; press < 10; press += 1) {
      nudgeDown();
    }
    await settle();
    expect(shell.sent).toEqual([]);
    expect(context().cards.find((card) => card.note === plants)?.rect.y).toBe(74);
    await rested();
    await settle();
    const sent = shell.sent as Op[];
    expect(sent.map((op) => op.type)).toEqual(["placeCards"]);
    const placed = sent[0]?.type === "placeCards" ? sent[0].cards : [];
    expect(placed.find((card) => card.note === plants)).toEqual({
      note: plants,
      from: { x: 60, y: 64, section: { type: "section", id: beds } },
      to: { x: 60, y: 74, section: { type: "section", id: beds } },
    });
    expect(useWindow.getState().placing).toEqual([]);
  });

  it("are sent before a drop that follows them, and none is lost", async () => {
    for (let press = 0; press < 3; press += 1) {
      nudgeDown();
    }
    dragBy(tomato, 0, 20);
    await settle();
    await settle();
    await settle();
    const sent = shell.sent as Op[];
    expect(sent.map((op) => op.type)).toEqual(["placeCards", "placeCards"]);
    const first = sent[0]?.type === "placeCards" ? sent[0].cards : [];
    const second = sent[1]?.type === "placeCards" ? sent[1].cards : [];
    expect(first.find((card) => card.note === plants)?.to).toEqual({
      x: 60,
      y: 67,
      section: { type: "section", id: beds },
    });
    expect(second.find((card) => card.note === plants)).toBeUndefined();
    expect(canvasNow().cards.find((card) => card.note === plants)).toEqual({
      note: plants,
      x: 60,
      y: 67,
      section: { type: "section", id: beds },
    });
    await rested();
    expect(shell.sent).toHaveLength(2);
  });
});

describe("places the layout gives", () => {
  const placements = () => (shell.sent as Op[]).filter((op) => op.type === "placeCards");

  async function openWith(snapshot: BoardSnapshot, heights: ReadonlyMap<NoteId, number>) {
    shell.snapshot = snapshot;
    shell.sent = [];
    shell.answer = (op) => applied(op as Op);
    useWindow.setState({ board: { kind: "opening" }, placing: [], heights, notice: null });
    await start();
    useWindow.setState({ board: { kind: "open", snapshot, problem: null } });
    send({ type: "boardReplaced", view: DEFAULT_VIEW });
    await settle();
    await settle();
  }

  it("are stored at once on a board with nothing stored, once every card is measured", async () => {
    await openWith(NOTHING_STORED, new Map());
    expect(shell.sent).toEqual([]);
    useWindow.setState({ heights: HEIGHTS });
    await settle();
    await settle();
    const sent = placements();
    expect(sent).toHaveLength(1);
    const placement = sent[0]?.type === "placeCards" ? sent[0] : null;
    expect(placement?.cards.map((card) => card.note).sort()).toEqual([plants, tomato, peas].sort());
    expect(placement?.cards.every((card) => card.from === null)).toBe(true);
    expect(placement?.sections.map((frame) => frame.section).sort()).toEqual(
      [beds, harvest].sort(),
    );
    expect(useWindow.getState().notice).toBeNull();
    expect(canvasNow().cards).toHaveLength(3);
  });

  it("write nothing when a stored board needs none", async () => {
    await openWith(NOTHING_STORED, HEIGHTS);
    const stored = { ...NOTHING_STORED, canvas: canvasNow() };
    await openWith(stored, HEIGHTS);
    expect(shell.sent).toEqual([]);
  });

  it("are stored for a note that arrives, and for nothing else", async () => {
    await openWith(NOTHING_STORED, HEIGHTS);
    shell.sent = [];
    const seeds = noteId("n4");
    const now = useWindow.getState().board;
    if (now.kind !== "open") {
      throw new Error("the board is not open");
    }
    useWindow.setState({
      heights: new Map(HEIGHTS).set(seeds, 80),
      board: {
        ...now,
        snapshot: {
          ...now.snapshot,
          notes: [...now.snapshot.notes, note("n4", "Seed swap list", "s2")],
        },
      },
    });
    await settle();
    await settle();
    const sent = placements();
    expect(sent).toHaveLength(1);
    const placement = sent[0]?.type === "placeCards" ? sent[0] : null;
    expect(placement?.cards.map((card) => [card.note, card.from])).toEqual([[seeds, null]]);
    expect(placement?.sections).toEqual([]);
  });

  it("stored first by another window are drawn as that window stored them, without a notice", async () => {
    const theirs: Canvas = {
      cards: [
        { note: plants, x: 60, y: 64, section: { type: "section", id: beds } },
        { note: tomato, x: 60, y: 176, section: { type: "section", id: beds } },
        { note: peas, x: 384, y: 64, section: { type: "section", id: harvest } },
      ],
      sections: [
        { section: beds, x: 40, y: 44, w: 276, h: 300 },
        { section: harvest, x: 364, y: 44, w: 276, h: 200 },
      ],
    };
    shell.answer = (op) =>
      (op as Op).type === "placeCards"
        ? { kind: "replied", reply: { type: "placeConflict", current: theirs } }
        : applied(op as Op);
    useWindow.setState({
      board: { kind: "open", snapshot: NOTHING_STORED, problem: null },
      notice: null,
    });
    shell.sent = [];
    await settle();
    await settle();
    expect(placements()).toHaveLength(1);
    expect(canvasNow()).toEqual(theirs);
    expect(useWindow.getState().notice).toBeNull();
    expect(context().cards.find((card) => card.note === tomato)?.rect).toMatchObject({
      x: 60,
      y: 176,
    });
  });
});
