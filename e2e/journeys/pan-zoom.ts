import assert from "node:assert/strict";
import { join } from "node:path";
import {
  allSaved,
  type Box,
  boardJson,
  boxOf,
  emptySpot,
  eventually,
  launchGarden,
  relaunched,
  SHOWN_WAIT,
  waitUntil,
} from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";

const PAN = { dx: 60, dy: 90 };
const TOLERANCE = 1;
const MOVE_WAIT_MS = 20_000;

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= TOLERANCE;
}

async function cardBox(app: RunningApp, note: string): Promise<Box> {
  return boxOf(app, `[data-card="${note}"]`);
}

async function boxComes(
  app: RunningApp,
  note: string,
  what: string,
  wanted: (box: Box) => boolean,
): Promise<Box> {
  let last = await cardBox(app, note);
  const came = await eventually(async () => {
    last = await cardBox(app, note);
    return wanted(last);
  }, MOVE_WAIT_MS);
  if (!came) {
    throw new Error(
      `waited ${MOVE_WAIT_MS} ms for ${what}; the card is at ${JSON.stringify(last)}`,
    );
  }
  return last;
}

function zoomShown(app: RunningApp): Promise<string | null> {
  return app.evaluate(() => document.querySelector(".zoom-level")?.textContent ?? null);
}

export const panZoom: Journey = {
  name: "the wheel and the keys pan and zoom, and the view comes back at the next start",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const note = garden.notes.tomato;
    const spot = await emptySpot(app);

    const start = await cardBox(app, note);
    await app.wheel(spot, { dx: PAN.dx, dy: PAN.dy });
    const panned = await boxComes(
      app,
      note,
      "a scroll to move the canvas",
      (box) => near(box.x, start.x - PAN.dx) && near(box.y, start.y - PAN.dy),
    );
    assert.ok(near(panned.width, start.width), "a scroll changed the zoom");

    await app.wheel(spot, { dy: -100, modifiers: ["Meta"] });
    const zoomedIn = await boxComes(
      app,
      note,
      "⌘-scroll to zoom in",
      (box) => box.width > panned.width + 10,
    );
    const anchor = (box: Box) => ({
      x: (spot.x - box.x) / box.width,
      y: (spot.y - box.y) / box.height,
    });
    assert.ok(
      Math.abs(anchor(zoomedIn).x - anchor(panned).x) < 0.01 &&
        Math.abs(anchor(zoomedIn).y - anchor(panned).y) < 0.01,
      "⌘-scroll did not zoom about the pointer",
    );
    await app.waitFor(
      (shown) => document.querySelector(".zoom-level")?.textContent !== shown,
      SHOWN_WAIT,
      "100%",
    );

    await app.press("Digit0", { modifiers: ["Meta"] });
    await boxComes(app, note, "⌘0 to zoom to 100%", (box) => near(box.width, start.width));
    assert.equal(await zoomShown(app), "100%");
    await app.press("ArrowUp", { modifiers: ["Meta"] });
    const keyedIn = await boxComes(
      app,
      note,
      "⌘↑ to zoom in",
      (box) => box.width > start.width + 10,
    );
    await app.press("ArrowDown", { modifiers: ["Meta"] });
    await boxComes(app, note, "⌘↓ to zoom out", (box) => box.width < keyedIn.width - 10);
    await app.press("ArrowDown", { modifiers: ["Meta"] });
    const keyedOut = await boxComes(
      app,
      note,
      "⌘↓ to zoom out again",
      (box) => box.width < start.width - 10,
    );

    await allSaved(app);
    await waitUntil("the view written to board.json", async () => {
      const view = (await boardJson(app.workspace)).view;
      return Math.abs(view.zoom - keyedOut.width / start.width) < 0.01;
    });
    const shownBeforeQuit = await cardBox(app, note);
    await app.snapshot(join(artifacts, "pan-zoom.png"));
    await app.quit();

    const again = await relaunched(driver, app, 4);
    const shownAfterStart = await cardBox(again, note);
    assert.ok(
      near(shownAfterStart.x, shownBeforeQuit.x) &&
        near(shownAfterStart.y, shownBeforeQuit.y) &&
        near(shownAfterStart.width, shownBeforeQuit.width),
      `the view did not come back at the next start: ${JSON.stringify({ shownBeforeQuit, shownAfterStart })}`,
    );
    await again.quit();
  },
};
