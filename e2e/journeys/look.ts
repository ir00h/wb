import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { centreOf, launchGarden } from "../board-page.ts";
import type { Journey, Point, RunningApp } from "../driver.ts";

const SPEC = new URL("../look-spec.json", import.meta.url);

type Elements = Readonly<Record<string, Readonly<Record<string, string>>>>;

type Spec = {
  readonly properties: readonly string[];
  readonly elements: Elements;
  readonly dragging: { readonly elements: Elements };
  readonly zoomedOut: { readonly zoom: number; readonly elements: Elements };
  readonly list: Elements;
  readonly tooltip: Elements;
  readonly notice: Elements;
};

function isElements(value: unknown): value is Elements {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.values(value).every(
      (styles: unknown) =>
        typeof styles === "object" &&
        styles !== null &&
        Object.values(styles).every((style: unknown) => typeof style === "string"),
    )
  );
}

function isSpec(value: unknown): value is Spec {
  return (
    typeof value === "object" &&
    value !== null &&
    "properties" in value &&
    Array.isArray(value.properties) &&
    value.properties.every((property: unknown) => typeof property === "string") &&
    "elements" in value &&
    isElements(value.elements) &&
    "dragging" in value &&
    typeof value.dragging === "object" &&
    value.dragging !== null &&
    "elements" in value.dragging &&
    isElements(value.dragging.elements) &&
    "zoomedOut" in value &&
    typeof value.zoomedOut === "object" &&
    value.zoomedOut !== null &&
    "zoom" in value.zoomedOut &&
    typeof value.zoomedOut.zoom === "number" &&
    "elements" in value.zoomedOut &&
    isElements(value.zoomedOut.elements) &&
    "list" in value &&
    isElements(value.list) &&
    "tooltip" in value &&
    isElements(value.tooltip) &&
    "notice" in value &&
    isElements(value.notice)
  );
}

export async function lookSpec(): Promise<Spec> {
  const spec: unknown = JSON.parse(await readFile(SPEC, "utf8"));
  if (!isSpec(spec)) {
    throw new Error("e2e/look-spec.json is not a look specification");
  }
  return spec;
}

export async function compareLook(
  app: RunningApp,
  elements: Elements,
  selectors: Readonly<Record<string, string>>,
): Promise<readonly Difference[]> {
  await app.waitFor(
    () =>
      document
        .getAnimations()
        .every((animation) => animation.effect?.getComputedTiming().iterations === Infinity),
    { timeout: 3_000 },
  );
  return compare(app, elements, selectors, []);
}

export type Difference = {
  readonly element: string;
  readonly property: string;
  readonly expected: string;
  readonly actual: string | null;
};

const FROM_THE_CORNER = 40;
const BOX_SIZE = 60;
const ZOOM_OUT_PRESSES = 15;

async function compare(
  app: RunningApp,
  elements: Elements,
  selectors: Readonly<Record<string, string>>,
  table: string[],
): Promise<readonly Difference[]> {
  const wanted = Object.entries(elements).map(([element, styles]) => {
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
  for (const [element, styles] of Object.entries(elements)) {
    for (const [property, expected] of Object.entries(styles)) {
      const seen = actual[element]?.[property] ?? null;
      table.push(`| ${element} | ${property} | \`${expected}\` | \`${seen}\` |`);
      if (seen !== expected) {
        rows.push({ element, property, expected, actual: seen });
      }
    }
  }
  return rows;
}

async function zoomOutTo(app: RunningApp, zoom: number): Promise<void> {
  for (let press = 0; press < ZOOM_OUT_PRESSES; press += 1) {
    await app.press("Minus", { modifiers: ["Meta"] });
  }
  await app.waitFor(
    (wanted) => {
      const world = document.querySelector(".world");
      const scaled = document.querySelector(".world-scale");
      if (world === null || scaled === null) {
        return false;
      }
      return (
        new DOMMatrix(getComputedStyle(world).transform).a === 1 &&
        new DOMMatrix(getComputedStyle(scaled).transform).a === wanted &&
        getComputedStyle(scaled).getPropertyValue("--inverse-zoom") === String(1 / wanted) &&
        document.getAnimations().length === 0
      );
    },
    { timeout: 5_000 },
    zoom,
  );
}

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
    const point = { x: canvas.left + inset, y: canvas.bottom - inset };
    return document.elementFromPoint(point.x, point.y)?.closest('[data-card], [role="toolbar"]') ===
      null
      ? point
      : null;
  }, FROM_THE_CORNER);
  if (corner === null) {
    throw new Error("a card or a toolbar covers the corner where the selection box is drawn");
  }
  const end = { x: corner.x + BOX_SIZE, y: corner.y - BOX_SIZE };
  await app.pointer(corner, "down", { modifiers: ["Shift"] });
  await app.pointer({ x: corner.x + BOX_SIZE / 2, y: corner.y - BOX_SIZE / 2 }, "drag", {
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

const DRAG_STEPS = 5;

async function dragOverSection(app: RunningApp, card: string, section: string): Promise<Point> {
  const from = await centreOf(app, `[data-card="${card}"] .card-title`);
  const to = await centreOf(app, `[data-section-body="${section}"]`);
  await app.pointer(from, "down");
  for (let step = 1; step <= DRAG_STEPS; step += 1) {
    const share = step / DRAG_STEPS;
    await app.pointer(
      { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share },
      "drag",
    );
  }
  await app.waitFor(
    (id) =>
      document.querySelector(`[data-section-body="${id}"].drop-target`) !== null &&
      document.getAnimations().length === 0,
    { timeout: 3_000 },
    section,
  );
  return to;
}

export const look: Journey = {
  name: "the window looks like the product",
  async run(driver, artifacts) {
    const spec = await lookSpec();
    const { app, garden } = await launchGarden(driver);
    const { tomato, plants, peas } = garden.notes;
    const { beds, raised, harvest } = garden.sections;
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
      selectionRing: `[data-ring="${plants}"]`,
      selectionBar: ".selection-bar",
      selectionCount: "[data-selection-count]",
      selectionClear: "[data-clear-selection]",
      selectionBox: "[data-selection-box]",
      sectionDropTarget: `[data-section-body="${harvest}"]`,
      cardDragged: card,
      saveStatus: "[data-save]",
      viewTools: ".view-tools",
      zoomLevel: ".view-tools .zoom-level",
      zoomButton: '.view-tools [data-command="zoomIn"]',
      zoomGroup: ".view-tools .zoom-group",
      titleBarButton: '.title-bar [data-command="shortcuts"]',
    };
    const boxEnd = await showSelection(app, plants, peas);
    const table: string[] = ["| element | property | expected | actual |", "|---|---|---|---|"];
    const rows = [...(await compare(app, spec.elements, selectors, table))];
    await app.snapshot(join(artifacts, "look.png"));
    await app.pointer(boxEnd, "up", { modifiers: ["Shift"] });
    const dropAt = await dragOverSection(app, tomato, harvest);
    table.push("| while a card is dragged | | | |");
    rows.push(...(await compare(app, spec.dragging.elements, selectors, table)));
    await app.snapshot(join(artifacts, "look-dragging.png"));
    await app.press("Escape");
    await app.waitFor(() => document.querySelector(".card.dragging") === null, { timeout: 3_000 });
    await app.pointer(dropAt, "up");
    await zoomOutTo(app, spec.zoomedOut.zoom);
    table.push(`| at ${spec.zoomedOut.zoom * 100}% | | | |`);
    rows.push(...(await compare(app, spec.zoomedOut.elements, selectors, table)));
    await writeFile(join(artifacts, "look-comparison.md"), `${table.join("\n")}\n`);
    await app.snapshot(join(artifacts, "look-zoomed-out.png"));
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
