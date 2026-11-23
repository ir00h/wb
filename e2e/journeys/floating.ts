import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { launchGarden, openEditor } from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";
import { wb } from "../garden.ts";

const WAIT = { timeout: 5_000 };
const HEIGHT = 900;
const WIDTHS = [760, 2_000] as const;
const STRAYS = [
  "a-very-long-name-for-a-file-that-has-no-id-yet.md",
  "another-file-that-was-dropped-into-the-folder.md",
  "notes-from-the-spring-planting-session.md",
];

function covered(app: RunningApp): Promise<readonly string[]> {
  return app.evaluate(() => {
    const describe = (element: Element | null) =>
      element === null
        ? "nothing"
        : `${element.tagName.toLowerCase()}.${Array.from(element.classList).join(".")}`;
    const shown = (selector: string) =>
      Array.from(document.querySelectorAll(selector)).map((element) => ({
        element,
        name: element.getAttribute("data-command") ?? describe(element),
      }));
    const parts = [
      ...shown(".view-tools [data-command]"),
      ...shown(".selection-bar .selection-count, .selection-bar button"),
      ...shown("[data-strays]"),
      ...shown(".toast"),
    ];
    return parts.flatMap(({ element, name }) => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return hit !== null && (hit === element || element.contains(hit))
        ? []
        : [`${name} at ${Math.round(box.x)},${Math.round(box.y)} is under ${describe(hit)}`];
    });
  });
}

function shownParts(app: RunningApp): Promise<readonly string[]> {
  return app.evaluate(() =>
    [
      document.querySelectorAll(".view-tools [data-command]").length === 5 ? "tools" : "",
      document.querySelector(".selection-bar") === null ? "" : "selection",
      document.querySelector("[data-strays]") === null ? "" : "strays",
      document.querySelector(".toast") === null ? "" : "notice",
    ].filter((part) => part !== ""),
  );
}

async function resized(app: RunningApp, width: number): Promise<void> {
  await app.resize(width, HEIGHT);
  await app.waitFor((wanted) => window.innerWidth === wanted, WAIT, width);
}

export const floating: Journey = {
  name: "no notice covers a tool, at the narrowest and a wide window",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const board = join(garden.workspace, "garden");
    for (const name of STRAYS) {
      await writeFile(join(board, name), "# Loose\n");
    }
    await app.waitFor(() => document.querySelector("[data-strays]") !== null, WAIT);
    await app.press("KeyA", { modifiers: ["Meta"] });
    await app.waitFor(() => document.querySelector(".selection-bar") !== null, WAIT);

    const config = join(board, "board.config.json");
    const goodConfig = await readFile(config, "utf8");
    await writeFile(config, "{ not json");
    await app.waitFor(() => document.querySelector("[data-board-problem]") !== null, WAIT);

    const found: string[] = [];
    for (const width of WIDTHS) {
      await resized(app, width);
      assert.deepEqual(await shownParts(app), ["tools", "selection", "strays", "notice"]);
      found.push(...(await covered(app)).map((line) => `${width} wide: ${line}`));
      await app.snapshot(join(artifacts, `floating-${width}.png`));
    }

    await writeFile(config, goodConfig);
    await app.waitFor(() => document.querySelector("[data-board-problem]") === null, WAIT);
    await resized(app, WIDTHS[0]);
    await openEditor(app, garden.notes.plants);
    await app.typeText(" And chard.");
    await app.waitFor(
      () => document.querySelector("[data-save]")?.getAttribute("data-save") === "saving",
      WAIT,
    );
    await wb(garden.workspace, "note", "edit", garden.notes.plants, "--body", "Only potatoes.");
    await app.waitFor(
      () => document.querySelector('.toast[data-notice="conflict"]') !== null,
      WAIT,
    );
    found.push(...(await covered(app)).map((line) => `with a conflict: ${line}`));

    assert.deepEqual(found, [], "a notice or a tool covers another");
    await app.click(
      await app.evaluate(() => {
        const box = document.querySelector("[data-take-theirs]")?.getBoundingClientRect();
        return box === undefined
          ? { x: 0, y: 0 }
          : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }),
    );
    await app.waitFor(() => document.querySelector("[data-conflict]") === null, WAIT);
    await app.quit();
  },
};
