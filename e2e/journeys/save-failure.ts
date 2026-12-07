import assert from "node:assert/strict";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  allSaved,
  caretAtEndOfBody,
  fitAll,
  launchGarden,
  layoutSettled,
  noteSays,
  openEditor,
  SHOWN_WAIT,
} from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";
import { plantGarden } from "../garden.ts";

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

type Failure = { readonly words: string; readonly tip: string };

async function failureShown(app: RunningApp): Promise<Failure> {
  const shown: Failure | null = await app.waitFor(() => {
    const dot = document.querySelector("[data-save]");
    return dot?.getAttribute("data-save") === "error"
      ? { words: dot.textContent ?? "", tip: dot.getAttribute("data-tip") ?? "" }
      : null;
  }, SHOWN_WAIT);
  if (shown === null) {
    throw new Error("the save dot never said that a save failed");
  }
  return shown;
}

export const saveFailure: Journey = {
  name: "a failed save says so and keeps the text, and a board whose config cannot be read is not opened",
  async run(driver) {
    const { app, garden } = await launchGarden(driver);
    const note = garden.notes.plants;
    const board = join(garden.workspace, "garden");
    await fitAll(app);
    await openEditor(app, note);
    await caretAtEndOfBody(app, `[data-editor="${note}"]`);
    await chmod(board, READ_ONLY);
    try {
      await app.typeText(" And chard.");
      const failed = await failureShown(app);
      assert.match(failed.words, /Not saved/, "the save dot does not say Not saved in words");
      assert.notEqual(failed.tip, "", "the save dot does not say why the save failed");
    } finally {
      await chmod(board, WRITABLE);
    }
    await watchSaveStates(app);
    await app.typeText(" More.");
    await app.waitFor(
      () => document.querySelector("[data-save]")?.getAttribute("data-save") === "saved",
      SHOWN_WAIT,
    );
    assert.deepEqual(
      await saveStates(app),
      ["error", "saving", "saved"],
      "the save state did not read saving while the second try was in flight",
    );
    await noteSays(garden.workspace, note, /^Tomatoes, basil and beans\. And chard\. More\.$/m);

    await app.press("Escape");
    await app.waitFor(() => document.querySelector("[data-editor]") === null, SHOWN_WAIT);
    await layoutSettled(app);
    await allSaved(app);
    const canvas = join(board, "board.json");
    const written = await readFile(canvas, "utf8");
    await writeFile(canvas, "{ not json");
    const unreadable = await failureShown(app).catch((cause: unknown) => {
      throw new Error("the window showed nothing when its open board became unreadable", {
        cause,
      });
    });
    assert.match(
      unreadable.tip,
      /^`garden\/board\.json` cannot be read as written/,
      "the window did not say that the open board cannot be read",
    );
    await writeFile(canvas, written);
    await app.waitFor(
      () => document.querySelector("[data-save]")?.getAttribute("data-save") === "saved",
      SHOWN_WAIT,
    );
    await app.quit();

    const unread = await driver.launch({
      prepare: async (workspace) => {
        await plantGarden(workspace);
        await writeFile(join(workspace, "garden", "board.config.json"), "{ not json");
      },
    });
    const said = await unread
      .waitFor(() => {
        const text = document.querySelector("main.notice")?.textContent ?? "";
        return text !== "" && text !== "Opening…" ? text : null;
      }, SHOWN_WAIT)
      .catch((cause: unknown) => {
        throw new Error("a board whose config cannot be read opened as if nothing were wrong", {
          cause,
        });
      });
    assert.match(
      said ?? "",
      /^The board could not be opened\. `garden\/board\.config\.json` cannot be read as written/,
    );
    assert.ok(
      !(said ?? "").includes(unread.workspace),
      `the sentence names the workspace's path on this machine: ${said}`,
    );
    await unread.quit();
  },
};
