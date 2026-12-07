import assert from "node:assert/strict";
import {
  allSaved,
  boardJson,
  boxOf,
  caretAtEndOfBody,
  centre,
  drag,
  emptySpot,
  fitAll,
  launchGarden,
  noteSays,
  openEditor,
  SHOWN_WAIT,
  waitUntil,
} from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";

const TYPED = " Water daily.";
const MOVED_BY = 160;

function cardBody(app: RunningApp, note: string): Promise<string | null> {
  return app.evaluate(
    (id) => document.querySelector(`[data-card="${id}"] .card-body`)?.textContent ?? null,
    note,
  );
}

async function bodyShown(app: RunningApp, note: string, body: string): Promise<void> {
  await app.waitFor(
    ([id, wanted]) =>
      document.querySelector(`[data-card="${id}"] .card-body`)?.textContent === wanted,
    SHOWN_WAIT,
    [note, body] as const,
  );
}

async function storedY(app: RunningApp, note: string): Promise<number> {
  const place = (await boardJson(app.workspace)).cards[note];
  if (place === undefined) {
    throw new Error(`board.json holds no place for the note ${note}`);
  }
  return place.y;
}

export const undoRedo: Journey = {
  name: "undo and redo take back and bring again an edit and a move, on disk too",
  async run(driver) {
    const { app, garden } = await launchGarden(driver);
    const note = garden.notes.plants;
    const swap = garden.notes.swap;
    await fitAll(app);
    await allSaved(app);
    const original = "Tomatoes, basil and beans.";

    await openEditor(app, note);
    await caretAtEndOfBody(app, `[data-editor="${note}"]`);
    await app.typeText(TYPED);
    await app.press("Escape");
    await noteSays(garden.workspace, note, /^Tomatoes, basil and beans\. Water daily\.$/m);
    await bodyShown(app, note, `${original}${TYPED}`);

    await app.click(await emptySpot(app));
    await app.press("KeyZ", { modifiers: ["Meta"] });
    await bodyShown(app, note, original);
    await noteSays(garden.workspace, note, /^Tomatoes, basil and beans\.\n?$/m);
    await app.press("KeyZ", { modifiers: ["Meta", "Shift"] });
    await bodyShown(app, note, `${original}${TYPED}`);
    await noteSays(garden.workspace, note, /^Tomatoes, basil and beans\. Water daily\.$/m);
    assert.equal(await cardBody(app, note), `${original}${TYPED}`);

    await allSaved(app);
    const before = await storedY(app, swap);
    const grab = centre(await boxOf(app, `[data-card="${swap}"] .card-title`));
    await drag(app, grab, { x: grab.x, y: grab.y + MOVED_BY });
    await waitUntil(
      "the moved card's place in board.json",
      async () => (await storedY(app, swap)) > before,
    );
    const moved = await storedY(app, swap);

    await app.click(await emptySpot(app));
    await app.press("KeyZ", { modifiers: ["Meta"] });
    await waitUntil(
      "the card's place back in board.json after undo",
      async () => (await storedY(app, swap)) === before,
    );
    await app.press("KeyZ", { modifiers: ["Meta", "Shift"] });
    await waitUntil(
      "the card's moved place in board.json after redo",
      async () => (await storedY(app, swap)) === moved,
    );
    await app.quit();
  },
};
