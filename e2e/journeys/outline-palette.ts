import assert from "node:assert/strict";
import { join } from "node:path";
import { centreOf, emptySpot, launchGarden, SHOWN_WAIT } from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";

type Row = { readonly kind: "section" | "card"; readonly id: string; readonly label: string };

function outlineRows(app: RunningApp): Promise<readonly Row[]> {
  return app.evaluate(() =>
    Array.from(
      document.querySelectorAll(".outline [data-row-section], .outline [data-row-card]"),
      (row) => ({
        kind: row.hasAttribute("data-row-section") ? ("section" as const) : ("card" as const),
        id: row.getAttribute("data-row-section") ?? row.getAttribute("data-row-card") ?? "",
        label: row.querySelector(".row-label")?.textContent ?? "",
      }),
    ),
  );
}

async function panelShows(app: RunningApp, note: string, why: string): Promise<void> {
  await app
    .waitFor(
      (id) => document.querySelector(`.panel [data-editor="${id}"]`) !== null,
      SHOWN_WAIT,
      note,
    )
    .catch((cause: unknown) => {
      throw new Error(why, { cause });
    });
}

export const outlinePalette: Journey = {
  name: "the outline lists sections and cards, and the palette opens with its key and finds a note",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const { notes, sections } = garden;

    if (!(await app.evaluate(() => document.querySelector(".outline") !== null))) {
      await app.press("Backslash", { modifiers: ["Meta"] });
    }
    await app.waitFor(
      () => document.querySelector(".outline [data-row-card]") !== null,
      SHOWN_WAIT,
    );
    assert.deepEqual(await outlineRows(app), [
      { kind: "section", id: sections.beds, label: "Beds" },
      { kind: "section", id: sections.raised, label: "Raised beds" },
      { kind: "card", id: notes.tomato, label: "Tomato plan for the south fence" },
      { kind: "card", id: notes.plants, label: "Plant list" },
      { kind: "section", id: sections.harvest, label: "Harvest" },
      { kind: "card", id: notes.peas, label: "Pick peas" },
      { kind: "card", id: notes.swap, label: "Seed swap list" },
    ]);
    await app.click(await centreOf(app, `.outline [data-row-card="${notes.peas}"]`));
    await panelShows(app, notes.peas, "a click on a card in the outline did not open its note");
    await app.snapshot(join(artifacts, "outline.png"));

    await app.click(await emptySpot(app));
    await app.waitFor(() => document.querySelector(".panel") === null, SHOWN_WAIT);
    await app.press("KeyK", { modifiers: ["Meta"] });
    await app
      .waitFor(
        () =>
          document.activeElement?.closest(".palette") !== null &&
          document.activeElement?.tagName === "INPUT",
        SHOWN_WAIT,
      )
      .catch((cause: unknown) => {
        throw new Error("⌘K did not open the palette with the focus in its field", { cause });
      });
    await app.typeText("swap");
    const found = await app
      .waitFor(() => {
        const rows = Array.from(document.querySelectorAll(".palette .palette-list [data-key]"));
        const row = rows.find(
          (entry) => entry.querySelector(".palette-title")?.textContent === "Seed swap list",
        );
        const box = row?.getBoundingClientRect();
        return box === undefined ? null : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }, SHOWN_WAIT)
      .catch((cause: unknown) => {
        throw new Error("the palette did not find the note by a word of its title", { cause });
      });
    await app.snapshot(join(artifacts, "palette.png"));
    assert.ok(found !== null);
    await app.click(found);
    await app.waitFor(() => document.querySelector(".palette") === null, SHOWN_WAIT);
    await panelShows(app, notes.swap, "Enter on a note found in the palette did not open it");
    await app.quit();
  },
};
