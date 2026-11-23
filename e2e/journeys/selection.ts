import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  cardsShown,
  centreOf,
  launchGarden,
  openEditor,
  type PageCard,
  readBoard,
} from "../board-page.ts";
import type { Journey, Point, PointerOptions, RunningApp } from "../driver.ts";
import { addNote, wbPath } from "../garden.ts";

const run = promisify(execFile);

const TITLES = ["Plant list", "Seed swap list", "Pick peas", "Compost turns", "Water the beds"];
const DRAG_STEPS = 8;
const LEFT_OF_CARDS = 20;
const SHIFT: PointerOptions = { modifiers: ["Shift"] };

type Shown = { readonly selected: readonly string[]; readonly bar: string | null };

function shownSelection(): Shown {
  return {
    selected: Array.from(document.querySelectorAll(".card.selected"), (card) =>
      String(card.getAttribute("data-card")),
    ),
    bar: document.querySelector("[data-selection-count]")?.textContent ?? null,
  };
}

async function selectionIs(app: RunningApp, ids: readonly string[], bar: string | null) {
  const wanted = { selected: [...ids].sort(), bar };
  await app
    .waitFor(
      (expected) => {
        const selected = Array.from(document.querySelectorAll(".card.selected"), (card) =>
          String(card.getAttribute("data-card")),
        ).sort();
        const count = document.querySelector("[data-selection-count]")?.textContent ?? null;
        return (
          count === expected.bar &&
          selected.length === expected.selected.length &&
          selected.every((id, index) => id === expected.selected[index])
        );
      },
      { timeout: 5_000 },
      wanted,
    )
    .catch(async (error: unknown) => {
      const now = await app.evaluate(shownSelection);
      throw new Error(
        `the selection never became ${JSON.stringify(wanted)}; it is ${JSON.stringify(now)}\n${error}`,
      );
    });
}

async function drag(app: RunningApp, from: Point, to: Point, options: PointerOptions) {
  await app.pointer(from, "down", options);
  for (let step = 1; step <= DRAG_STEPS; step += 1) {
    const share = step / DRAG_STEPS;
    await app.pointer(
      { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share },
      "drag",
      options,
    );
  }
  await app.waitFor(() => document.querySelector("[data-selection-box]") !== null, {
    timeout: 3_000,
  });
  await app.pointer(to, "up", options);
}

type Releases = { __releases?: number };

async function clickChangesNothing(
  app: RunningApp,
  selector: string,
  ids: readonly string[],
  bar: string | null,
) {
  await app.evaluate(() => {
    const page = window as unknown as Releases;
    page.__releases = 0;
    window.addEventListener(
      "pointerup",
      () => {
        page.__releases = (page.__releases ?? 0) + 1;
      },
      { once: true },
    );
  });
  await app.click(await centreOf(app, selector));
  await app.waitFor(() => (window as unknown as Releases).__releases === 1, { timeout: 3_000 });
  await selectionIs(app, ids, bar);
}

type Keys = { __keys?: { readonly code: string; readonly prevented: boolean }[] };

async function selectAllPrevented(app: RunningApp): Promise<boolean> {
  await app.evaluate(() => {
    const page = window as unknown as Keys;
    page.__keys = [];
    window.addEventListener(
      "keydown",
      (event) => {
        page.__keys?.push({ code: event.code, prevented: event.defaultPrevented });
      },
      { once: true },
    );
  });
  await app.press("KeyA", { modifiers: ["Meta"] });
  const seen = await app.waitFor(
    () => {
      const keys = (window as unknown as Keys).__keys ?? [];
      return keys.length === 1 ? keys : null;
    },
    { timeout: 3_000 },
  );
  assert.ok(seen !== null, "the key reached the page");
  assert.deepEqual(
    seen.map((key) => key.code),
    ["KeyA"],
  );
  return seen.every((key) => key.prevented);
}

export type RingFrame = readonly [
  ms: number,
  zoom: number,
  ring: number,
  edge: number,
  apart: number,
];

type RingWatch = { __ring?: { frames: RingFrame[]; watching: boolean } };

const RING_TOLERANCE_PX = 0.5;
const LEAST_RING_FRAMES = 10;
const FRAMES_AFTER_REST_MS = 300;
const ZOOM_OUT_PRESSES = 15;
const SMALLEST_ZOOM = 0.04;
const PINCH_EVENTS = 12;

function restingZoom(): number | null {
  const world = document.querySelector(".world");
  const scaled = document.querySelector(".world-scale");
  if (
    world === null ||
    scaled === null ||
    document.querySelector(".gliding") !== null ||
    document.getAnimations().length > 0 ||
    new DOMMatrix(getComputedStyle(world).transform).a !== 1
  ) {
    return null;
  }
  return new DOMMatrix(getComputedStyle(scaled).transform).a;
}

export function watchRing(id: string): null {
  const page = window as unknown as RingWatch;
  const record = { frames: [] as RingFrame[], watching: true };
  page.__ring = record;
  const started = performance.now();
  const frame = () => {
    if (!record.watching) {
      return;
    }
    const world = document.querySelector(".world");
    const scaled = document.querySelector(".world-scale");
    const card = document.querySelector(`[data-card="${id}"]`);
    const ring = document.querySelector(`[data-ring="${id}"]`);
    if (world !== null && scaled !== null && card !== null && ring !== null) {
      const zoom =
        new DOMMatrix(getComputedStyle(world).transform).a *
        new DOMMatrix(getComputedStyle(scaled).transform).a;
      const style = getComputedStyle(ring);
      const spread = Number.parseFloat(style.boxShadow.trim().split(/\s+/).at(-1) ?? "");
      const cardBox = card.getBoundingClientRect();
      const ringBox = ring.getBoundingClientRect();
      record.frames.push([
        Math.round(performance.now() - started),
        zoom,
        Number.parseFloat(style.outlineWidth),
        spread,
        Math.max(
          Math.abs(cardBox.left - ringBox.left),
          Math.abs(cardBox.top - ringBox.top),
          Math.abs(cardBox.right - ringBox.right),
          Math.abs(cardBox.bottom - ringBox.bottom),
        ),
      ]);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return null;
}

export function ringFrames(): RingFrame[] {
  const record = (window as unknown as RingWatch).__ring;
  if (record === undefined) {
    return [];
  }
  record.watching = false;
  return record.frames;
}

export function offRule([, zoom, ring, edge, apart]: RingFrame): boolean {
  const width = Math.max(1, zoom);
  return (
    Math.abs(ring - width) > RING_TOLERANCE_PX ||
    Math.abs(edge - 2 * width) > RING_TOLERANCE_PX ||
    apart > RING_TOLERANCE_PX
  );
}

async function zoomRests(app: RunningApp, away: number) {
  await app.waitFor(
    (from) => {
      const world = document.querySelector(".world");
      const scaled = document.querySelector(".world-scale");
      if (
        world === null ||
        scaled === null ||
        document.querySelector(".gliding") !== null ||
        document.getAnimations().length > 0 ||
        new DOMMatrix(getComputedStyle(world).transform).a !== 1
      ) {
        return false;
      }
      return Math.abs(new DOMMatrix(getComputedStyle(scaled).transform).a - from) > 1e-6;
    },
    { timeout: 5_000 },
    away,
  );
}

export async function restsAt(app: RunningApp, zoom: number) {
  await app.waitFor(
    (wanted) => {
      const world = document.querySelector(".world");
      const scaled = document.querySelector(".world-scale");
      return (
        world !== null &&
        scaled !== null &&
        document.querySelector(".gliding") === null &&
        document.getAnimations().length === 0 &&
        new DOMMatrix(getComputedStyle(world).transform).a === 1 &&
        new DOMMatrix(getComputedStyle(scaled).transform).a === wanted
      );
    },
    { timeout: 5_000 },
    zoom,
  );
}

async function zoomOutFully(app: RunningApp) {
  for (let press = 0; press < ZOOM_OUT_PRESSES; press += 1) {
    await app.press("Minus", { modifiers: ["Meta"] });
  }
  await restsAt(app, SMALLEST_ZOOM);
}

async function ringWhile(
  app: RunningApp,
  ringed: string,
  name: string,
  zoom: () => Promise<void>,
): Promise<string | null> {
  const before = await app.waitFor(restingZoom, { timeout: 5_000 });
  assert.ok(before !== null, "the view rests before the zoom");
  await app.evaluate(watchRing, ringed);
  await zoom();
  await zoomRests(app, before);
  await new Promise((done) => setTimeout(done, FRAMES_AFTER_REST_MS));
  const frames = await app.evaluate(ringFrames);
  if (frames.length < LEAST_RING_FRAMES) {
    return `${name}: only ${frames.length} frames were read`;
  }
  const off = frames.filter(offRule);
  return off.length === 0
    ? null
    : `${name}: ${off.length} of ${frames.length} frames show the ring off its width or off its card on screen, first [ms, zoom, ring px, edge px, px between ring and card]: ${JSON.stringify(off.slice(0, 4))}`;
}

const NO_MENU_ON = [
  "[data-selection-count]",
  ".selection-bar",
  "[data-clear-selection]",
  ".canvas",
  "[data-card]",
];

function menusPrevented(selectors: readonly string[]): [string, boolean][] {
  return selectors.map((selector) => {
    const element = document.querySelector(selector);
    if (element === null) {
      return [selector, false];
    }
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
    element.dispatchEvent(menu);
    return [selector, menu.defaultPrevented];
  });
}

type Presses = { __presses?: Record<string, number> };

function countPresses(): null {
  const page = window as unknown as Presses;
  const counts: Record<string, number> = {};
  page.__presses = counts;
  for (const kind of ["pointerdown", "pointerup", "contextmenu"]) {
    window.addEventListener(kind, () => {
      counts[kind] = (counts[kind] ?? 0) + 1;
    });
  }
  return null;
}

async function rightDragFrom(app: RunningApp, selector: string) {
  await app.evaluate(countPresses);
  const from = await centreOf(app, selector);
  const to = { x: from.x - 100, y: from.y + 200 };
  await app.pointer(from, "down", { button: "right" });
  await app.pointer({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, "drag", {
    button: "right",
  });
  await app.pointer(to, "up", { button: "right" });
  const seen = await app
    .waitFor(
      () => {
        const counts = (window as unknown as Presses).__presses ?? {};
        return counts.pointerup === 1 ? counts : null;
      },
      { timeout: 3_000 },
    )
    .catch(async () => {
      const counts = await app.evaluate(() => (window as unknown as Presses).__presses ?? {});
      throw new Error(
        `a right drag from ${selector} never reached its release in the page; it saw ${JSON.stringify(counts)}`,
      );
    });
  assert.deepEqual(seen, { pointerdown: 1, contextmenu: 1, pointerup: 1 });
}

function middle(card: PageCard): Point {
  return { x: card.box.x + card.box.width / 2, y: card.box.y + card.box.height / 2 };
}

const WEEK = "This week";

export const selection: Journey = {
  name: "a box selects three of five cards, and the bar counts them",
  async run(driver, artifacts) {
    const app = await driver.launch({
      prepare: async (workspace) => {
        await run(wbPath(), ["--workspace", workspace, "board", "add", "Garden"]);
        await run(wbPath(), [
          "--workspace",
          workspace,
          "--board",
          "garden",
          "section",
          "add",
          WEEK,
        ]);
        for (const title of TITLES) {
          await addNote(workspace, title, WEEK, [], `${title}, for the week.`);
        }
      },
    });
    await cardsShown(app, TITLES.length);
    const board = await readBoard(app);
    const cards = [...board.cards].sort((a, b) => a.box.y - b.box.y);
    const [first, second, third, fourth, fifth] = cards;
    assert.ok(first && second && third && fourth && fifth, "five cards are shown");
    const boxed = [second, third, fourth].map((card) => card.id);

    await drag(
      app,
      { x: second.box.x - LEFT_OF_CARDS, y: middle(second).y },
      middle(fourth),
      SHIFT,
    );
    await selectionIs(app, boxed, "3 cards selected");
    await app.waitFor(() => document.querySelector("[data-selection-box]") === null, {
      timeout: 3_000,
    });
    const rings = await app.evaluate(() =>
      Array.from(document.querySelectorAll("[data-ring]"), (ring) =>
        String(ring.getAttribute("data-ring")),
      ).sort(),
    );
    assert.deepEqual(rings, [...boxed].sort(), "the ringed cards");
    await app.snapshot(join(artifacts, "selection-three-of-five.png"));

    await app.click(await centreOf(app, `[data-card="${first.id}"] .card-title`));
    await selectionIs(app, [first.id], null);
    await app.pointer(middle(fifth), "down", SHIFT);
    await app.pointer(middle(fifth), "up", SHIFT);
    await selectionIs(app, [first.id, fifth.id], "2 cards selected");
    await app.press("Escape");
    await selectionIs(app, [], null);

    const all = cards.map((card) => card.id);
    await app.press("KeyA", { modifiers: ["Meta"] });
    await selectionIs(app, all, "5 cards selected");
    await clickChangesNothing(app, "[data-selection-count]", all, "5 cards selected");
    assert.deepEqual(
      await app.evaluate(menusPrevented, NO_MENU_ON),
      NO_MENU_ON.map((selector) => [selector, true]),
      "a right press on the canvas opens no menu of the web view",
    );
    await rightDragFrom(app, "[data-selection-count]");
    await selectionIs(app, all, "5 cards selected");
    const cursors = await app.evaluate(() =>
      [".selection-bar", "[data-selection-count]"].map((selector) => [
        selector,
        getComputedStyle(document.querySelector(selector) ?? document.body).cursor,
      ]),
    );
    assert.deepEqual(cursors, [
      [".selection-bar", "default"],
      ["[data-selection-count]", "default"],
    ]);
    await app.click(await centreOf(app, "[data-clear-selection]"));
    await selectionIs(app, [], null);
    await app.press("KeyA", { modifiers: ["Meta"] });
    await selectionIs(app, all, "5 cards selected");
    await app.click({ x: first.box.x + first.box.width + 200, y: middle(first).y });
    await selectionIs(app, [], null);

    await openEditor(app, third.id);
    await selectionIs(app, [third.id], null);
    assert.equal(await selectAllPrevented(app), false, "⌘A in the editor is left to the text");
    await selectionIs(app, [third.id], null);
    await app.press("Escape");
    await app.waitFor(() => document.querySelector("[data-editor]") === null, { timeout: 3_000 });
    assert.equal(await selectAllPrevented(app), true, "⌘A on the canvas selects the cards");
    await selectionIs(app, all, "5 cards selected");
    await app.quit();
  },
};

export const ringFollowsZoom: Journey = {
  name: "the selection ring keeps its width on screen while the view zooms",
  async run(driver) {
    const { app, garden } = await launchGarden(driver);
    const all = Object.values(garden.notes);
    const ringed = garden.notes.plants;
    await app.press("KeyA", { modifiers: ["Meta"] });
    await selectionIs(app, all, "4 cards selected");
    const centre = await centreOf(app, ".canvas");

    const faults: (string | null)[] = [];
    await zoomOutFully(app);
    faults.push(
      await ringWhile(app, ringed, "⇧2 from 4%", () =>
        app.press("Digit2", { modifiers: ["Shift"] }),
      ),
    );
    await zoomOutFully(app);
    faults.push(
      await ringWhile(app, ringed, "⌘0 from 4%", () =>
        app.press("Digit0", { modifiers: ["Meta"] }),
      ),
    );
    await zoomOutFully(app);
    faults.push(
      await ringWhile(app, ringed, "a pinch in from 4%", async () => {
        for (let event = 0; event < PINCH_EVENTS; event += 1) {
          await app.wheel(centre, { dy: -20, modifiers: ["Control"] });
        }
      }),
    );
    await app.press("Digit0", { modifiers: ["Meta"] });
    await restsAt(app, 1);
    faults.push(
      await ringWhile(app, ringed, "a pinch out from 100%", () =>
        app.wheel(centre, { dy: 400, modifiers: ["Control"] }),
      ),
    );
    faults.push(
      await ringWhile(app, ringed, "⇧1 from 4%", () =>
        app.press("Digit1", { modifiers: ["Shift"] }),
      ),
    );
    assert.deepEqual(
      faults.filter((fault) => fault !== null),
      [],
    );
    await selectionIs(app, all, "4 cards selected");
    await app.quit();
  },
};

export const sectionTitleKeepsSelection: Journey = {
  name: "a click on a section title keeps the selection",
  async run(driver) {
    const { app, garden } = await launchGarden(driver);
    const all = Object.values(garden.notes);
    await app.press("KeyA", { modifiers: ["Meta"] });
    await selectionIs(app, all, "4 cards selected");
    for (const section of [garden.sections.beds, garden.sections.raised]) {
      await clickChangesNothing(
        app,
        `[data-section="${section}"] .section-title`,
        all,
        "4 cards selected",
      );
    }
    await app.quit();
  },
};
