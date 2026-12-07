import assert from "node:assert/strict";
import { mkdir, readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import {
  allSaved,
  cardShown,
  caretAtEndOfBody,
  editorText,
  fitAll,
  launchGarden,
  layoutSettled,
  noteSays,
  openEditor,
  SHOWN_WAIT,
} from "../board-page.ts";
import type { Journey } from "../driver.ts";
import { BOARD } from "../garden.ts";

const TYPED = " Kept after the file went.";

async function trash(board: string, note: string): Promise<string> {
  const name = (await readdir(board)).find((entry) => entry.endsWith(`-${note}.md`));
  if (name === undefined) {
    throw new Error(`no file holds the note ${note}`);
  }
  await mkdir(join(board, ".trash"), { recursive: true });
  await rename(join(board, name), join(board, ".trash", name));
  return name;
}

export const removedNote: Journey = {
  name: "a note removed outside while text is typed in it comes back with that text",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const board = join(garden.workspace, BOARD);
    const { plants, peas } = garden.notes;
    await fitAll(app);

    await openEditor(app, plants);
    await caretAtEndOfBody(app, `[data-editor="${plants}"]`);
    await app.typeText(TYPED);
    const name = await trash(board, plants);
    await noteSays(
      garden.workspace,
      plants,
      /^Tomatoes, basil and beans\. Kept after the file went\.$/m,
    );
    assert.ok(
      (await readdir(board)).includes(name),
      "the note did not come back under its own name",
    );
    assert.equal(
      (await editorText(app, plants))?.body,
      `Tomatoes, basil and beans.${TYPED}`,
      "the typed text left the editor when its note's file was removed",
    );
    await app.snapshot(join(artifacts, "removed-note.png"));
    await app.press("Escape");
    await app.waitFor(
      (id) => document.querySelector(`[data-editor="${id}"]`) === null,
      SHOWN_WAIT,
      plants,
    );
    await layoutSettled(app);
    await allSaved(app);

    const peasFile = await trash(board, peas);
    await cardShown(app, peas, false);
    await allSaved(app);
    assert.ok(
      (await readdir(join(board, ".trash"))).includes(peasFile),
      "the removed note left the trash",
    );
    assert.ok(
      !(await readdir(board)).includes(peasFile),
      "a note removed outside came back on its own",
    );
    await app.quit();
  },
};
