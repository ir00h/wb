import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cardsShown, eventually } from "../board-page.ts";
import type { Journey } from "../driver.ts";
import { BOARD, plantGarden } from "../garden.ts";

const LEFT_AT = { x: -300, y: 40, zoom: 0.5 };
const SAVED_WITHIN_MS = 5_000;

type View = { readonly x: number; readonly y: number; readonly zoom: number };

async function viewInFile(workspace: string): Promise<View | null> {
  const file = JSON.parse(await readFile(join(workspace, BOARD, "board.json"), "utf8"));
  return file.view ?? null;
}

function shownView(): View | null {
  const world = document.querySelector(".world");
  const scaled = document.querySelector(".world-scale");
  if (world === null || scaled === null) {
    return null;
  }
  const at = new DOMMatrix(getComputedStyle(world).transform);
  const zoom = new DOMMatrix(getComputedStyle(scaled).transform).a * at.a;
  return { x: at.e, y: at.f, zoom };
}

export const savedView: Journey = {
  name: "a board opens at the view it was left at",
  async run(driver) {
    const app = await driver.launch({
      prepare: async (workspace) => {
        await plantGarden(workspace);
        const path = join(workspace, BOARD, "board.json");
        const file = JSON.parse(await readFile(path, "utf8"));
        await writeFile(path, `${JSON.stringify({ ...file, view: LEFT_AT }, null, 2)}\n`);
      },
    });
    await cardsShown(app, 4);
    const opened = await app.waitFor(
      (wanted) => {
        const world = document.querySelector(".world");
        const scaled = document.querySelector(".world-scale");
        if (world === null || scaled === null) {
          return null;
        }
        const at = new DOMMatrix(getComputedStyle(world).transform);
        const zoom = new DOMMatrix(getComputedStyle(scaled).transform).a * at.a;
        return at.e === wanted.x && at.f === wanted.y && zoom === wanted.zoom
          ? { x: at.e, y: at.f, zoom }
          : null;
      },
      { timeout: 3_000 },
      LEFT_AT,
    );
    assert.deepEqual(opened, LEFT_AT);
    assert.deepEqual(await viewInFile(app.workspace), LEFT_AT, "opening wrote nothing");

    await app.press("Digit0", { modifiers: ["Meta"] });
    const saved = await eventually(
      async () => (await viewInFile(app.workspace))?.zoom === 1,
      SAVED_WITHIN_MS,
    );
    assert.ok(saved, `the view was not saved: ${JSON.stringify(await viewInFile(app.workspace))}`);
    const now = await app.evaluate(shownView);
    const written = await viewInFile(app.workspace);
    assert.ok(now !== null && written !== null);
    assert.ok(Math.abs(now.x - written.x) <= 0.5 && Math.abs(now.y - written.y) <= 0.5);

    await app.press("Equal", { modifiers: ["Meta"] });
    await app.waitFor(
      (zoom) => {
        const scaled = document.querySelector(".world-scale");
        const world = document.querySelector(".world");
        if (scaled === null || world === null) {
          return false;
        }
        const shown =
          new DOMMatrix(getComputedStyle(scaled).transform).a *
          new DOMMatrix(getComputedStyle(world).transform).a;
        return Math.abs(shown - zoom) < 1e-9;
      },
      { timeout: 3_000 },
      1.25,
    );
    await app.quit();
    assert.equal(
      (await viewInFile(app.workspace))?.zoom,
      1.25,
      "a zoom right before the quit was saved",
    );

    const far = await driver.launch({
      prepare: async (workspace) => {
        await plantGarden(workspace);
        const path = join(workspace, BOARD, "board.json");
        const file = JSON.parse(await readFile(path, "utf8"));
        await writeFile(
          path,
          `${JSON.stringify({ ...file, view: { x: 1e308, y: 0, zoom: 1 } }, null, 2)}\n`,
        );
      },
    });
    await cardsShown(far, 4);
    await far.press("Digit1", { modifiers: ["Shift"] });
    await far.waitFor(() => document.querySelector(".gliding") === null, { timeout: 3_000 });
    const inSight = await far.evaluate(() => {
      const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
      return Array.from(document.querySelectorAll("[data-card]")).filter((card) => {
        const box = card.getBoundingClientRect();
        return (
          canvas !== undefined &&
          box.right > canvas.left &&
          box.left < canvas.right &&
          box.bottom > canvas.top &&
          box.top < canvas.bottom
        );
      }).length;
    });
    assert.equal(
      inSight,
      4,
      "a saved view far beyond any card opens like an unusable one, and ⇧1 shows every card",
    );
    await far.quit();

    const nothingInSight = await driver.launch({
      prepare: async (workspace) => {
        await plantGarden(workspace);
        const path = join(workspace, BOARD, "board.json");
        const file = JSON.parse(await readFile(path, "utf8"));
        await writeFile(
          path,
          `${JSON.stringify({ ...file, view: { x: 10_000_000, y: 0, zoom: 1 } }, null, 2)}\n`,
        );
      },
    });
    await cardsShown(nothingInSight, 4);
    assert.equal(
      await nothingInSight.evaluate(cardsInSight),
      4,
      "a saved view in sight of no card opens at the start",
    );
    await nothingInSight.quit();
  },
};

function cardsInSight(): number {
  const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
  return Array.from(document.querySelectorAll("[data-card]")).filter((card) => {
    const box = card.getBoundingClientRect();
    return (
      canvas !== undefined &&
      box.right > canvas.left &&
      box.left < canvas.right &&
      box.bottom > canvas.top &&
      box.top < canvas.bottom
    );
  }).length;
}
