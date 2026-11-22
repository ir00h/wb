import assert from "node:assert/strict";
import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { centreOf, editorText, launchGarden, openEditor } from "../board-page.ts";
import type { Journey, RunningApp, WayOut } from "../driver.ts";
import { BOARD } from "../garden.ts";

const WAYS_OUT: readonly WayOut[] = ["quit", "close", "terminate"];
const DELAYS_MS: readonly number[] = [0, 300];
const EXIT_WAIT_MS = 5_000;
const STAYS_OPEN_MS = 1_500;
const THEIRS = "Only potatoes this year.";
const CONFLICT_TRIES = 5;
const OUTSIDE_EDIT_SHOWN_MS = 10_000;
const CONFLICT_SETTLED_MS = 5_000;
const HOMELESS = " Typed while the board was gone.";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function notePath(workspace: string, note: string): Promise<string> {
  const board = join(workspace, BOARD);
  const name = (await readdir(board)).find((entry) => entry.endsWith(`-${note}.md`));
  if (name === undefined) {
    throw new Error(`no file holds the note ${note}`);
  }
  return join(board, name);
}

async function noteText(workspace: string, note: string): Promise<string> {
  return readFile(await notePath(workspace, note), "utf8");
}

async function writeBodyAsAnotherProgram(
  workspace: string,
  note: string,
  body: string,
): Promise<void> {
  const path = await notePath(workspace, note);
  const text = await readFile(path, "utf8");
  const bodyStart = text.indexOf("\n\n", text.indexOf("# ")) + 2;
  const written = join(workspace, `${note}.outside`);
  await writeFile(written, `${text.slice(0, bodyStart)}${body}\n`);
  await rename(written, path);
}

type AfterOutsideEdit = "conflict" | "followed";

function shownAfterOutsideEdit(
  app: RunningApp,
  note: string,
  theirs: string,
): Promise<AfterOutsideEdit | null> {
  return app
    .waitFor(
      ([id, outside]): AfterOutsideEdit | null => {
        if (document.querySelector(`[data-conflict="${id}"]`) !== null) {
          return "conflict";
        }
        const editor = document.querySelector(`[data-editor="${id}"]`);
        return editor instanceof HTMLTextAreaElement && editor.value === outside
          ? "followed"
          : null;
      },
      { timeout: OUTSIDE_EDIT_SHOWN_MS },
      [note, theirs] as const,
    )
    .catch((cause: unknown) => {
      throw new Error(
        `the page showed neither a conflict nor the outside text within ${OUTSIDE_EDIT_SHOWN_MS} ms of the write to the note's file`,
        { cause },
      );
    });
}

async function holdTypedTextInAConflict(
  app: RunningApp,
  workspace: string,
  note: string,
): Promise<string> {
  for (let attempt = 1; attempt <= CONFLICT_TRIES; attempt += 1) {
    await app.typeText(" Kept through a conflict.");
    const mine = await editorText(app, note);
    if (mine === null) {
      throw new Error("the editor closed while text was typed into it");
    }
    const theirs = `${THEIRS} Try ${attempt}.`;
    await writeBodyAsAnotherProgram(workspace, note, theirs);
    if ((await shownAfterOutsideEdit(app, note, theirs)) === "conflict") {
      return mine;
    }
  }
  throw new Error(
    `no conflict appeared in ${CONFLICT_TRIES} tries: each time the typed text was saved before the note's file was written`,
  );
}

export const quitKeepsTypedText: Journey = {
  name: "typed text survives every way out",
  async run(driver) {
    for (const way of WAYS_OUT) {
      for (const delay of DELAYS_MS) {
        const { app, garden } = await launchGarden(driver);
        const note = garden.notes.plants;
        const typed = ` Typed before ${way} after ${delay} ms.`;
        await openEditor(app, note);
        await app.typeText(typed);
        await sleep(delay);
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

    const gone = await launchGarden(driver);
    const homeless = gone.garden.notes.plants;
    await openEditor(gone.app, homeless);
    await gone.app.typeText(HOMELESS);
    const board = join(gone.garden.workspace, BOARD);
    const away = join(gone.garden.workspace, "garden-away");
    await rename(board, away);
    await gone.app.askToQuit("terminate");
    assert.equal(
      await gone.app.exited(STAYS_OPEN_MS),
      false,
      "the app quit while typed text could not be saved",
    );
    await gone.app.waitFor(
      () => document.querySelector(".toast [data-quit-without-saving]") !== null,
      { timeout: 6_000 },
    );
    assert.equal(
      await editorText(gone.app, homeless),
      `Tomatoes, basil and beans.${HOMELESS}`,
      "the typed text left the editor while the board was gone",
    );
    await gone.app.click(await centreOf(gone.app, "[data-quit-without-saving]"));
    assert.ok(
      await gone.app.exited(EXIT_WAIT_MS),
      "the app did not exit after Quit without saving",
    );
    await rename(away, board);
    assert.ok(
      !(await noteText(gone.garden.workspace, homeless)).includes(HOMELESS),
      "Quit without saving wrote the typed text",
    );
  },
};

export const quitDuringAConflict: Journey = {
  name: "a quit during a conflict keeps the typed text",
  async run(driver) {
    const { app, garden } = await launchGarden(driver);
    const note = garden.notes.plants;
    await openEditor(app, note);
    const mine = await holdTypedTextInAConflict(app, garden.workspace, note);
    await app.askToQuit("terminate");
    assert.equal(
      await app.exited(STAYS_OPEN_MS),
      false,
      "the app quit while a conflict held typed text",
    );
    await app.waitFor(
      (id) =>
        document.querySelector(`[data-conflict="${id}"]`) !== null &&
        (document.querySelector(".toast")?.textContent?.includes("did not quit") ?? false),
      { timeout: 3_000 },
      note,
    );
    assert.equal(await editorText(app, note), mine, "the typed text left the editor");
    await app.click(await centreOf(app, "[data-keep-mine]"));
    await app.waitFor(
      (id) => document.querySelector(`[data-conflict="${id}"]`) === null,
      { timeout: CONFLICT_SETTLED_MS },
      note,
    );
    await app.askToQuit("close");
    assert.ok(await app.exited(EXIT_WAIT_MS), "the app did not exit once the conflict was settled");
    assert.ok(
      (await noteText(garden.workspace, note)).includes(mine),
      "keep mine before quitting did not write the typed text",
    );
  },
};
