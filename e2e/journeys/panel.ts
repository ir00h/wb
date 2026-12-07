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

    await app.press("Escape");
    const remove = await centreOf(
      app,
      `${PANEL} .tag-remove[aria-label="Remove the tag vegetable"]`,
    );
    await app.click(remove);
    await noteSays(garden.workspace, note, /^tags: \[shade\]$/m).catch(async (cause: unknown) => {
      const seen = await app.evaluate(
        (x, y) => ({
          under: document.elementFromPoint(x, y)?.outerHTML.slice(0, 160) ?? null,
          focused: document.activeElement?.outerHTML.slice(0, 160) ?? null,
          size: [innerWidth, innerHeight],
        }),
        remove.x,
        remove.y,
      );
      throw new Error(
        `a click at ${JSON.stringify(remove)} on the remove button of the tag vegetable took no tag away; the page says ${JSON.stringify(seen)}`,
        { cause },
      );
    });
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
