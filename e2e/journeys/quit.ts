import assert from "node:assert/strict";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import {
  caretAtEndOfBody,
  editorText,
  fitAll,
  launchGarden,
  noteText,
  openEditor,
  SHOWN_WAIT,
} from "../board-page.ts";
import type { Journey, WayOut } from "../driver.ts";
import { BOARD } from "../garden.ts";

const WAYS_OUT: readonly WayOut[] = ["quit", "close", "terminate"];
const DELAYS_MS: readonly number[] = [0, 300];
const EXIT_WAIT_MS = 20_000;
const STAYS_OPEN_MS = 3_000;
const HOMELESS = " Typed while the board was gone.";
const AFTER = " And after it came back.";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const quitKeepsTypedText: Journey = {
  name: "typed text survives every way out, and a quit that cannot save says so and stays",
  async run(driver) {
    for (const way of WAYS_OUT) {
      for (const delay of DELAYS_MS) {
        const { app, garden } = await launchGarden(driver);
        const note = garden.notes.plants;
        const typed = ` Typed before ${way} after ${delay} ms.`;
        await fitAll(app);
        await openEditor(app, note);
        await caretAtEndOfBody(app, `[data-editor="${note}"]`);
        await app.typeText(typed);
        await pause(delay);
        await app.askToQuit(way);
        assert.ok(
          await app.exited(EXIT_WAIT_MS),
          `the app did not exit within ${EXIT_WAIT_MS} ms of ${way}`,
        );
        const text = await noteText(garden.workspace, note);
        assert.ok(
          text.includes(typed),
          `the text typed ${delay} ms before ${way} is not in the note's file:\n${text}`,
        );
      }
    }

    const { app, garden } = await launchGarden(driver);
    const note = garden.notes.plants;
    await fitAll(app);
    await openEditor(app, note);
    await caretAtEndOfBody(app, `[data-editor="${note}"]`);
    await app.typeText(HOMELESS);
    const board = join(garden.workspace, BOARD);
    const away = join(garden.workspace, "garden-away");
    await rename(board, away);
    await app.askToQuit("terminate");
    assert.equal(
      await app.exited(STAYS_OPEN_MS),
      false,
      "the app quit while typed text could not be saved",
    );
    const said = await app
      .waitFor(() => {
        const dot = document.querySelector("[data-save]");
        return dot?.getAttribute("data-save") === "error" ? (dot.textContent ?? "") : "";
      }, SHOWN_WAIT)
      .catch((cause: unknown) => {
        throw new Error("the window did not say that the typed text was not saved", { cause });
      });
    assert.match(said, /Not saved/);
    assert.equal(
      (await editorText(app, note))?.body,
      `Tomatoes, basil and beans.${HOMELESS}`,
      "the typed text left the editor while the board was gone",
    );

    await rename(away, board);
    await app.typeText(AFTER);
    await app.waitFor(
      () => document.querySelector("[data-save]")?.getAttribute("data-save") === "saved",
      SHOWN_WAIT,
    );
    await app.askToQuit("close");
    assert.ok(await app.exited(EXIT_WAIT_MS), "the app did not exit once the text was saved");
    const text = await noteText(garden.workspace, note);
    assert.ok(
      text.includes(`${HOMELESS}${AFTER}`),
      `the text typed while the board was gone is not in the note's file:\n${text}`,
    );
  },
};
