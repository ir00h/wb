import assert from "node:assert/strict";
import { join } from "node:path";
import {
  allSaved,
  caretAtEndOfBody,
  editorText,
  fitAll,
  launchGarden,
  noteSays,
  openEditor,
  SHOWN_WAIT,
} from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";
import { BOARD, changedFiles, treeHashes } from "../garden.ts";

const TYPED = " And chard.";
const NEW_TITLE = "Plants for May";

function onlyThisNote(changed: readonly string[], note: string): readonly string[] {
  return changed.filter(
    (name) => !name.endsWith(`-${note}.md`) && !name.startsWith(`.history/${note}/`),
  );
}

async function saves(app: RunningApp): Promise<number> {
  return (await app.operations())
    .filter((counted) => counted.kind === "saveBoard" && counted.outcome === "applied")
    .reduce((sum, counted) => sum + counted.count, 0);
}

async function editorClosed(app: RunningApp, note: string): Promise<void> {
  await app.waitFor(
    (id) => document.querySelector(`[data-editor="${id}"]`) === null,
    SHOWN_WAIT,
    note,
  );
}

export const editInPlace: Journey = {
  name: "a double click edits a card in place and typing saves only that note",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const note = garden.notes.plants;
    const board = join(garden.workspace, BOARD);
    await fitAll(app);
    await allSaved(app);
    const before = await treeHashes(board);
    const savedBefore = await saves(app);

    await openEditor(app, note);
    await caretAtEndOfBody(app, `[data-editor="${note}"]`);
    await app.typeText(TYPED);
    await noteSays(garden.workspace, note, /^Tomatoes, basil and beans\. And chard\.$/m);
    assert.deepEqual(await editorText(app, note), {
      title: "Plant list",
      body: `Tomatoes, basil and beans.${TYPED}`,
    });
    await app.snapshot(join(artifacts, "edit-in-place.png"));
    await app.press("Escape");
    await editorClosed(app, note);
    await app.waitFor(
      (id) =>
        document.querySelector(`[data-card="${id}"] .card-body`)?.textContent ===
        "Tomatoes, basil and beans. And chard.",
      SHOWN_WAIT,
      note,
    );
    await allSaved(app);
    assert.equal(
      (await saves(app)) - savedBefore,
      1,
      "one typed edit and the close of its editor did not make exactly one save",
    );
    const others = onlyThisNote(changedFiles(before, await treeHashes(board)), note);
    assert.deepEqual(others, [], "typing in one card changed other files of the board");

    const typedTitle = await treeHashes(board);
    await openEditor(app, note);
    assert.equal(
      await app.evaluate(() => {
        const field = document.activeElement;
        return field instanceof HTMLTextAreaElement
          ? field.value.slice(field.selectionStart, field.selectionEnd)
          : null;
      }),
      "Plant list",
      "a double click did not open the card with its title selected",
    );
    await app.typeText(NEW_TITLE);
    await noteSays(garden.workspace, note, /^# Plants for May$/m);
    await app.press("Escape");
    await editorClosed(app, note);
    await allSaved(app);
    assert.deepEqual(
      onlyThisNote(changedFiles(typedTitle, await treeHashes(board)), note),
      [],
      "a new title changed other files of the board",
    );
    await app.quit();
  },
};
