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

function middle(card: PageCard): Point {
  return { x: card.box.x + card.box.width / 2, y: card.box.y + card.box.height / 2 };
}

export const selection: Journey = {
  name: "a box selects three of five cards, and the bar counts them",
  async run(driver, artifacts) {
    const app = await driver.launch({
      prepare: async (workspace) => {
        await run(wbPath(), ["--workspace", workspace, "board", "add", "Garden"]);
        for (const title of TITLES) {
          await addNote(workspace, title, "none", [], `${title}, for the week.`);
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
    const rings = await app.evaluate(
      (ids) =>
        Array.from(document.querySelectorAll("[data-card]"), (card) => ({
          id: card.getAttribute("data-card"),
          ringed: ids.includes(String(card.getAttribute("data-card"))),
          outline: getComputedStyle(card).outlineStyle,
        })),
      boxed,
    );
    for (const ring of rings) {
      assert.equal(ring.outline, ring.ringed ? "solid" : "none", `the ring of ${ring.id}`);
    }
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
