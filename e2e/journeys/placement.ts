import assert from "node:assert/strict";
import { cp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Box, centreOf, launchGarden, type PageBoard, readBoard } from "../board-page.ts";
import type { Driver, Journey, OperationCount, Point, RunningApp } from "../driver.ts";
import { BOARD, type Garden } from "../garden.ts";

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
