import assert from "node:assert/strict";
import { chmod, cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type Box,
  centreOf,
  eventually,
  launchGarden,
  type PageBoard,
  readBoard,
} from "../board-page.ts";
import type { Driver, Journey, OperationCount, Point, RunningApp } from "../driver.ts";
import { BOARD, type Garden, plantGarden, wb } from "../garden.ts";

const HALF_A_PIXEL = 0.5;
const DRAG_STEPS = 6;

type Json = { readonly [key: string]: unknown };

type Shown = ReadonlyMap<string, Box>;

function boxesOf(page: PageBoard): Shown {
  return new Map([
    ...page.cards.map((card) => [card.id, card.box] as const),
    ...page.frames.map((frame) => [frame.id, frame.box] as const),
  ]);
}

const near = (a: Box, b: Box): boolean =>
  Math.abs(a.x - b.x) <= HALF_A_PIXEL &&
  Math.abs(a.y - b.y) <= HALF_A_PIXEL &&
  Math.abs(a.width - b.width) <= HALF_A_PIXEL &&
  Math.abs(a.height - b.height) <= HALF_A_PIXEL;

const holds = (grown: Box, was: Box): boolean =>
  grown.x <= was.x + HALF_A_PIXEL &&
  grown.y <= was.y + HALF_A_PIXEL &&
  grown.x + grown.width >= was.x + was.width - HALF_A_PIXEL &&
  grown.y + grown.height >= was.y + was.height - HALF_A_PIXEL;

function moved(before: Shown, after: Shown, touched: ReadonlySet<string>): string[] {
  return [...before].flatMap(([id, was]) => {
    const now = after.get(id);
    return touched.has(id) || (now !== undefined && near(now, was))
      ? []
      : [`${id} ${JSON.stringify(was)} -> ${JSON.stringify(now)}`];
  });
}

async function boardFile(workspace: string): Promise<Json> {
  return JSON.parse(await readFile(join(workspace, BOARD, "board.json"), "utf8"));
}

function keysOf(file: Json, key: string): string[] {
  const entries = file[key];
  return typeof entries === "object" && entries !== null ? Object.keys(entries).sort() : [];
}

const placements = (operations: readonly OperationCount[]): number =>
  operations
    .filter((operation) => operation.kind === "placeCards" && operation.outcome === "applied")
    .reduce((sum, operation) => sum + operation.count, 0);

async function placed(app: RunningApp, before: readonly OperationCount[]): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (placements(await app.operations()) <= placements(before)) {
    if (Date.now() > deadline) {
      throw new Error(`no placement was applied: ${JSON.stringify(await app.operations())}`);
    }
    await app.waitFor(() => document.querySelector(".card.dragging") === null, { timeout: 1_000 });
  }
}

async function dropBy(app: RunningApp, note: string, by: Point): Promise<void> {
  const from = await centreOf(app, `[data-card="${note}"] .card-title`);
  await app.pointer(from, "down");
  for (let step = 1; step <= DRAG_STEPS; step += 1) {
    const share = step / DRAG_STEPS;
    await app.pointer({ x: from.x + by.x * share, y: from.y + by.y * share }, "drag");
  }
  await app.pointer({ x: from.x + by.x, y: from.y + by.y }, "up");
}

type Case = {
  readonly name: string;
  readonly act: (app: RunningApp, garden: Garden, page: PageBoard) => Promise<Point>;
  readonly touched: (garden: Garden) => readonly string[];
};

function boxOf(page: PageBoard, id: string): Box {
  const found = [...page.cards, ...page.frames].find((entry) => entry.id === id)?.box;
  assert.ok(found !== undefined, `${id} is shown`);
  return found;
}

const CASES: readonly Case[] = [
  {
    name: "a drop inside its own section",
    act: async (app, garden) => {
      await dropBy(app, garden.notes.plants, { x: 0, y: 30 });
      return { x: 0, y: 30 };
    },
    touched: (garden) => [garden.notes.plants, garden.sections.beds],
  },
  {
    name: "a drop into another section",
    act: async (app, garden, page) => {
      const card = boxOf(page, garden.notes.plants);
      const harvest = boxOf(page, garden.sections.harvest);
      const by = { x: harvest.x + 20 - card.x, y: harvest.y + harvest.height - card.y };
      await dropBy(app, garden.notes.plants, by);
      return by;
    },
    touched: (garden) => [garden.notes.plants, garden.sections.harvest],
  },
  {
    name: "a drop out of every section",
    act: async (app, garden, page) => {
      const beds = boxOf(page, garden.sections.beds);
      const card = boxOf(page, garden.notes.plants);
      const by = { x: 0, y: beds.y + beds.height + 80 - card.y };
      await dropBy(app, garden.notes.plants, by);
      return by;
    },
    touched: (garden) => [garden.notes.plants],
  },
  {
    name: "a first nudge",
    act: async (app, garden) => {
      await app.click(await centreOf(app, `[data-card="${garden.notes.plants}"] .card-title`));
      await app.waitFor(() => document.querySelectorAll(".card.selected").length === 1, {
        timeout: 3_000,
      });
      await app.press("ArrowDown", { modifiers: ["Alt"] });
      return { x: 0, y: 1 };
    },
    touched: (garden) => [garden.notes.plants, garden.sections.beds],
  },
];

async function relaunched(driver: Driver, app: RunningApp): Promise<RunningApp> {
  return driver.launch({
    prepare: async (workspace) => {
      await cp(app.workspace, workspace, { recursive: true });
    },
  });
}

async function firstPlacement(driver: Driver, step: Case): Promise<void> {
  const { app, garden } = await launchGarden(driver);
  const before = await readBoard(app);
  const operations = await app.operations();
  const by = await step.act(app, garden, before);
  await placed(app, operations);
  const after = await readBoard(app);
  const touched = new Set(step.touched(garden));
  const still = moved(boxesOf(before), boxesOf(after), touched);
  assert.deepEqual(still, [], `${step.name}: nothing anybody did not touch moved`);
  const card = boxOf(before, garden.notes.plants);
  const now = boxOf(after, garden.notes.plants);
  assert.ok(
    near(now, { ...card, x: card.x + by.x, y: card.y + by.y }),
    `${step.name}: the card stays where it was put, ${JSON.stringify(now)} against ${JSON.stringify(card)} moved by ${JSON.stringify(by)}`,
  );
  for (const id of touched) {
    if (id !== garden.notes.plants) {
      assert.ok(holds(boxOf(after, id), boxOf(before, id)), `${step.name}: ${id} only grows`);
    }
  }
  const file = await boardFile(app.workspace);
  assert.deepEqual(keysOf(file, "cards"), Object.values(garden.notes).sort(), "every card stored");
  assert.deepEqual(
    keysOf(file, "sections"),
    Object.values(garden.sections).sort(),
    "every section stored",
  );
  const again = await relaunched(driver, app);
  const reopened = boxesOf(await readBoard(again));
  assert.deepEqual(
    moved(boxesOf(after), reopened, new Set()),
    [],
    `${step.name}: a restart draws every card and section where they were`,
  );
  await again.quit();
  await app.quit();
}

export const placement: Journey = {
  name: "a first placement stores the board as drawn and moves nothing else",
  async run(driver) {
    for (const step of CASES) {
      await firstPlacement(driver, step);
    }
  },
};

function storedGarden(garden: Garden): Json {
  const { beds, raised, harvest } = garden.sections;
  const { plants, tomato, peas, swap } = garden.notes;
  return {
    version: 2,
    name: "Garden",
    cards: {
      [plants]: { x: 60.0, y: 100.0, section: beds, noteSection: "Beds" },
      [tomato]: { x: 360.0, y: 160.0, section: raised, noteSection: "Beds / Raised beds" },
      [peas]: { x: 740.0, y: 100.0, section: harvest, noteSection: "Harvest" },
      [swap]: {
        x: 1100.0,
        y: 60.0,
        deleted: { at: 1795000000000.0, title: "Seed swap list", body: "Old.", source: "" },
      },
    },
    sections: {
      [beds]: { name: "Beds", note: "", hue: 120.0, x: 40.0, y: 40.0, w: 620.0, h: 420.0 },
      [raised]: {
        name: "Raised beds",
        note: "",
        parent: beds,
        hue: 210.0,
        x: 340.0,
        y: 100.0,
        w: 300.0,
        h: 300.0,
      },
      [harvest]: { name: "Harvest", note: "", hue: 40.0, x: 720.0, y: 40.0, w: 300.0, h: 300.0 },
    },
    configSections: [beds, raised, harvest],
  };
}

function overlapping(page: PageBoard): string[] {
  const found: string[] = [];
  page.cards.forEach((card, index) => {
    for (const other of page.cards.slice(index + 1)) {
      const [a, b] = [card.box, other.box];
      if (
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y
      ) {
        found.push(`${card.title} x ${other.title}`);
      }
    }
  });
  return found;
}

function innermostUnder(page: PageBoard, card: Box): string | null {
  const centre = { x: card.x + card.width / 2, y: card.y + card.height / 2 };
  const under = page.frames
    .filter(
      ({ box }) =>
        centre.x >= box.x &&
        centre.x <= box.x + box.width &&
        centre.y >= box.y &&
        centre.y <= box.y + box.height,
    )
    .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height);
  return under[0]?.id ?? null;
}

export const storedBoard: Journey = {
  name: "a stored board is drawn as stored, a note from outside lands on free space, a restored one can be placed",
  async run(driver) {
    const planted: { garden?: Garden; file?: Json } = {};
    const app = await driver.launch({
      prepare: async (workspace) => {
        const garden = await plantGarden(workspace);
        planted.garden = garden;
        planted.file = storedGarden(garden);
        await writeFile(
          join(workspace, BOARD, "board.json"),
          `${JSON.stringify(planted.file, null, 2)}\n`,
        );
      },
    });
    const { garden } = planted;
    assert.ok(garden !== undefined);
    const page = await readBoard(app);
    const beds = boxOf(page, garden.sections.beds);
    const origin = { x: beds.x - 40, y: beds.y - 40 };
    const stored = cardsIn(planted.file ?? {});
    for (const [id, at] of Object.entries(stored)) {
      const box = boxOf(page, id);
      assert.ok(
        Math.abs(box.x - origin.x - at.x) <= HALF_A_PIXEL &&
          Math.abs(box.y - origin.y - at.y) <= HALF_A_PIXEL,
        `${id} is drawn at its stored place: ${JSON.stringify(box)} against ${JSON.stringify(at)}`,
      );
    }

    const added = JSON.parse(
      await wb(
        app.workspace,
        "note",
        "add",
        "--title",
        "Bean poles",
        "--section",
        "Harvest",
        "--body",
        "Six.",
        "--json",
      ),
    ).id as string;
    await app.waitFor(
      (id) => document.querySelector(`[data-card="${id}"]`) !== null,
      { timeout: 5_000 },
      added,
    );
    await wb(app.workspace, "note", "mv", garden.notes.tomato, "--section", "Harvest");
    const tomato = garden.notes.tomato;
    const harvest = garden.sections.harvest;
    const deadline = Date.now() + 5_000;
    let now = await readBoard(app);
    while (innermostUnder(now, boxOf(now, tomato)) !== harvest && Date.now() < deadline) {
      now = await readBoard(app);
    }
    assert.equal(innermostUnder(now, boxOf(now, added)), harvest, "the added note is in Harvest");
    assert.equal(innermostUnder(now, boxOf(now, tomato)), harvest, "the moved note is in Harvest");
    assert.deepEqual(overlapping(now), [], "no card is drawn over another");
    assert.deepEqual(
      moved(boxesOf(page), boxesOf(now), new Set([tomato, harvest])),
      [],
      "nothing else moved",
    );
    const storedFor = async (note: string) =>
      (cardsOfFile(await boardFile(app.workspace)) as Record<string, Json>)[note]?.section;
    assert.ok(
      await eventually(
        async () => (await storedFor(added)) === harvest && (await storedFor(tomato)) === harvest,
        5_000,
      ),
      "the places the layout gave the added and the moved note are stored",
    );
    const swap = garden.notes.swap;
    const operations = await app.operations();
    await dropBy(app, swap, { x: -200, y: 300 });
    await placed(app, operations);
    const dropped = await readBoard(app);
    const was = boxOf(now, swap);
    assert.ok(
      near(boxOf(dropped, swap), { ...was, x: was.x - 200, y: was.y + 300 }),
      `the restored note's card stays where it was dropped: ${JSON.stringify(boxOf(dropped, swap))}`,
    );
    const entry = (cardsOfFile(await boardFile(app.workspace)) as Record<string, Json>)[swap];
    assert.equal(entry?.deleted, undefined, `the deleted mark is gone: ${JSON.stringify(entry)}`);
    const again = await relaunched(driver, app);
    assert.deepEqual(
      moved(boxesOf(dropped), boxesOf(await readBoard(again)), new Set()),
      [],
      "a restart draws every card where it was",
    );
    await again.quit();
    await app.quit();
  },
};

function cardsIn(file: Json): Record<string, Point> {
  const cards = file.cards;
  if (typeof cards !== "object" || cards === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(cards as Record<string, { x: number; y: number }>).map(([id, at]) => [
      id,
      { x: at.x, y: at.y },
    ]),
  );
}

function cardsOfFile(file: Json): Json {
  const cards = file.cards;
  return typeof cards === "object" && cards !== null ? (cards as Json) : {};
}

const HELD_NUDGES = 20;
const NUDGES_BEFORE_A_QUIT = 3;

function storedAt(file: Json, note: string): Point | null {
  const entry = (cardsOfFile(file) as Record<string, { x?: unknown; y?: unknown }>)[note];
  return typeof entry?.x === "number" && typeof entry.y === "number"
    ? { x: entry.x, y: entry.y }
    : null;
}

export const heldNudges: Journey = {
  name: "nudges held down are written once, and a quit right after them loses none",
  async run(driver) {
    const { app, garden } = await launchGarden(driver);
    const { plants } = garden.notes;
    await app.click(await centreOf(app, `[data-card="${plants}"] .card-title`));
    await app.waitFor(() => document.querySelectorAll(".card.selected").length === 1, {
      timeout: 3_000,
    });
    const before = boxOf(await readBoard(app), plants);
    const operations = await app.operations();
    const around: readonly ("ArrowRight" | "ArrowLeft" | "ArrowUp")[] = [
      "ArrowRight",
      "ArrowRight",
      "ArrowLeft",
      "ArrowUp",
    ];
    for (const key of around) {
      await app.press(key, { modifiers: ["Alt"] });
    }
    for (let press = 0; press < HELD_NUDGES; press += 1) {
      await app.press("ArrowDown", { modifiers: ["Alt"] });
    }
    await placed(app, operations);
    const written = placements(await app.operations()) - placements(operations);
    assert.equal(written, 1, `${HELD_NUDGES + around.length} nudges were written ${written} times`);
    const first = storedAt(await boardFile(app.workspace), plants);
    assert.ok(first !== null, "the nudged card is stored");
    const shown = boxOf(await readBoard(app), plants);
    assert.ok(
      near(shown, { ...before, x: before.x + 1, y: before.y + HELD_NUDGES - 1 }),
      `the card is shown 1 right and ${HELD_NUDGES - 1} lower: ${JSON.stringify(shown)}`,
    );
    for (let press = 0; press < NUDGES_BEFORE_A_QUIT; press += 1) {
      await app.press("ArrowDown", { modifiers: ["Alt"] });
    }
    await app.quit();
    const last = storedAt(await boardFile(app.workspace), plants);
    assert.deepEqual(
      last,
      { x: first.x, y: first.y + NUDGES_BEFORE_A_QUIT },
      "the nudges made right before the quit were written",
    );
  },
};

const NOT_WRITTEN =
  "The cards were not kept where you put them, because the board file could not be written. They are shown where the board has them.";

export const placesNotWritten: Journey = {
  name: "a placement that cannot be written says so in plain words",
  async run(driver) {
    const { app, garden } = await launchGarden(driver);
    const path = join(app.workspace, BOARD, "board.json");
    const page = await readBoard(app);
    const card = boxOf(page, garden.notes.plants);
    const harvest = boxOf(page, garden.sections.harvest);
    await chmod(path, 0o000);
    try {
      await dropBy(app, garden.notes.plants, {
        x: harvest.x + 20 - card.x,
        y: harvest.y + 40 - card.y,
      });
      const notice = await app.waitFor(
        () => document.querySelector(".notice,[role=status]")?.textContent ?? null,
        { timeout: 5_000 },
      );
      assert.ok(
        String(notice).includes(NOT_WRITTEN) && !String(notice).includes("/"),
        `the notice says what happened without a path: ${notice}`,
      );
    } finally {
      await chmod(path, 0o644);
    }
    await app.quit();
  },
};
