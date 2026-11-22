import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { centreOf, launchGarden } from "../board-page.ts";
import type { Journey, Point, RunningApp } from "../driver.ts";

const SPEC = new URL("../look-spec.json", import.meta.url);

type Spec = {
  readonly properties: readonly string[];
  readonly elements: Readonly<Record<string, Readonly<Record<string, string>>>>;
};

function isSpec(value: unknown): value is Spec {
  return (
    typeof value === "object" &&
    value !== null &&
    "properties" in value &&
    Array.isArray(value.properties) &&
    value.properties.every((property: unknown) => typeof property === "string") &&
    "elements" in value &&
    typeof value.elements === "object" &&
    value.elements !== null &&
    Object.values(value.elements).every(
      (styles: unknown) =>
        typeof styles === "object" &&
        styles !== null &&
        Object.values(styles).every((style: unknown) => typeof style === "string"),
    )
  );
}

export type Difference = {
  readonly element: string;
  readonly property: string;
  readonly expected: string;
  readonly actual: string | null;
};

const FROM_THE_CORNER = 40;
const BOX_SIZE = 60;

async function showSelection(app: RunningApp, first: string, second: string): Promise<Point> {
  await app.click(await centreOf(app, `[data-card="${first}"] .card-title`));
  const other = await centreOf(app, `[data-card="${second}"] .card-title`);
  await app.pointer(other, "down", { modifiers: ["Shift"] });
  await app.pointer(other, "up", { modifiers: ["Shift"] });
  await app.waitFor(() => document.querySelector("[data-selection-count]") !== null, {
    timeout: 3_000,
  });
  const corner = await app.evaluate((inset) => {
    const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
    if (canvas === undefined) {
      throw new Error("the page has no canvas");
    }
    const point = { x: canvas.right - inset, y: canvas.bottom - inset };
    return document.elementFromPoint(point.x, point.y)?.closest("[data-card]") === null
      ? point
      : null;
  }, FROM_THE_CORNER);
  if (corner === null) {
    throw new Error("a card covers the corner where the selection box is drawn");
  }
  const end = { x: corner.x - BOX_SIZE, y: corner.y - BOX_SIZE };
  await app.pointer(corner, "down", { modifiers: ["Shift"] });
  await app.pointer({ x: corner.x - BOX_SIZE / 2, y: corner.y - BOX_SIZE / 2 }, "drag", {
    modifiers: ["Shift"],
  });
  await app.pointer(end, "drag", { modifiers: ["Shift"] });
  await app.waitFor(
    () =>
      document.querySelector("[data-selection-box]") !== null &&
      document.getAnimations().length === 0,
    { timeout: 3_000 },
  );
  return end;
}

export const look: Journey = {
  name: "the window looks like the product",
  async run(driver, artifacts) {
    const spec: unknown = JSON.parse(await readFile(SPEC, "utf8"));
    if (!isSpec(spec)) {
      throw new Error("e2e/look-spec.json is not a look specification");
    }
    const { app, garden } = await launchGarden(driver);
    const { tomato, plants, peas } = garden.notes;
    const { beds, raised } = garden.sections;
    const card = `[data-card="${tomato}"]`;
    const selectors: Readonly<Record<string, string>> = {
      canvas: ".canvas",
      canvasDots: ".dots",
      body: "body",
      sectionFrame: `[data-section-body="${beds}"]`,
      sectionHeader: `[data-section="${beds}"]`,
      sectionTitle: `[data-section="${beds}"] .section-title`,
      sectionNote: `[data-section="${beds}"] .section-note`,
      nestedSectionFrame: `[data-section-body="${raised}"]`,
      nestedSectionTitle: `[data-section="${raised}"] .section-title`,
      card,
      cardTagRow: `${card} .card-tags`,
      tagChip: `${card} .card-tags b`,
      tagChipColoured: `${card} .card-tags b.coloured`,
      tagChipPlain: `${card} .card-tags b:not(.coloured)`,
      cardTitle: `${card} .card-title`,
      cardBody: `${card} .card-body`,
      cardBodyParagraph: `${card} .card-body p`,
      titleBarName: ".title-bar h1",
      titleBarCount: ".title-bar .card-count",
      cardSelected: `[data-card="${plants}"]`,
      selectionBar: ".selection-bar",
      selectionCount: "[data-selection-count]",
      selectionClear: "[data-clear-selection]",
      selectionBox: "[data-selection-box]",
    };
    const boxEnd = await showSelection(app, plants, peas);
    const wanted = Object.entries(spec.elements).map(([element, styles]) => {
      const selector = selectors[element];
      if (selector === undefined) {
        throw new Error(`the look journey has no element for ${element} of the specification`);
      }
      return { element, selector, properties: Object.keys(styles) };
    });
    const actual = await app.evaluate(
      (requests) =>
        Object.fromEntries(
          requests.map(({ element, selector, properties }) => {
            const found = document.querySelector(selector);
            const style = found === null ? null : getComputedStyle(found);
            return [
              element,
              Object.fromEntries(
                properties.map((property) => [property, style?.getPropertyValue(property) ?? null]),
              ),
            ];
          }),
        ),
      wanted,
    );
    const rows: Difference[] = [];
    const table: string[] = ["| element | property | expected | actual |", "|---|---|---|---|"];
    for (const [element, styles] of Object.entries(spec.elements)) {
      for (const [property, expected] of Object.entries(styles)) {
        const seen = actual[element]?.[property] ?? null;
        table.push(`| ${element} | ${property} | \`${expected}\` | \`${seen}\` |`);
        if (seen !== expected) {
          rows.push({ element, property, expected, actual: seen });
        }
      }
    }
    await writeFile(join(artifacts, "look-comparison.md"), `${table.join("\n")}\n`);
    await app.snapshot(join(artifacts, "look.png"));
    await app.pointer(boxEnd, "up", { modifiers: ["Shift"] });
    assert.deepEqual(
      rows,
      [],
      `the computed styles differ from e2e/look-spec.json:\n${rows
        .map(
          (row) => `  ${row.element} ${row.property}: expected ${row.expected}, got ${row.actual}`,
        )
        .join("\n")}`,
    );
    await app.quit();
  },
};
