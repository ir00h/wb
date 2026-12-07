import assert from "node:assert/strict";
import { join } from "node:path";
import {
  allSaved,
  type Box,
  boardJson,
  fitAll,
  inside,
  launchGarden,
  type PageBoard,
  readBoard,
} from "../board-page.ts";
import type { Journey } from "../driver.ts";

const PLACE_TOLERANCE = 1;

function frameOf(shown: PageBoard, id: string): Box {
  const frame = shown.frames.find((entry) => entry.id === id);
  if (frame === undefined) {
    throw new Error(`the section ${id} has no frame on the canvas`);
  }
  return frame.box;
}

function cardOf(shown: PageBoard, id: string): PageBoard["cards"][number] {
  const card = shown.cards.find((entry) => entry.id === id);
  if (card === undefined) {
    throw new Error(`the note ${id} has no card on the canvas`);
  }
  return card;
}

export const cardsInSections: Journey = {
  name: "a board opens with its sections and cards where the board says",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const { notes, sections } = garden;
    await fitAll(app);
    const shown = await readBoard(app);

    assert.deepEqual(shown.frames.map((frame) => frame.title).sort(), [
      "Beds",
      "Harvest",
      "Raised beds",
    ]);
    const beds = frameOf(shown, sections.beds);
    const raised = frameOf(shown, sections.raised);
    const harvest = frameOf(shown, sections.harvest);
    assert.ok(inside(beds, raised), "Raised beds is not drawn inside Beds");

    const tomato = cardOf(shown, notes.tomato);
    const plants = cardOf(shown, notes.plants);
    const peas = cardOf(shown, notes.peas);
    const swap = cardOf(shown, notes.swap);
    assert.ok(inside(raised, tomato.box), "the tomato plan is not in Raised beds");
    assert.ok(
      inside(beds, plants.box) && !inside(raised, plants.box),
      "the plant list is not in Beds alone",
    );
    assert.ok(inside(harvest, peas.box), "pick peas is not in Harvest");
    assert.ok(
      [beds, harvest].every((frame) => !inside(frame, swap.box)),
      "the seed swap list, in no section, is drawn in a section",
    );

    assert.equal(tomato.title, "Tomato plan for the south fence");
    assert.deepEqual(tomato.tags, ["vegetable", "chore"]);
    assert.match(tomato.body, /Six plants along the south fence\./);
    assert.match(peas.html, /type="checkbox"/, "the task list is not drawn as boxes to tick");
    assert.match(swap.html, /<strong>beans<\/strong>/, "bold text is not drawn bold");
    assert.equal(
      await app.evaluate(() => (window as unknown as { __ran?: boolean }).__ran ?? false),
      false,
      "markup in a note ran a script",
    );

    await allSaved(app);
    const file = await boardJson(app.workspace);
    const stored = (id: string) => {
      const place = file.cards[id];
      if (place === undefined) {
        throw new Error(`board.json holds no place for the note ${id}`);
      }
      return place;
    };
    const bedsWidth = file.sections[sections.beds]?.w;
    assert.ok(bedsWidth !== undefined, "board.json holds no width for Beds");
    const pixels = beds.width / bedsWidth;
    const origin = stored(notes.plants);
    for (const card of [tomato, peas, swap]) {
      const place = stored(card.id);
      assert.ok(
        Math.abs((card.box.x - plants.box.x) / pixels - (place.x - origin.x)) <= PLACE_TOLERANCE &&
          Math.abs((card.box.y - plants.box.y) / pixels - (place.y - origin.y)) <= PLACE_TOLERANCE,
        `the card ${card.title} is not drawn where board.json places it`,
      );
    }

    await app.snapshot(join(artifacts, "cards-in-sections.png"));
    await app.quit();
  },
};
