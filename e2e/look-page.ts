import { cp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { layoutSettled } from "./board-page.ts";
import type { Driver, RunningApp } from "./driver.ts";
import type { Region } from "./image.ts";

export const FIXTURE_WORKSPACE = resolve("crates/core/tests/fixtures/workspace");
export const LOOK_SPEC = resolve("e2e/look.json");
export const WIDTH = 1440;
export const HEIGHT = 900;
export const CARD = "npp7oi4";
const BEDS = "s1tytqd";
const RAISED = "s6dj313";
const STABLE_READS = 50;
const STABLE_PAUSE_MS = 300;
const SHOWN_MS = 20_000;
const BOX_TOLERANCE = 1;
const REQUEST_AGE_MS = 60 * 60 * 1000;
const FREE_SIZES = new Set(["width", "height"]);
const PLACED_BY_LAYOUT = new Set([
  "canvas",
  "sectionFrame",
  "sectionHeader",
  "nestedSectionFrame",
  "card",
]);

export const STYLE_PROPS = [
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-transform",
  "color",
  "background-color",
  "background-image",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-radius",
  "padding",
  "margin",
  "box-shadow",
  "width",
  "height",
  "opacity",
  "display",
  "gap",
  "outline",
] as const;

export const GARDEN_TARGETS: Readonly<Record<string, string>> = {
  canvas: ".canvas",
  canvasDots: ".dots",
  body: "body",
  sectionFrame: `.section[data-section-body="${BEDS}"]`,
  sectionHeader: `[data-section="${BEDS}"]`,
  sectionTitle: `[data-section="${BEDS}"] .section-title`,
  sectionNote: `[data-section="${BEDS}"] .section-note`,
  nestedSectionFrame: `.section[data-section-body="${RAISED}"]`,
  nestedSectionTitle: `[data-section="${RAISED}"] .section-title`,
  card: `[data-card="${CARD}"]`,
  cardTagRow: `[data-card="${CARD}"] .card-tags`,
  tagChip: `[data-card="${CARD}"] .card-tags b`,
  tagChipColoured: `[data-card="${CARD}"] .card-tags b.coloured`,
  tagChipPlain: `[data-card="${CARD}"] .card-tags b:not(.coloured)`,
  cardTitle: `[data-card="${CARD}"] .card-title`,
  cardBody: `[data-card="${CARD}"] .card-body`,
  cardBodyParagraph: `[data-card="${CARD}"] .card-body p`,
};

export type StyledElement =
  | { readonly selector: string; readonly missing: true }
  | {
      readonly selector: string;
      readonly className: string;
      readonly text: string;
      readonly rect: Region;
      readonly computed: Readonly<Record<string, string>>;
    };

export type LookSpec = Readonly<
  Record<
    string,
    {
      readonly selector: string;
      readonly computed: Readonly<Record<string, string>>;
      readonly box?: Region;
    }
  >
>;

export function readStyles(app: RunningApp): Promise<Record<string, StyledElement>> {
  return app.evaluate(
    (wanted, names) => {
      const found: Record<string, unknown> = {};
      for (const [name, selector] of Object.entries(wanted)) {
        const element = document.querySelector(selector);
        if (element === null) {
          found[name] = { selector, missing: true };
          continue;
        }
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        found[name] = {
          selector,
          className: typeof element.className === "string" ? element.className : "",
          text: (element.textContent ?? "").trim().slice(0, 80),
          rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          computed: Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)])),
        };
      }
      return found as Record<string, StyledElement>;
    },
    GARDEN_TARGETS,
    STYLE_PROPS,
  );
}

async function freshenRequests(config: string): Promise<void> {
  const parsed = JSON.parse(await readFile(config, "utf8")) as { requests?: { at?: number }[] };
  const at = Date.now() - REQUEST_AGE_MS;
  for (const request of parsed.requests ?? []) {
    request.at = at;
  }
  await writeFile(config, `${JSON.stringify(parsed, null, 2)}\n`);
}

export async function settledOn(app: RunningApp, card: string): Promise<void> {
  await app.waitFor(
    (id) => document.querySelector(`[data-card="${id}"]`) !== null,
    { timeout: SHOWN_MS },
    card,
  );
  await layoutSettled(app);
  await app.evaluate(async () => {
    await document.fonts.ready;
    return null;
  });
  let last = "";
  for (let read = 0; read < STABLE_READS; read += 1) {
    const now = await app.evaluate(() =>
      JSON.stringify(
        Array.from(document.querySelectorAll("[data-card], .section"), (element) => {
          const rect = element.getBoundingClientRect();
          return [rect.x, rect.y, rect.width, rect.height];
        }),
      ),
    );
    if (now === last) {
      return;
    }
    last = now;
    await new Promise((done) => setTimeout(done, STABLE_PAUSE_MS));
  }
  throw new Error("the boxes of the cards and sections kept moving");
}

export type PageSize = readonly [width: number, height: number];

export function pageSize(app: RunningApp): Promise<PageSize> {
  return app.evaluate(() => [innerWidth, innerHeight] as const);
}

async function sizeAtRest(app: RunningApp): Promise<void> {
  let last = "";
  for (let read = 0; read < STABLE_READS; read += 1) {
    const now = JSON.stringify(await pageSize(app));
    if (now === last) {
      return;
    }
    last = now;
    await new Promise((done) => setTimeout(done, STABLE_PAUSE_MS));
  }
  throw new Error("the window kept changing its size");
}

export async function openGardenFixture(
  driver: Driver,
  workspace: string,
  size: "exact" | "asLargeAsTheScreenAllows" = "exact",
): Promise<RunningApp> {
  const app = await driver.launch({
    prepare: async (copy) => {
      await cp(workspace, copy, { recursive: true });
      await freshenRequests(join(copy, "garden", "board.config.json"));
    },
  });
  await app.resize(WIDTH, HEIGHT);
  if (size === "exact") {
    await app.waitFor(
      ([width, height]) => innerWidth === width && innerHeight === height,
      { timeout: SHOWN_MS },
      [WIDTH, HEIGHT] as const,
    );
  } else {
    await sizeAtRest(app);
  }
  await settledOn(app, CARD);
  return app;
}

export function lookSpec(elements: Readonly<Record<string, StyledElement>>): LookSpec {
  return Object.fromEntries(
    Object.entries(elements).flatMap(([name, element]) => {
      if ("missing" in element) {
        return [];
      }
      const computed = Object.fromEntries(
        Object.entries(element.computed).filter(([property]) => !FREE_SIZES.has(property)),
      );
      return [
        [
          name,
          PLACED_BY_LAYOUT.has(name)
            ? { selector: element.selector, computed, box: element.rect }
            : { selector: element.selector, computed },
        ],
      ];
    }),
  );
}

const BOX_SIDES = ["x", "y", "width", "height"] as const;
const BOX_CORNER = ["x", "y"] as const;
const SIZED_BY_THE_WINDOW = new Set(["canvas"]);

function sameBox(seen: Region, wanted: Region, sides: readonly (keyof Region)[]): boolean {
  return sides.every((side) => Math.abs(seen[side] - wanted[side]) <= BOX_TOLERANCE);
}

export function departures(
  spec: LookSpec,
  elements: Readonly<Record<string, StyledElement>>,
  page: PageSize = [WIDTH, HEIGHT],
): readonly string[] {
  const found: string[] = [];
  const atTheStatedSize = page[0] === WIDTH && page[1] === HEIGHT;
  for (const [name, wanted] of Object.entries(spec)) {
    const element = elements[name];
    if (element === undefined || "missing" in element) {
      found.push(`${name}: nothing on the page matches ${wanted.selector}`);
      continue;
    }
    for (const [property, value] of Object.entries(wanted.computed)) {
      if (element.computed[property] !== value) {
        found.push(
          `${name} ${property}: ${JSON.stringify(element.computed[property])}, the look says ${JSON.stringify(value)}`,
        );
      }
    }
    const box = wanted.box;
    const sides = SIZED_BY_THE_WINDOW.has(name) && !atTheStatedSize ? BOX_CORNER : BOX_SIDES;
    if (box !== undefined && !sameBox(element.rect, box, sides)) {
      found.push(
        `${name} box: ${JSON.stringify(element.rect)}, the look says ${JSON.stringify(wanted.box)}`,
      );
    }
  }
  return found;
}
