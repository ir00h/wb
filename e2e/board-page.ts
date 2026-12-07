import { cp, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Driver, Modifier, Point, RunningApp } from "./driver.ts";
import { BOARD, type Garden, plantGarden } from "./garden.ts";

export const SHOWN_WAIT = { timeout: 20_000 };
const SETTLED_WAIT_MS = 20_000;
const ON_DISK_WAIT_MS = 20_000;
const POLL_MS = 100;
const DRAG_STEPS = 12;

export type Box = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type PageCard = {
  readonly id: string;
  readonly title: string;
  readonly tags: readonly string[];
  readonly body: string;
  readonly html: string;
  readonly box: Box;
};

export type PageFrame = {
  readonly id: string;
  readonly title: string;
  readonly box: Box;
};

export type PageBoard = {
  readonly frames: readonly PageFrame[];
  readonly cards: readonly PageCard[];
};

export async function eventually(check: () => Promise<boolean>, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return check();
}

export async function waitUntil(
  what: string,
  check: () => Promise<boolean>,
  timeout = ON_DISK_WAIT_MS,
): Promise<void> {
  if (!(await eventually(check, timeout))) {
    throw new Error(`waited ${timeout} ms for ${what}, and it did not happen`);
  }
}

export async function layoutSettled(app: RunningApp): Promise<void> {
  await app
    .waitFor(
      () =>
        document.querySelector(".world")?.getAttribute("data-layout") === "settled" &&
        document.querySelector(".canvas.gliding") === null,
      { timeout: SETTLED_WAIT_MS },
    )
    .catch((cause: unknown) => {
      throw new Error(
        `the canvas did not say within ${SETTLED_WAIT_MS} ms that every card sits at its measured height and the view has stopped gliding`,
        { cause },
      );
    });
}

export async function readBoard(app: RunningApp): Promise<PageBoard> {
  await layoutSettled(app);
  return app.evaluate(() => {
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const frames = Array.from(document.querySelectorAll("[data-section-body]"), (element) => ({
      id: element.getAttribute("data-section-body") ?? "",
      title: element.querySelector(".section-title")?.textContent ?? "",
      box: box(element),
    }));
    const cards = Array.from(document.querySelectorAll("[data-card]"), (element) => ({
      id: element.getAttribute("data-card") ?? "",
      title: element.querySelector(".card-title")?.textContent ?? "",
      tags: Array.from(element.querySelectorAll(".card-tags b"), (tag) => tag.textContent ?? ""),
      body: element.querySelector(".card-body")?.textContent ?? "",
      html: element.querySelector(".card-body")?.innerHTML ?? "",
      box: box(element),
    }));
    return { frames, cards };
  });
}

export function inside(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

export async function boxOf(app: RunningApp, selector: string): Promise<Box> {
  await layoutSettled(app);
  const box = await app.evaluate((wanted) => {
    const element = document.querySelector(wanted);
    if (element === null) {
      return null;
    }
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }, selector);
  if (box === null) {
    throw new Error(`nothing on the page matches ${selector}`);
  }
  return box;
}

export async function emptySpot(app: RunningApp): Promise<Point> {
  const canvas = await boxOf(app, ".canvas");
  const spot = await app.evaluate((area) => {
    for (let y = area.y + area.height - 120; y > area.y + 80; y -= 40) {
      for (let x = area.x + 120; x < area.x + area.width - 120; x += 40) {
        if (document.elementFromPoint(x, y)?.matches(".canvas, .dots, .world, .world-scale")) {
          return { x, y };
        }
      }
    }
    return null;
  }, canvas);
  if (spot === null) {
    throw new Error("the canvas has no empty spot to double-click on");
  }
  return spot;
}

export function centre(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export async function centreOf(app: RunningApp, selector: string): Promise<Point> {
  return centre(await boxOf(app, selector));
}

export function cardsShown(app: RunningApp, count: number): Promise<boolean> {
  return app.waitFor(
    (wanted) => document.querySelectorAll("[data-card]").length === wanted,
    SHOWN_WAIT,
    count,
  );
}

export function cardShown(app: RunningApp, note: string, shown = true): Promise<boolean> {
  return app.waitFor(
    ([id, wanted]) => (document.querySelector(`[data-card="${id}"]`) !== null) === wanted,
    SHOWN_WAIT,
    [note, shown] as const,
  );
}

export async function fitAll(app: RunningApp): Promise<void> {
  await app.press("Digit1", { modifiers: ["Shift"] });
  await layoutSettled(app);
}

export async function drag(
  app: RunningApp,
  from: Point,
  to: Point,
  modifiers: readonly Modifier[] = [],
): Promise<void> {
  const at = (step: number) => ({
    x: from.x + ((to.x - from.x) * step) / DRAG_STEPS,
    y: from.y + ((to.y - from.y) * step) / DRAG_STEPS,
  });
  await app.pointer(at(0), "down", { modifiers });
  for (let step = 1; step <= DRAG_STEPS; step += 1) {
    await app.pointer(at(step), "drag", { modifiers });
  }
  await app.pointer(at(DRAG_STEPS), "up", { modifiers });
}

export async function openEditor(app: RunningApp, note: string): Promise<void> {
  await app.click(await centreOf(app, `[data-card="${note}"] .card-title`), 2);
  await app
    .waitFor(
      (id) => {
        const editor = document.querySelector(`[data-card="${id}"] [data-editor="${id}"]`);
        return (
          editor?.contains(document.activeElement) === true &&
          editor.querySelector(".ProseMirror") !== null
        );
      },
      SHOWN_WAIT,
      note,
    )
    .catch((cause: unknown) => {
      throw new Error(`a double click on the card ${note} did not open its editor on the card`, {
        cause,
      });
    });
}

export async function caretAtEndOfBody(app: RunningApp, scope: string): Promise<void> {
  const end = await app.evaluate((within) => {
    const editor = document.querySelector(`${within} .ProseMirror`);
    if (editor === null) {
      return null;
    }
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let last: Node | null = null;
    while (walker.nextNode()) {
      last = walker.currentNode;
    }
    if (last === null) {
      return null;
    }
    const range = document.createRange();
    range.setStart(last, last.textContent?.length ?? 0);
    const rect = range.getBoundingClientRect();
    return { x: rect.right + 1, y: rect.top + rect.height / 2 };
  }, scope);
  if (end === null) {
    throw new Error(`${scope} holds no written body to click into`);
  }
  await app.click(end);
  await app
    .waitFor(
      (within) =>
        document.querySelector(`${within} .ProseMirror`)?.contains(document.activeElement) ?? false,
      SHOWN_WAIT,
      scope,
    )
    .catch((cause: unknown) => {
      throw new Error(`a click at the end of the text in ${scope} did not put the caret there`, {
        cause,
      });
    });
}

export type EditorText = { readonly title: string; readonly body: string };

export function editorText(app: RunningApp, note: string): Promise<EditorText | null> {
  return app.evaluate((id) => {
    const editor = document.querySelector(`[data-editor="${id}"]`);
    if (editor === null) {
      return null;
    }
    const title = editor.querySelector("textarea");
    const body = editor.querySelector(".ProseMirror");
    return {
      title: title instanceof HTMLTextAreaElement ? title.value : "",
      body: body?.textContent?.trim() ?? "",
    };
  }, note);
}

export async function allSaved(app: RunningApp): Promise<void> {
  await app
    .waitFor(
      () => document.querySelector("[data-save]")?.getAttribute("data-save") === "saved",
      SHOWN_WAIT,
    )
    .catch((cause: unknown) => {
      throw new Error("the save dot did not come to say that every change is saved", { cause });
    });
}

export async function launchGarden(
  driver: Driver,
): Promise<{ readonly app: RunningApp; readonly garden: Garden }> {
  const planted: { garden?: Garden } = {};
  const app = await driver.launch({
    prepare: async (workspace) => {
      planted.garden = await plantGarden(workspace);
    },
  });
  if (planted.garden === undefined) {
    throw new Error("the garden was not planted before the app started");
  }
  await boardShown(app, 4);
  return { app, garden: planted.garden };
}

async function boardShown(app: RunningApp, cards: number): Promise<void> {
  await cardsShown(app, cards).catch((cause: unknown) => {
    throw new Error(`the window did not show the board's ${cards} cards`, { cause });
  });
  await layoutSettled(app);
}

export async function relaunched(
  driver: Driver,
  app: RunningApp,
  cards: number,
): Promise<RunningApp> {
  const again = await driver.launch({
    prepare: async (workspace) => {
      await cp(app.workspace, workspace, { recursive: true });
    },
  });
  await boardShown(again, cards);
  return again;
}

export async function noteFile(workspace: string, note: string): Promise<string> {
  const board = join(workspace, BOARD);
  const name = (await readdir(board)).find((entry) => entry.endsWith(`-${note}.md`));
  if (name === undefined) {
    throw new Error(`no file in the board folder holds the note ${note}`);
  }
  return join(board, name);
}

export async function noteText(workspace: string, note: string): Promise<string> {
  return readFile(await noteFile(workspace, note), "utf8");
}

export async function noteSays(workspace: string, note: string, wanted: RegExp): Promise<void> {
  let last = "";
  const found = await eventually(async () => {
    last = await noteText(workspace, note).catch(() => "");
    return wanted.test(last);
  }, ON_DISK_WAIT_MS);
  if (!found) {
    throw new Error(
      `the note ${note}'s file did not come to match ${wanted} within ${ON_DISK_WAIT_MS} ms:\n${last}`,
    );
  }
}

export async function boardJson(workspace: string): Promise<BoardFile> {
  return JSON.parse(await readFile(join(workspace, BOARD, "board.json"), "utf8")) as BoardFile;
}

export type BoardFile = {
  readonly cards: Readonly<
    Record<string, { readonly x: number; readonly y: number; readonly section?: string }>
  >;
  readonly sections: Readonly<
    Record<string, { readonly name: string; readonly parent?: string; readonly w: number }>
  >;
  readonly view: { readonly x: number; readonly y: number; readonly zoom: number };
};
