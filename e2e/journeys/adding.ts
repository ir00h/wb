import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  allSaved,
  cardShown,
  centreOf,
  emptySpot,
  fitAll,
  launchGarden,
  SHOWN_WAIT,
  waitUntil,
} from "../board-page.ts";
import type { Journey } from "../driver.ts";
import { BOARD } from "../garden.ts";

const NEW_CARD = "Turn the compost";
const NEW_SECTION = "Compost";

async function filesIn(folder: string): Promise<readonly string[]> {
  return (await readdir(folder).catch(() => [])).filter((name) => name.endsWith(".md")).sort();
}

export const adding: Journey = {
  name: "a double click on the canvas adds a card, G adds a section, and a removed card comes back with undo",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const board = join(garden.workspace, BOARD);
    await fitAll(app);
    await allSaved(app);
    const notesBefore = await filesIn(board);

    await app.click(await emptySpot(app), 2);
    const added = await app
      .waitFor(() => {
        const card = document.querySelector(".card.editing");
        return card?.querySelector(".ProseMirror")?.contains(document.activeElement)
          ? card.getAttribute("data-card")
          : null;
      }, SHOWN_WAIT)
      .catch((cause: unknown) => {
        throw new Error("a double click on empty canvas did not open a new card to write in", {
          cause,
        });
      });
    await app.typeText(NEW_CARD);
    await app.press("Escape");
    await waitUntil(`a note file of "${NEW_CARD}"`, async () =>
      (await filesIn(board)).includes(`turn-the-compost-${added}.md`),
    );
    const written = await readFile(join(board, `turn-the-compost-${added}.md`), "utf8");
    assert.match(
      written,
      /Turn the compost/,
      `the new note's file does not hold what was typed:\n${written}`,
    );
    assert.deepEqual(
      (await filesIn(board)).filter((name) => !notesBefore.includes(name)),
      [`turn-the-compost-${added}.md`],
    );

    await app.click(await emptySpot(app));
    await app.press("KeyG");
    const sectionName = await app
      .waitFor(() => {
        const field = document.querySelector(".panel .setting-name");
        return field instanceof HTMLTextAreaElement ? field.value : null;
      }, SHOWN_WAIT)
      .catch((cause: unknown) => {
        throw new Error("G did not open a new section's settings", { cause });
      });
    assert.equal(sectionName, "New section");
    await app.click(await centreOf(app, ".panel .setting-name"), 3);
    await app.waitFor(() => {
      const field = document.activeElement;
      return (
        field instanceof HTMLTextAreaElement &&
        field.classList.contains("setting-name") &&
        field.value.slice(field.selectionStart, field.selectionEnd).trim() === field.value.trim()
      );
    }, SHOWN_WAIT);
    await app.typeText(NEW_SECTION);
    await app.press("Escape");
    await waitUntil(`a section named ${NEW_SECTION} in board.config.json`, async () => {
      const config = JSON.parse(await readFile(join(board, "board.config.json"), "utf8")) as {
        sections: readonly { name: string }[];
      };
      return config.sections.some((section) => section.name.trim() === NEW_SECTION);
    });
    await app.waitFor(
      (name) =>
        Array.from(
          document.querySelectorAll(".section-title"),
          (title) => title.textContent,
        ).includes(name),
      SHOWN_WAIT,
      NEW_SECTION,
    );

    const swap = garden.notes.swap;
    const swapFile = (await filesIn(board)).find((name) => name.endsWith(`-${swap}.md`));
    assert.ok(swapFile !== undefined);
    await app.click(await emptySpot(app));
    await app.waitFor(() => document.querySelector(".panel") === null, SHOWN_WAIT);
    await fitAll(app);
    await app.click(await centreOf(app, `[data-card="${swap}"] .card-title`));
    await app.waitFor(
      (id) => document.querySelector(`[data-card="${id}"].selected`) !== null,
      SHOWN_WAIT,
      swap,
    );
    await app.click(await centreOf(app, `[data-card="${swap}"] .card-delete`));
    await cardShown(app, swap, false);
    await waitUntil("the removed card's file in the board's .trash", async () =>
      (await filesIn(join(board, ".trash"))).includes(swapFile),
    );
    assert.ok(
      !(await filesIn(board)).includes(swapFile),
      "the removed card's file stayed on the board",
    );

    await app.click(await emptySpot(app));
    await app.press("KeyZ", { modifiers: ["Meta"] });
    await cardShown(app, swap, true);
    await waitUntil("the removed card's file back on the board after undo", async () =>
      (await filesIn(board)).includes(swapFile),
    );
    assert.ok(
      !(await filesIn(join(board, ".trash"))).includes(swapFile),
      "undo left a copy in the trash",
    );
    await app.snapshot(join(artifacts, "adding.png"));
    await app.quit();
  },
};
