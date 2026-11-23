import assert from "node:assert/strict";
import { join } from "node:path";
import { centreOf, launchGarden, openEditor } from "../board-page.ts";
import type { Journey, Key, KeyOptions, Point, RunningApp } from "../driver.ts";
import { wb } from "../garden.ts";
import { compareLook, lookSpec } from "./look.ts";

const WAIT = { timeout: 3_000 };
const TYPED = " And chard.";
const THEIRS = "Only potatoes this year.";

type View = { readonly x: number; readonly y: number; readonly zoom: number };

function zoomShown(app: RunningApp): Promise<string | null> {
  return app.evaluate(() => document.querySelector("[data-zoom-level]")?.textContent ?? null);
}

async function zoomReads(app: RunningApp, percent: string): Promise<void> {
  await app.waitFor(
    (wanted) =>
      document.querySelector("[data-zoom-level]")?.textContent === wanted &&
      !document.querySelector(".canvas")?.classList.contains("gliding"),
    WAIT,
    percent,
  );
}

function viewOnScreen(app: RunningApp): Promise<View> {
  return app.evaluate(() => {
    const world = document.querySelector(".world");
    const scaled = document.querySelector(".world-scale");
    if (world === null || scaled === null) {
      throw new Error("the page has no world");
    }
    const outer = new DOMMatrix(getComputedStyle(world).transform);
    const inner = new DOMMatrix(getComputedStyle(scaled).transform);
    return { x: outer.e, y: outer.f, zoom: outer.a * inner.a };
  });
}

const rounded = (view: View): View => ({
  x: Math.round(view.x * 100) / 100,
  y: Math.round(view.y * 100) / 100,
  zoom: Math.round(view.zoom * 10_000) / 10_000,
});

async function press(app: RunningApp, command: string): Promise<void> {
  await app.click(await centreOf(app, `.view-tools [data-command="${command}"]`));
}

function selected(app: RunningApp): Promise<readonly string[]> {
  return app.evaluate(() =>
    Array.from(
      document.querySelectorAll("[data-ring]"),
      (ring) => ring.getAttribute("data-ring") ?? "",
    ),
  );
}

async function hover(app: RunningApp, at: Point): Promise<void> {
  await app.pointer({ x: at.x - 60, y: at.y - 60 }, "move");
  await app.pointer(at, "move");
}

type Tip = { readonly label: string; readonly keys: string | null };

async function tipShown(app: RunningApp): Promise<Tip> {
  const shown = await app.waitFor(() => {
    const tip = document.querySelector(".tooltip");
    if (tip === null || getComputedStyle(tip).visibility === "hidden") {
      return false;
    }
    return {
      label: tip.querySelector(":scope > span")?.textContent ?? "",
      keys: tip.querySelector("kbd")?.getAttribute("aria-label") ?? null,
    };
  }, WAIT);
  if (shown === false) {
    throw new Error("no tooltip was shown");
  }
  return shown;
}

async function countKeys(app: RunningApp): Promise<void> {
  await app.evaluate(() => {
    const page = window as unknown as { keysSeen: number };
    page.keysSeen = 0;
    window.addEventListener("keydown", () => {
      page.keysSeen += 1;
    });
    return null;
  });
}

async function pressSeen(app: RunningApp, key: Key, options: KeyOptions = {}): Promise<void> {
  const seen = await app.evaluate(() => (window as unknown as { keysSeen: number }).keysSeen);
  await app.press(key, options);
  await app.waitFor(
    (wanted) => (window as unknown as { keysSeen: number }).keysSeen === wanted,
    WAIT,
    seen + 1,
  );
}

function listOpen(app: RunningApp): Promise<boolean> {
  return app.evaluate(() => document.querySelector("[data-shortcut-list]") !== null);
}

async function listIs(app: RunningApp, open: boolean): Promise<void> {
  await app.waitFor(
    (wanted) => (document.querySelector("[data-shortcut-list]") !== null) === wanted,
    WAIT,
    open,
  );
}

export const commandsAndToolbar: Journey = {
  name: "keys, the toolbar, the list of keys, tooltips and the notice line",
  async run(driver, artifacts) {
    const spec = await lookSpec();
    const { app, garden } = await launchGarden(driver);
    const { plants, peas } = garden.notes;
    await countKeys(app);

    assert.equal(await zoomShown(app), "100%", "the zoom indicator does not read 100% at launch");
    assert.equal(
      await app.evaluate(() => document.querySelector("[data-save]")?.getAttribute("data-save")),
      "saved",
    );

    await app.press("Digit1", { modifiers: ["Shift"] });
    await app.waitFor(
      () => !document.querySelector(".canvas")?.classList.contains("gliding"),
      WAIT,
    );
    const fitted = await viewOnScreen(app);
    assert.equal(
      await zoomShown(app),
      `${Math.round(fitted.zoom * 100)}%`,
      "⇧1 did not fit the board, or the indicator does not follow it",
    );

    await app.press("Slash", { modifiers: ["Shift"] });
    await listIs(app, true);
    const rows = await app.evaluate(() =>
      Array.from(document.querySelectorAll(".shortcut-row"), (row) => [
        row.querySelector("span")?.textContent ?? "",
        row.querySelector("kbd")?.getAttribute("aria-label") ??
          row.querySelector("em")?.textContent ??
          "",
      ]),
    );
    assert.deepEqual(rows, [
      ["This list of keys", "?"],
      ["Pan", "Drag empty space, Space-drag or right-drag"],
      ["Zoom", "Pinch or ⌘-scroll"],
      ["Zoom in and out", "⌘↑ ⌘↓"],
      ["Zoom to 100%", "⌘0"],
      ["Fit everything", "⇧1"],
      ["Zoom to the selection", "⇧2"],
      ["Select several", "⇧-click or ⇧-drag"],
      ["Select all", "⌘A"],
      ["Move the selection, with ⇧ ten times as far", "⌥← ⌥→ ⌥↑ ⌥↓"],
      ["Write in a card", "Double-click it"],
      ["Close the list or the editor, then clear the selection", "Esc"],
    ]);
    const listLook = await compareLook(app, spec.list, {
      shortcutsDialog: ".shortcuts-dialog",
      shortcutsHead: ".shortcuts-head",
      shortcutsTitle: ".shortcuts-head h2",
      shortcutsGroupTitle: ".shortcuts-group h3",
      shortcutRow: ".shortcut-row",
      shortcutWords: ".shortcut-row em",
      shortcutKey: ".shortcut-row .key",
      backdrop: ".backdrop",
    });
    await app.snapshot(join(artifacts, "commands-list.png"));
    const zoomWhileListed = await viewOnScreen(app);
    await pressSeen(app, "Equal", { modifiers: ["Meta"] });
    assert.equal(await listOpen(app), true);
    assert.deepEqual(await viewOnScreen(app), zoomWhileListed, "⌘= zoomed behind the open list");
    await app.press("Escape");
    await listIs(app, false);

    await app.click(await centreOf(app, '.title-bar [data-command="shortcuts"]'));
    await listIs(app, true);
    await app.click({ x: 30, y: 860 });
    await listIs(app, false);

    await press(app, "actualSize");
    await zoomReads(app, "100%");
    await press(app, "zoomIn");
    await zoomReads(app, "125%");
    await press(app, "zoomIn");
    await zoomReads(app, "156%");
    await press(app, "zoomOut");
    await zoomReads(app, "125%");
    await press(app, "fitAll");
    await zoomReads(app, `${Math.round(fitted.zoom * 100)}%`);
    assert.deepEqual(
      rounded(await viewOnScreen(app)),
      rounded(fitted),
      "the fit button did not fit as ⇧1 did",
    );
    assert.equal(
      await app.evaluate(
        () =>
          document.querySelector('[data-command="fitSelection"]')?.getAttribute("aria-disabled") ??
          null,
      ),
      "true",
      "zoom to the selection is offered with nothing selected",
    );
    await hover(app, await centreOf(app, '.view-tools [data-command="fitSelection"]'));
    assert.deepEqual(await tipShown(app), {
      label: "Zoom to the selection. Select a card to use it.",
      keys: "⇧2",
    });
    const offView = await viewOnScreen(app);
    await press(app, "fitSelection");
    await hover(app, { x: 30, y: 860 });

    const focused = () =>
      app.evaluate(() => document.activeElement?.getAttribute("data-command") ?? null);
    await pressSeen(app, "Tab");
    const opener = await focused();
    assert.notEqual(opener, null, "Tab on the canvas reached no control");
    await app.press("Slash", { modifiers: ["Shift"] });
    await listIs(app, true);
    const focusInList = () =>
      app.evaluate(
        () =>
          document.activeElement?.closest("[data-shortcut-list]") !== null &&
          document.activeElement !== null,
      );
    const stops: boolean[] = [];
    for (let step = 0; step < 4; step += 1) {
      await pressSeen(app, "Tab");
      stops.push(await focusInList());
      await pressSeen(app, "Tab", { modifiers: ["Shift"] });
      stops.push(await focusInList());
    }
    assert.deepEqual(stops, Array(8).fill(true), "Tab or ⇧Tab left the open list");
    await app.press("Escape");
    await listIs(app, false);
    assert.equal(
      await focused(),
      opener,
      "the focus did not come back to where it was when the list opened",
    );
    await app.click({ x: 30, y: 860 });

    await app.click(await centreOf(app, `[data-card="${peas}"] .card-title`));
    await app.waitFor((id) => document.querySelector(`[data-ring="${id}"]`) !== null, WAIT, peas);
    assert.deepEqual(await viewOnScreen(app), offView, "the button that is off moved the view");
    await press(app, "fitSelection");
    await zoomReads(app, "100%");
    const peasBox = await app.evaluate((id) => {
      const card = document.querySelector(`[data-card="${id}"]`)?.getBoundingClientRect();
      const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
      return card === undefined || canvas === undefined
        ? null
        : {
            dx: card.x + card.width / 2 - (canvas.x + canvas.width / 2),
            dy: card.y + card.height / 2 - (canvas.y + canvas.height / 2),
          };
    }, peas);
    assert.ok(
      peasBox !== null && Math.abs(peasBox.dx) < 1 && Math.abs(peasBox.dy) < 1,
      `the selected card is not in the middle after zoom to the selection: ${JSON.stringify(peasBox)}`,
    );
    assert.deepEqual(await selected(app), [peas], "a toolbar button changed the selection");

    const before = await viewOnScreen(app);
    const level = await centreOf(app, "[data-zoom-level]");
    await app.pointer(level, "down");
    await app.pointer({ x: level.x - 50, y: level.y - 40 }, "drag");
    await app.pointer({ x: level.x - 120, y: level.y - 90 }, "drag");
    await app.pointer({ x: level.x - 120, y: level.y - 90 }, "up");

    await hover(app, await centreOf(app, '.view-tools [data-command="zoomIn"]'));
    assert.deepEqual(await tipShown(app), { label: "Zoom in", keys: "⌘↑" });
    assert.deepEqual(await viewOnScreen(app), before, "a drag from the toolbar panned the canvas");
    assert.deepEqual(await selected(app), [peas], "a press on the toolbar changed the selection");
    const tipLook = await compareLook(app, spec.tooltip, {
      tooltip: ".tooltip",
      tooltipKey: ".tooltip .key",
    });
    await app.snapshot(join(artifacts, "commands-tooltip.png"));
    await hover(app, await centreOf(app, "[data-save]"));
    assert.deepEqual(await tipShown(app), {
      label: "Every change is saved to your boards folder",
      keys: null,
    });

    await openEditor(app, plants);
    await app.typeText(TYPED);
    await app.waitFor(
      () => document.querySelector("[data-save]")?.getAttribute("data-save") === "saving",
      WAIT,
    );
    await wb(garden.workspace, "note", "edit", plants, "--body", THEIRS);
    await app.press("Escape");
    const conflict = await app.waitFor(() => {
      const save = document.querySelector("[data-save]");
      const notice = document.querySelector('.toast[data-notice="conflict"]');
      return save?.getAttribute("data-save") === "conflict" && notice !== null
        ? {
            save: save.textContent,
            tip: save.getAttribute("data-tip"),
            notice: notice.textContent,
          }
        : false;
    }, WAIT);
    assert.deepEqual(conflict, {
      save: "Not saved",
      tip: "Not saved: another program changed or removed a note you are typing in",
      notice:
        "Another program changed a note while you were typing. Your text is kept: choose Keep mine or Take theirs.",
    });
    const noticeLook = await compareLook(app, spec.notice, {
      notice: ".toast",
      noticeIcon: ".toast svg",
      saveStatus: "[data-save]",
      saveWord: "[data-save] .save-word",
    });
    await app.snapshot(join(artifacts, "commands-conflict.png"));
    await app.click(await centreOf(app, "[data-take-theirs]"));
    await app.waitFor(
      () => document.querySelector("[data-save]")?.getAttribute("data-save") === "saved",
      WAIT,
    );
    await app.waitFor(() => document.querySelector(".toast") === null, { timeout: 6_000 });

    const differences = [...listLook, ...tipLook, ...noticeLook];
    assert.deepEqual(
      differences,
      [],
      `the computed styles differ from e2e/look-spec.json:\n${differences
        .map(
          (row) => `  ${row.element} ${row.property}: expected ${row.expected}, got ${row.actual}`,
        )
        .join("\n")}`,
    );
    await app.quit();
  },
};
