import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Box, centreOf, launchGarden, readBoard } from "../board-page.ts";
import type { Journey, OperationCount, Point, PointerOptions, RunningApp } from "../driver.ts";
import { BOARD, changedFiles, treeHashes, wb } from "../garden.ts";

const CARD_WIDTH = 236;

import { offRule, restsAt, ringFrames, watchRing } from "./selection.ts";

const DRAG_STEPS = 6;
const LEAST_DRAG_FRAMES = 10;
const RING_DRAG_STEPS = 40;
const ZOOMS: readonly (readonly [zoom: number, key: "Minus" | "Equal", presses: number])[] = [
  [1, "Equal", 0],
  [2.5, "Equal", 5],
  [0.04, "Minus", 15],
];
const SHIFT: PointerOptions = { modifiers: ["Shift"] };

type Json = { readonly [key: string]: unknown };

async function boardFile(workspace: string): Promise<Json> {
  return JSON.parse(await readFile(join(workspace, BOARD, "board.json"), "utf8"));
}

async function noteFile(workspace: string, note: string): Promise<string> {
  const folder = join(workspace, BOARD);
  const name = (await readdir(folder)).find((entry) => entry.endsWith(`-${note}.md`));
  if (name === undefined) {
    throw new Error(`no file of the note ${note}`);
  }
  return readFile(join(folder, name), "utf8");
}

function cardsOf(file: Json): Json {
  const cards = file.cards;
  return typeof cards === "object" && cards !== null ? (cards as Json) : {};
}

function withoutCanvas(file: Json): Json {
  const { cards: _cards, sections: _sections, ...rest } = file;
  return rest;
}

async function pressAndDrag(
  app: RunningApp,
  from: Point,
  to: Point,
  dragged: number,
  steps: number = DRAG_STEPS,
  between: (app: RunningApp) => Promise<unknown> = async () => undefined,
) {
  await app.pointer(from, "down");
  for (let step = 1; step <= steps; step += 1) {
    const share = step / steps;
    await app.pointer(
      { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share },
      "drag",
    );
    await between(app);
    if (step === Math.ceil(steps / DRAG_STEPS)) {
      await app.waitFor(
        (count) => document.querySelectorAll(".card.dragging").length === count,
        { timeout: 3_000 },
        dragged,
      );
    }
  }
}

function litSections(): readonly string[] {
  return Array.from(document.querySelectorAll(".section.drop-target"), (frame) =>
    String(frame.getAttribute("data-section-body")),
  );
}

async function dropsDone(app: RunningApp, before: readonly OperationCount[], placements: number) {
  const counted = (operations: readonly OperationCount[]) =>
    operations
      .filter((operation) => operation.kind === "placeCards")
      .reduce((sum, operation) => sum + operation.count, 0);
  const deadline = Date.now() + 5_000;
  while (counted(await app.operations()) < counted(before) + placements) {
    if (Date.now() > deadline) {
      throw new Error(`no placement arrived: ${JSON.stringify(await app.operations())}`);
    }
    await app.waitFor(() => document.querySelector(".card.dragging") === null, { timeout: 1_000 });
  }
}

function nextFrame(app: RunningApp): Promise<unknown> {
  return app.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => drawn(null))));
}

function selectedInView(): { readonly id: string; readonly at: Point } | null {
  const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
  if (canvas === undefined) {
    return null;
  }
  for (const card of document.querySelectorAll(".card.selected")) {
    const box = card.getBoundingClientRect();
    const at = {
      x: box.x + box.width / 2,
      y: box.y + Math.min(box.height / 2, 8 + box.height / 10),
    };
    const inside =
      at.x > canvas.left + 80 &&
      at.x < canvas.right - 80 &&
      at.y > canvas.top + 80 &&
      at.y < canvas.bottom - 80;
    if (inside && document.elementFromPoint(at.x, at.y)?.closest("[data-card]") === card) {
      return { id: String(card.getAttribute("data-card")), at };
    }
  }
  return null;
}

async function ringFollowsTheDrag(app: RunningApp, zoom: number): Promise<string | null> {
  await restsAt(app, zoom);
  const grabbed = await app.evaluate(selectedInView);
  if (grabbed === null) {
    return `at ${zoom}: no selected card can be grabbed`;
  }
  await app.evaluate(watchRing, grabbed.id);
  const to = { x: grabbed.at.x + 60, y: grabbed.at.y + 40 };
  await pressAndDrag(app, grabbed.at, to, 3, RING_DRAG_STEPS, nextFrame);
  await app.press("Escape");
  await app.waitFor(() => document.querySelector(".card.dragging") === null, { timeout: 3_000 });
  await app.pointer(to, "up");
  const frames = await app.evaluate(ringFrames);
  if (frames.length < LEAST_DRAG_FRAMES) {
    return `at ${zoom}: only ${frames.length} frames were read`;
  }
  const off = frames.filter(offRule);
  return off.length === 0
    ? null
    : `at ${zoom}: ${off.length} of ${frames.length} frames show the ring off its card, first [ms, zoom, ring px, edge px, px apart]: ${JSON.stringify(off.slice(0, 4))}`;
}

const UNDER_THE_POINTER = 1;

type Grip = { readonly note: string; readonly world: Point };

async function cardBox(app: RunningApp, note: string): Promise<Box> {
  await nextFrame(app);
  const box = await app.evaluate((id) => {
    const rect = document.querySelector(`[data-card="${id}"]`)?.getBoundingClientRect();
    return rect === undefined
      ? null
      : { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }, note);
  assert.ok(box !== null, `the card ${note} is shown`);
  return box;
}

async function gripOf(app: RunningApp, note: string): Promise<{ grip: Grip; at: Point }> {
  const box = await cardBox(app, note);
  const zoom = box.width / CARD_WIDTH;
  const down = await app.evaluate(
    ({ id, rect }) => {
      for (let y = rect.y + 4; y < rect.y + rect.height; y += 4) {
        const hit = document.elementFromPoint(rect.x + rect.width / 2, y);
        if (hit?.closest("[data-card]")?.getAttribute("data-card") === id) {
          return y - rect.y;
        }
      }
      return null;
    },
    { id: note, rect: box },
  );
  assert.ok(down !== null, `the card ${note} can be pressed`);
  const at = { x: box.x + box.width / 2, y: box.y + down };
  return { grip: { note, world: { x: box.width / 2 / zoom, y: down / zoom } }, at };
}

async function offPointer(app: RunningApp, grip: Grip, pointer: Point): Promise<number> {
  const box = await cardBox(app, grip.note);
  const zoom = box.width / CARD_WIDTH;
  return Math.hypot(
    box.x + grip.world.x * zoom - pointer.x,
    box.y + grip.world.y * zoom - pointer.y,
  );
}

async function keptUnderThePointer(app: RunningApp, note: string): Promise<string[]> {
  const misses: string[] = [];
  const { grip, at } = await gripOf(app, note);
  const pointer = { x: at.x + 60, y: at.y + 40 };
  await pressAndDrag(app, at, pointer, 1);
  const changes: readonly [string, () => Promise<void>][] = [
    ["a wheel pan", () => app.wheel(pointer, { dx: 60, dy: -45 })],
    ["⌘=", () => app.press("Equal", { modifiers: ["Meta"] })],
  ];
  for (const [name, change] of changes) {
    await change();
    await app.waitFor(() => document.querySelector(".gliding") === null, { timeout: 3_000 });
    const off = await offPointer(app, grip, pointer);
    if (off > UNDER_THE_POINTER) {
      misses.push(`after ${name} the card is ${off.toFixed(1)} px off the pointer`);
    }
  }
  await app.press("Escape");
  await app.pointer(pointer, "up");
  return misses;
}

async function grabbedDuringAGlide(app: RunningApp, note: string): Promise<string[]> {
  await app.wheel({ x: 500, y: 400 }, { dx: -120, dy: -80 });
  const { at } = await gripOf(app, note);
  await app.press("Digit1", { modifiers: ["Shift"] });
  await app.pointer(at, "down");
  const pressed = await cardBox(app, note);
  const zoom = pressed.width / CARD_WIDTH;
  const grip = { note, world: { x: (at.x - pressed.x) / zoom, y: (at.y - pressed.y) / zoom } };
  const misses: string[] = [];
  for (let step = 1; step <= 12; step += 1) {
    const pointer = { x: at.x + step * 10, y: at.y + step * 10 };
    await app.pointer(pointer, "drag");
    const off = await offPointer(app, grip, pointer);
    if (off > UNDER_THE_POINTER) {
      misses.push(`step ${step}: ${off.toFixed(1)} px`);
    }
  }
  await app.press("Escape");
  await app.pointer(at, "up");
  return misses;
}

const ARRIVING = "Arrived during a drag";

function cardCount(): string {
  return document.querySelector(".card-count")?.textContent ?? "";
}

function boxesNow(): [string, number, number, number, number][] {
  return Array.from(document.querySelectorAll("[data-card], [data-section-body]"), (element) => {
    const rect = element.getBoundingClientRect();
    const id = element.getAttribute("data-card") ?? element.getAttribute("data-section-body") ?? "";
    return [id, rect.x, rect.y, rect.width, rect.height];
  });
}

async function noteArrivingDuringADrag(
  app: RunningApp,
  workspace: string,
  note: string,
): Promise<string[]> {
  const { at } = await gripOf(app, note);
  await pressAndDrag(app, at, { x: at.x + 40, y: at.y + 30 }, 1);
  const before = (await app.evaluate(boxesNow)).filter(([id]) => id !== note);
  const countBefore = await app.evaluate(cardCount);
  await wb(workspace, "note", "add", "--title", ARRIVING, "--section", "Harvest", "--body", "");
  await app.waitFor(
    (was) => document.querySelector(".card-count")?.textContent !== was,
    {
      timeout: 5_000,
    },
    countBefore,
  );
  await nextFrame(app);
  const during = (await app.evaluate(boxesNow)).filter(([id]) => id !== note);
  await app.press("Escape");
  await app.pointer({ x: at.x + 40, y: at.y + 30 }, "up");
  await app.waitFor(
    (title) =>
      Array.from(document.querySelectorAll(".card-title")).some((t) => t.textContent === title),
    { timeout: 5_000 },
    ARRIVING,
  );
  const misses: string[] = [];
  const was = new Map(before.map(([id, ...box]) => [id, box.join(",")]));
  for (const [id, ...box] of during) {
    if (was.get(id) !== box.join(",")) {
      misses.push(
        `${id} was ${was.get(id) ?? "not shown"} before the note arrived and ${box.join(",")} after`,
      );
    }
  }
  return misses;
}

export const dragDrop: Journey = {
  name: "a card dropped into a section belongs to it, in its file as well",
  async run(driver) {
    const { app, garden } = await launchGarden(driver);
    const { workspace } = garden;
    const { plants, peas, tomato, swap } = garden.notes;
    const { harvest } = garden.sections;

    const hashesBefore = await treeHashes(join(workspace, BOARD));
    const fileBefore = await boardFile(workspace);
    const operationsBefore = await app.operations();
    const page = await readBoard(app);
    const harvestBox = page.frames.find((frame) => frame.id === harvest)?.box;
    assert.ok(harvestBox !== undefined, "the Harvest frame is shown");
    const from = await centreOf(app, `[data-card="${plants}"] .card-title`);
    const to = { x: harvestBox.x + harvestBox.width / 2, y: harvestBox.y + harvestBox.height - 30 };

    await pressAndDrag(app, from, to, 1);
    await app.waitFor(litSections, { timeout: 3_000 });
    assert.deepEqual(await app.evaluate(litSections), [harvest], "the landing section is lit");
    await app.pointer(to, "up");
    await app.waitFor(() => document.querySelector(".section.drop-target") === null, {
      timeout: 3_000,
    });
    await dropsDone(app, operationsBefore, 1);

    const text = await noteFile(workspace, plants);
    assert.match(text, /^section: Harvest$/m, `the note file names Harvest:\n${text}`);
    const fileAfter = await boardFile(workspace);
    assert.deepEqual(
      withoutCanvas(fileAfter),
      withoutCanvas(fileBefore),
      "board.json differs only in its cards and sections",
    );
    assert.deepEqual(Object.keys(cardsOf(fileAfter)[plants] as Json), [
      "x",
      "y",
      "section",
      "noteSection",
    ]);
    const changed = changedFiles(hashesBefore, await treeHashes(join(workspace, BOARD)));
    assert.deepEqual(
      changed.filter((name) => name !== "board.json" && !name.startsWith(".history")),
      changed.filter((name) => name.endsWith(`-${plants}.md`)),
      `only the dropped note's file changed: ${changed.join(", ")}`,
    );
    const shown = await readBoard(app);
    const card = shown.cards.find((entry) => entry.id === plants)?.box;
    const frame = shown.frames.find((entry) => entry.id === harvest)?.box;
    assert.ok(card !== undefined && frame !== undefined);
    assert.ok(
      card.x + card.width / 2 > frame.x && card.x + card.width / 2 < frame.x + frame.width,
      "the card is shown where it was dropped, inside Harvest",
    );

    await app.click(await centreOf(app, `[data-card="${peas}"] .card-title`));
    for (const note of [tomato, swap]) {
      const at = await centreOf(app, `[data-card="${note}"] .card-title`);
      await app.pointer(at, "down", SHIFT);
      await app.pointer(at, "up", SHIFT);
    }
    await app.waitFor(() => document.querySelectorAll(".card.selected").length === 3, {
      timeout: 3_000,
    });
    const settledBefore = await readBoard(app);
    const hashesBeforeEscape = await treeHashes(join(workspace, BOARD));
    const operationsBeforeEscape = await app.operations();
    const grip = await centreOf(app, `[data-card="${peas}"] .card-title`);
    await pressAndDrag(app, grip, { x: grip.x + 180, y: grip.y + 120 }, 3);
    await app.press("Escape");
    await app.waitFor(() => document.querySelector(".card.dragging") === null, { timeout: 3_000 });
    await app.pointer({ x: grip.x + 180, y: grip.y + 120 }, "up");
    const settledAfter = await readBoard(app);
    assert.deepEqual(
      settledAfter.cards.map((entry) => [entry.id, entry.box]),
      settledBefore.cards.map((entry) => [entry.id, entry.box]),
      "every card is back where it was",
    );
    assert.equal(
      await app.evaluate(() => document.querySelectorAll(".card.selected").length),
      3,
      "Escape kept the selection",
    );
    assert.deepEqual(
      changedFiles(hashesBeforeEscape, await treeHashes(join(workspace, BOARD))),
      [],
      "nothing on disk changed",
    );
    assert.deepEqual(await app.operations(), operationsBeforeEscape, "no operation was sent");

    assert.deepEqual(
      await noteArrivingDuringADrag(app, workspace, plants),
      [],
      "a note that arrives during a drag moves nothing until the drag ends",
    );
    assert.deepEqual(
      await keptUnderThePointer(app, plants),
      [],
      "a view change in the middle of a drag keeps the card under the pointer",
    );
    assert.deepEqual(
      await grabbedDuringAGlide(app, swap),
      [],
      "a card pressed while the view glides is dragged under the pointer",
    );

    const misses: string[] = [];
    for (const [zoom, key, presses] of ZOOMS) {
      await app.press("Digit2", { modifiers: ["Shift"] });
      await app.waitFor(() => document.querySelector(".gliding") === null, { timeout: 3_000 });
      await app.press("Digit0", { modifiers: ["Meta"] });
      await restsAt(app, 1);
      for (let press = 0; press < presses; press += 1) {
        await app.press(key, { modifiers: ["Meta"] });
      }
      const miss = await ringFollowsTheDrag(app, zoom);
      if (miss !== null) {
        misses.push(miss);
      }
    }
    assert.deepEqual(misses, [], "a dragged selected card takes its ring along in every frame");
    await app.quit();
  },
};
