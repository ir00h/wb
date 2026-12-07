import assert from "node:assert/strict";
import { join } from "node:path";
import {
  boxOf,
  centreOf,
  drag,
  emptySpot,
  fitAll,
  launchGarden,
  SHOWN_WAIT,
} from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";

async function selectedAre(
  app: RunningApp,
  wanted: readonly string[],
  after: string,
): Promise<void> {
  const sorted = [...wanted].sort();
  await app
    .waitFor(
      (ids) =>
        JSON.stringify(
          Array.from(document.querySelectorAll(".card.selected"), (card) =>
            card.getAttribute("data-card"),
          ).sort(),
        ) === JSON.stringify(ids),
      SHOWN_WAIT,
      sorted,
    )
    .catch(async (cause: unknown) => {
      const shown = await app.evaluate(() =>
        Array.from(document.querySelectorAll(".card.selected"), (card) =>
          card.getAttribute("data-card"),
        ),
      );
      throw new Error(
        `after ${after} the selected cards are ${JSON.stringify(shown)}, not ${JSON.stringify(sorted)}`,
        {
          cause,
        },
      );
    });
}

export const selection: Journey = {
  name: "a click selects a card, a shift-click adds one, and a shift-drag box selects what it covers",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const { tomato, plants, peas, swap } = garden.notes;
    await fitAll(app);

    await app.click(await centreOf(app, `[data-card="${plants}"] .card-title`));
    await selectedAre(app, [plants], "a click on the plant list");
    await app.waitFor(
      (id) => document.querySelector(`.panel [data-editor="${id}"]`) !== null,
      SHOWN_WAIT,
      plants,
    );
    await app.press("Escape");
    await app.waitFor(() => document.querySelector(".panel") === null, SHOWN_WAIT);

    const peasTitle = await centreOf(app, `[data-card="${peas}"] .card-title`);
    await app.pointer(peasTitle, "down", { modifiers: ["Shift"] });
    await app.pointer(peasTitle, "up", { modifiers: ["Shift"] });
    await selectedAre(app, [plants, peas], "a shift-click on pick peas");
    assert.equal(
      await app.evaluate(() => document.querySelector(".selection-count")?.textContent ?? null),
      "2 cards selected",
    );

    await app.click(await emptySpot(app));
    await selectedAre(app, [], "a click on empty canvas");

    const tomatoBox = await boxOf(app, `[data-card="${tomato}"]`);
    const plantsBox = await boxOf(app, `[data-card="${plants}"]`);
    const swapBox = await boxOf(app, `[data-card="${swap}"]`);
    const left = Math.min(tomatoBox.x, plantsBox.x) - 6;
    const top = Math.min(tomatoBox.y, plantsBox.y) - 6;
    const right = Math.max(tomatoBox.x + tomatoBox.width, plantsBox.x + plantsBox.width) + 6;
    const bottom = Math.max(tomatoBox.y + tomatoBox.height, plantsBox.y + plantsBox.height) + 6;
    assert.ok(swapBox.x > right, "the seed swap list lies inside the box to be drawn");
    await drag(app, { x: right, y: bottom }, { x: left, y: top }, ["Shift"]);
    await selectedAre(app, [tomato, plants], "a shift-drag box over two cards");
    await app.snapshot(join(artifacts, "selection.png"));

    await app.press("Escape");
    await selectedAre(app, [], "Escape");
    await app.quit();
  },
};
