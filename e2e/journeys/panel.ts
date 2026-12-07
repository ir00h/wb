import assert from "node:assert/strict";
import { join } from "node:path";
import {
  allSaved,
  caretAtEndOfBody,
  centreOf,
  fitAll,
  launchGarden,
  noteSays,
  SHOWN_WAIT,
} from "../board-page.ts";
import type { Journey } from "../driver.ts";

const PANEL = ".panel";

export const panel: Journey = {
  name: "a click opens the note in the panel, where title, text and tags are edited and saved",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const note = garden.notes.peas;
    await fitAll(app);

    await app.click(await centreOf(app, `[data-card="${note}"] .card-title`));
    await app
      .waitFor(
        (id) => document.querySelector(`.panel [data-editor="${id}"]`) !== null,
        SHOWN_WAIT,
        note,
      )
      .catch((cause: unknown) => {
        throw new Error("a click on a card did not open its note in the panel", { cause });
      });
    assert.deepEqual(
      await app.evaluate(() =>
        Array.from(document.querySelectorAll(".card.selected"), (card) =>
          card.getAttribute("data-card"),
        ),
      ),
      [note],
      "the clicked card is not the one selected",
    );

    await app.click(await centreOf(app, `${PANEL} [data-editor="${note}"] .note-title`));
    await app.press("ArrowRight", { modifiers: ["Meta"] });
    await app.typeText(" early");
    await noteSays(garden.workspace, note, /^# Pick peas early$/m);

    await caretAtEndOfBody(app, `${PANEL} [data-editor="${note}"]`);
    await app.typeText(" and a hat");
    await noteSays(garden.workspace, note, /^- \[ \] Gloves and a hat$/m);

    await app.click(await centreOf(app, `${PANEL} .tag-input input`));
    await app.typeText("shade");
    await app.press("Enter");
    await noteSays(garden.workspace, note, /^tags: \[vegetable, shade\]$/m);
    await app.waitFor(
      (id) =>
        Array.from(document.querySelectorAll(`[data-card="${id}"] .card-tags b`), (tag) =>
          tag.textContent?.trim(),
        ).join(",") === "vegetable,shade",
      SHOWN_WAIT,
      note,
    );

    const removeVegetable = `${PANEL} .tag-remove[aria-label="Remove the tag vegetable"]`;
    await app.evaluate((selector) => {
      document.querySelector(selector)?.scrollIntoView({ block: "center" });
      return null;
    }, removeVegetable);
    await app
      .waitFor(
        (selector) => {
          const button = document.querySelector(selector);
          if (button === null) return false;
          const box = button.getBoundingClientRect();
          return (
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === button
          );
        },
        SHOWN_WAIT,
        removeVegetable,
      )
      .catch((cause: unknown) => {
        throw new Error("the remove button of the tag vegetable is covered by something else", {
          cause,
        });
      });
    await app.click(await centreOf(app, removeVegetable));
    await noteSays(garden.workspace, note, /^tags: \[shade\]$/m);
    await allSaved(app);
    await noteSays(
      garden.workspace,
      note,
      /^# Pick peas early\n\nJune, in the morning\.\n\n- \[x\] Basket\n- \[ \] Gloves and a hat\n?$/m,
    );
    await app.snapshot(join(artifacts, "panel.png"));
    await app.quit();
  },
};
