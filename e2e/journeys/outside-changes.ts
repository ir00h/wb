import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  allSaved,
  cardShown,
  caretAtEndOfBody,
  editorText,
  eventually,
  fitAll,
  inside,
  launchGarden,
  noteFile,
  noteSays,
  noteText,
  openEditor,
  readBoard,
  SHOWN_WAIT,
} from "../board-page.ts";
import type { Journey } from "../driver.ts";
import { addNote, BOARD, wb } from "../garden.ts";

const SHOWN_WITHIN_MS = 20_000;
const MINE = " Typed in the window.";
const THEIRS = "Written by another program.";
const UNTOUCHED = "Written by another program while the window typed elsewhere.";

type History = { readonly versions: readonly { readonly v: string }[] };

async function versionBodies(workspace: string, note: string): Promise<readonly string[]> {
  const history = JSON.parse(await wb(workspace, "note", "history", note, "--json")) as History;
  const bodies: string[] = [];
  for (const { v } of history.versions) {
    const shown = JSON.parse(
      await wb(workspace, "note", "show", note, "--version", v, "--json"),
    ) as { body: string };
    bodies.push(shown.body.trim());
  }
  return bodies;
}

async function writeBodyAsAnotherProgram(
  workspace: string,
  note: string,
  body: string,
): Promise<void> {
  const path = await noteFile(workspace, note);
  const text = await readFile(path, "utf8");
  const bodyStart = text.indexOf("\n\n", text.indexOf("# ")) + 2;
  const written = join(workspace, `${note}.outside`);
  await writeFile(written, `${text.slice(0, bodyStart)}${body}\n`);
  await rename(written, path);
}

export const outsideChanges: Journey = {
  name: "a change from outside appears, and text typed meanwhile stays in the note's versions",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const { workspace, notes, sections } = garden;
    await fitAll(app);
    await allSaved(app);

    await wb(workspace, "note", "edit", notes.plants, "--body", "Beans only, this year.");
    await app.waitFor(
      (id) =>
        document.querySelector(`[data-card="${id}"] .card-body`)?.textContent ===
        "Beans only, this year.",
      SHOWN_WAIT,
      notes.plants,
    );

    const water = await addNote(workspace, "Water the beds", "Harvest", [], "At dawn.");
    await cardShown(app, water);
    const drawnInHarvest = await eventually(async () => {
      const shown = await readBoard(app);
      const harvest = shown.frames.find((frame) => frame.id === sections.harvest);
      const card = shown.cards.find((entry) => entry.id === water);
      return harvest !== undefined && card !== undefined && inside(harvest.box, card.box);
    }, SHOWN_WITHIN_MS);
    assert.ok(drawnInHarvest, "the new note is not drawn in its section's frame");

    const board = join(workspace, BOARD);
    const swapFile = (await readdir(board)).find((name) => name.endsWith(`-${notes.swap}.md`));
    assert.ok(swapFile !== undefined);
    await mkdir(join(board, ".trash"), { recursive: true });
    await rename(join(board, swapFile), join(board, ".trash", swapFile));
    await cardShown(app, notes.swap, false);

    await wb(workspace, "section", "add", "Compost", "--hue", "30");
    await app.waitFor(
      () =>
        Array.from(
          document.querySelectorAll(".section-title"),
          (title) => title.textContent,
        ).includes("Compost"),
      SHOWN_WAIT,
    );
    await app.snapshot(join(artifacts, "outside-changes.png"));

    const typedIn = notes.peas;
    await fitAll(app);
    await openEditor(app, typedIn);
    await caretAtEndOfBody(app, `[data-editor="${typedIn}"]`);
    await app.typeText(MINE);
    await writeBodyAsAnotherProgram(workspace, notes.tomato, UNTOUCHED);
    await writeBodyAsAnotherProgram(workspace, typedIn, THEIRS);
    await noteSays(workspace, typedIn, /Typed in the window\./);
    const shown = await editorText(app, typedIn);
    assert.ok(
      shown?.body.endsWith(`Gloves${MINE}`),
      `the editor lost the typed text when the note changed outside: ${JSON.stringify(shown)}`,
    );
    await app.press("Escape");
    await allSaved(app);
    assert.equal(
      (await noteText(workspace, notes.tomato)).trim().split("\n").at(-1),
      UNTOUCHED,
      "the window's save undid another program's edit of a note the window did not touch",
    );
    const bodies = await versionBodies(workspace, typedIn);
    assert.ok(
      bodies.includes(THEIRS),
      `the other program's text is in none of the note's versions: ${JSON.stringify(bodies)}`,
    );
    assert.ok(
      bodies.some((body) => body.endsWith(`Gloves${MINE}`)),
      `the typed text is in none of the note's versions: ${JSON.stringify(bodies)}`,
    );
    await app.quit();
  },
};
