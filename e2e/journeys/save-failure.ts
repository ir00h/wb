import assert from "node:assert/strict";
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { launchGarden, openEditor } from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";
import { plantGarden } from "../garden.ts";

const WAIT = { timeout: 5_000 };
const READ_ONLY = 0o555;
const WRITABLE = 0o755;

async function watchSaveStates(app: RunningApp): Promise<void> {
  await app.evaluate(() => {
    const dot = document.querySelector("[data-save]");
    if (dot === null) {
      throw new Error("the page shows no save state");
    }
    const page = window as unknown as { saveStates: string[] };
    page.saveStates = [dot.getAttribute("data-save") ?? ""];
    new MutationObserver(() => {
      const now = dot.getAttribute("data-save") ?? "";
      if (page.saveStates[page.saveStates.length - 1] !== now) {
        page.saveStates.push(now);
      }
    }).observe(dot, { attributes: true, attributeFilter: ["data-save"] });
    return null;
  });
}

function saveStates(app: RunningApp): Promise<readonly string[]> {
  return app.evaluate(() => (window as unknown as { saveStates: string[] }).saveStates);
}

export const saveFailure: Journey = {
  name: "a failed save keeps the text, says what tries again, and a board unread at launch is named",
  async run(driver) {
    const { app, garden } = await launchGarden(driver);
    const board = join(garden.workspace, "garden");
    await openEditor(app, garden.notes.plants);
    await chmod(board, READ_ONLY);
    try {
      await app.typeText(" And chard.");
      const notice = await app.waitFor(
        () =>
          document.querySelector("[data-save]")?.getAttribute("data-save") === "failed" &&
          (document.querySelector('.toast[data-notice="notSaved"]')?.textContent ?? false),
        WAIT,
      );
      assert.match(
        String(notice),
        /^Your change was not saved\. [A-Z][^`/]*\. Your text is kept in the card: type on, or close the card, to try again\.$/,
      );
    } finally {
      await chmod(board, WRITABLE);
    }
    await watchSaveStates(app);
    await app.typeText(" More.");
    await app.waitFor(
      () => document.querySelector("[data-save]")?.getAttribute("data-save") === "saved",
      WAIT,
    );
    assert.deepEqual(
      await saveStates(app),
      ["failed", "saving", "saved"],
      "the save state did not read saving while the second try was in flight",
    );
    await app.quit();

    const unread = await driver.launch({
      prepare: async (workspace) => {
        await plantGarden(workspace);
        await writeFile(join(workspace, "garden", "board.config.json"), "{ not json");
      },
    });
    const page = await unread.waitFor(() => {
      const text = document.querySelector(".page .notice")?.textContent ?? "";
      return text !== "" && text !== "Opening…" ? text : false;
    }, WAIT);
    assert.equal(
      page,
      "This board cannot be read: board.config.json cannot be read as written. Repair it and open Whiteboard again.",
    );
    await unread.quit();
  },
};
