import assert from "node:assert/strict";
import { join } from "node:path";
import {
  allSaved,
  boardJson,
  boxOf,
  centre,
  drag,
  eventually,
  fitAll,
  inside,
  launchGarden,
  noteSays,
  readBoard,
  relaunched,
} from "../board-page.ts";
import type { Journey } from "../driver.ts";

const MOVED_BY = { x: 0, y: 140 };
const PLACE_TOLERANCE = 1;
const ON_DISK_MS = 20_000;

export const dragCards: Journey = {
  name: "a dragged card stays where it was put after a restart, and joins the section it is dropped in",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const { notes, sections } = garden;
    await fitAll(app);
    await allSaved(app);

    const placed = (await boardJson(app.workspace)).cards[notes.swap];
    assert.ok(placed !== undefined, "board.json holds no place for the seed swap list");
    const title = await boxOf(app, `[data-card="${notes.swap}"] .card-title`);
    const grab = centre(title);
    await drag(app, grab, { x: grab.x + MOVED_BY.x, y: grab.y + MOVED_BY.y });
    const movedOnDisk = await eventually(async () => {
      const now = (await boardJson(app.workspace)).cards[notes.swap];
      return now !== undefined && now.y > placed.y;
    }, ON_DISK_MS);
    assert.ok(movedOnDisk, "the card's new place was not written to board.json");
    await allSaved(app);
    const stored = (await boardJson(app.workspace)).cards[notes.swap];
    assert.ok(stored !== undefined);
    assert.equal(stored.section, undefined, "a card dropped on empty canvas joined a section");
    const beforeQuit = await readBoard(app);
    await app.quit();

    const again = await relaunched(driver, app, 4);
    const afterStart = await readBoard(again);
    const relative = (shown: typeof beforeQuit) => {
      const swap = shown.cards.find((card) => card.id === notes.swap);
      const plants = shown.cards.find((card) => card.id === notes.plants);
      if (swap === undefined || plants === undefined) {
        throw new Error("a card is missing from the canvas");
      }
      return { x: swap.box.x - plants.box.x, y: swap.box.y - plants.box.y };
    };
    const was = relative(beforeQuit);
    const is = relative(afterStart);
    assert.ok(
      Math.abs(was.x - is.x) <= PLACE_TOLERANCE && Math.abs(was.y - is.y) <= PLACE_TOLERANCE,
      `the dragged card is not where it was put after a restart: ${JSON.stringify({ was, is })}`,
    );

    await fitAll(again);
    const harvest = await boxOf(again, `[data-section-body="${sections.harvest}"]`);
    const plantsTitle = await boxOf(again, `[data-card="${notes.plants}"] .card-title`);
    await drag(again, centre(plantsTitle), {
      x: harvest.x + harvest.width / 2,
      y: harvest.y + harvest.height - 60,
    });
    await noteSays(again.workspace, notes.plants, /^section: Harvest$/m);
    await allSaved(again);
    assert.equal(
      (await boardJson(again.workspace)).cards[notes.plants]?.section,
      sections.harvest,
      "board.json does not place the dropped card in Harvest",
    );
    const shown = await readBoard(again);
    const frame = shown.frames.find((entry) => entry.id === sections.harvest);
    const card = shown.cards.find((entry) => entry.id === notes.plants);
    assert.ok(
      frame !== undefined && card !== undefined && inside(frame.box, card.box),
      "the dropped card is not drawn inside Harvest",
    );
    await again.snapshot(join(artifacts, "drag.png"));
    await again.quit();
  },
};
