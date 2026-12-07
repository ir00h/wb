import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { backgroundRequested, ChannelDriver } from "./channel.ts";
import type { RunningApp } from "./driver.ts";
import {
  compare,
  crop,
  type Difference,
  type Region,
  readImage,
  sideBySide,
  writeImage,
} from "./image.ts";
import {
  CARD,
  FIXTURE_WORKSPACE,
  GARDEN_TARGETS,
  LOOK_SPEC,
  lookSpec,
  openGardenFixture,
  readStyles,
  STYLE_PROPS,
  settledOn,
} from "./look-page.ts";
import { claimRunFolder, removeAbandonedRuns, sweepReport } from "./scratch.ts";

const USAGE =
  "usage: node e2e/look.ts <out> [--workspace <folder>] [--against <folder>] [--pairs <folder>] [--spec]\n" +
  "  opens a copy of the garden fixture (boards garden and garden/seeds) in the app built with the automation\n" +
  "  feature, at 1440 x 900 points, and saves into <out> the window, the page and crops of it at the origin,\n" +
  "  panned down 720 points and on the nested board, with the computed styles and boxes of the board's parts\n" +
  "  --workspace <folder>  open a copy of this workspace instead of crates/core/tests/fixtures/workspace\n" +
  "  --against <folder>    compare each picture with the picture of the same name there, pixel for pixel\n" +
  "  --pairs <folder>      with --against, save each pair side by side there, the one there on the left\n" +
  "  --spec                write the styles and boxes the look journey checks to e2e/look.json\n" +
  "  the app is target/debug/whiteboard-automation unless WB_E2E_SHELL says otherwise";

const PAN_Y = 720;
const PAN_AT = { x: 800, y: 450 };
const PAIR_WIDTH = 2400;
const MOVE_MS = 20_000;
const BOARD_CARD = "n7adqwg";
const SEEDS_CARD = "n2rv8u7";
const HARVEST = "scrizb6";

const PICTURES = [
  "garden-window.png",
  "garden-webview.png",
  "garden-canvas.png",
  "garden-section-beds.png",
  "garden-section-harvest.png",
  "garden-pan720-window.png",
  "garden-pan720-webview.png",
  "garden-section-beds-lower.png",
  "garden-card-tomato.png",
  "seeds-window.png",
  "seeds-webview.png",
  "seeds-canvas.png",
] as const;

function options() {
  try {
    const { values, positionals } = parseArgs({
      options: {
        workspace: { type: "string" },
        against: { type: "string" },
        pairs: { type: "string" },
        spec: { type: "boolean", default: false },
      },
      allowPositionals: true,
      strict: true,
    });
    const [out] = positionals;
    if (out === undefined) {
      throw new Error("missing <out>");
    }
    return {
      out: resolve(out),
      workspace: values.workspace === undefined ? FIXTURE_WORKSPACE : resolve(values.workspace),
      against: values.against === undefined ? null : resolve(values.against),
      pairs: values.pairs === undefined ? null : resolve(values.pairs),
      spec: values.spec,
    };
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    process.exit(2);
  }
}

function items(app: RunningApp) {
  return app.evaluate(() => {
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return [rect.x, rect.y, rect.width, rect.height];
    };
    return {
      sections: Array.from(document.querySelectorAll(".section"), (element) => ({
        id: element.getAttribute("data-section-body"),
        cls: element.className,
        title: element.querySelector(".section-title")?.textContent ?? null,
        rect: box(element),
      })),
      cards: Array.from(document.querySelectorAll("[data-card]"), (element) => ({
        id: element.getAttribute("data-card"),
        cls: element.className,
        title: element.querySelector(".card-title")?.textContent ?? null,
        tags: Array.from(element.querySelectorAll(".card-tags b"), (tag) => tag.textContent),
        rect: box(element),
      })),
      world: document.querySelector(".world")?.getAttribute("style") ?? null,
    };
  });
}

function pageSetting(app: RunningApp) {
  return app.evaluate(() => {
    const tokens: Record<string, string> = {};
    for (const sheet of Array.from(document.styleSheets)) {
      for (const rule of Array.from(sheet.cssRules)) {
        if (rule instanceof CSSStyleRule && rule.selectorText === ":root") {
          for (const name of Array.from(rule.style)) {
            if (name.startsWith("--")) {
              tokens[name] = rule.style.getPropertyValue(name).trim();
            }
          }
        }
      }
    }
    const scale = document.querySelector(".world-scale");
    return {
      innerWidth,
      innerHeight,
      devicePixelRatio,
      colorScheme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
      worldTransform: scale === null ? null : getComputedStyle(scale).transform,
      title: document.title,
      tokens,
    };
  });
}

function rectOf(app: RunningApp, selector: string): Promise<Region | null> {
  return app.evaluate((wanted) => {
    const element = document.querySelector(wanted);
    if (element === null) {
      return null;
    }
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }, selector);
}

async function cropTo(
  app: RunningApp,
  out: string,
  from: string,
  to: string,
  selector: string,
  margin: number,
): Promise<string | null> {
  const rect = await rectOf(app, selector);
  if (rect === null || rect.width <= 0 || rect.height <= 0) {
    return `${to}: nothing on the page matches ${selector}`;
  }
  const scale = await app.evaluate(() => devicePixelRatio);
  const page = await readImage(join(out, from));
  await writeImage(
    join(out, to),
    crop(page, {
      x: (rect.x - margin) * scale,
      y: (rect.y - margin) * scale,
      width: (rect.width + 2 * margin) * scale,
      height: (rect.height + 2 * margin) * scale,
    }),
  );
  return null;
}

async function pan(app: RunningApp, dy: number): Promise<void> {
  const card = `[data-card="${CARD}"]`;
  const before = await rectOf(app, card);
  await app.wheel(PAN_AT, { dy });
  await app.waitFor(
    ([selector, y]) => {
      const now = document.querySelector(selector)?.getBoundingClientRect().y;
      return now !== undefined && now !== y;
    },
    { timeout: MOVE_MS },
    [card, before?.y ?? null] as const,
  );
  await settledOn(app, CARD);
}

async function capture(app: RunningApp, out: string) {
  const missed: string[] = [];
  const keep = (miss: string | null) => {
    if (miss !== null) {
      missed.push(miss);
    }
  };
  const beds = GARDEN_TARGETS.sectionFrame ?? "";
  const garden = { window: await app.window(), items: await items(app) };
  const env = await pageSetting(app);
  await app.capture(join(out, "garden-window.png"));
  await app.snapshot(join(out, "garden-webview.png"));
  keep(await cropTo(app, out, "garden-webview.png", "garden-canvas.png", ".canvas", 0));
  keep(await cropTo(app, out, "garden-webview.png", "garden-section-beds.png", beds, 4));
  keep(
    await cropTo(
      app,
      out,
      "garden-webview.png",
      "garden-section-harvest.png",
      `.section[data-section-body="${HARVEST}"]`,
      4,
    ),
  );
  const elements = await readStyles(app);

  await pan(app, PAN_Y);
  const panned = { items: await items(app) };
  await app.capture(join(out, "garden-pan720-window.png"));
  await app.snapshot(join(out, "garden-pan720-webview.png"));
  keep(
    await cropTo(
      app,
      out,
      "garden-pan720-webview.png",
      "garden-card-tomato.png",
      `[data-card="${CARD}"]`,
      8,
    ),
  );
  keep(
    await cropTo(app, out, "garden-pan720-webview.png", "garden-section-beds-lower.png", beds, 4),
  );
  const elementsPanned = await readStyles(app);
  await pan(app, -PAN_Y);

  const open = await rectOf(app, `[data-card="${BOARD_CARD}"] .card-open`);
  if (open === null) {
    missed.push(`seeds: the board card ${BOARD_CARD} shows no button that opens its board`);
    return { garden, panned, seeds: null, env, elements, elementsPanned, missed };
  }
  await app.click({ x: open.x + open.width / 2, y: open.y + open.height / 2 });
  await settledOn(app, SEEDS_CARD);
  const seeds = { items: await items(app) };
  await app.capture(join(out, "seeds-window.png"));
  await app.snapshot(join(out, "seeds-webview.png"));
  keep(await cropTo(app, out, "seeds-webview.png", "seeds-canvas.png", ".canvas", 0));
  return { garden, panned, seeds, env, elements, elementsPanned, missed };
}

function changedFiles(before: string, after: string): Promise<string> {
  return new Promise((done) => {
    execFile("diff", ["-r", before, after], (_error, stdout) =>
      done(stdout.replaceAll(before, "FIXTURE").replaceAll(after, "COPY")),
    );
  });
}

async function comparePictures(
  out: string,
  against: string,
  pairs: string | null,
): Promise<Record<string, Difference | string>> {
  if (pairs !== null) {
    await mkdir(pairs, { recursive: true });
  }
  const found: Record<string, Difference | string> = {};
  for (const name of PICTURES) {
    try {
      const recorded = await readImage(join(against, name));
      const current = await readImage(join(out, name));
      found[name] = compare(recorded, current);
      if (pairs !== null) {
        await writeImage(join(pairs, name), sideBySide(recorded, current, PAIR_WIDTH));
      }
    } catch (error) {
      found[name] = error instanceof Error ? error.message : String(error);
    }
  }
  return found;
}

function shareLine(name: string, difference: Difference | string): string {
  if (typeof difference === "string") {
    return `${name}  ${difference}`;
  }
  const sizes = difference.sameSize ? "" : " (sizes differ)";
  return `${name}  ${(difference.share * 100).toFixed(2)}% of pixels differ${sizes}`;
}

const chosen = options();
const shell = resolve(process.env.WB_E2E_SHELL ?? "target/debug/whiteboard-automation");
for (const line of sweepReport(await removeAbandonedRuns())) {
  console.error(line);
}
await mkdir(chosen.out, { recursive: true });
const runFolder = await claimRunFolder();
const driver = new ChannelDriver(shell, backgroundRequested(), runFolder);
let exitCode = 0;
try {
  const app = await openGardenFixture(driver, chosen.workspace);
  const record = await capture(app, chosen.out);
  await writeFile(
    join(chosen.out, "styles.json"),
    JSON.stringify(
      {
        props: STYLE_PROPS,
        env: record.env,
        view: { x: 0, y: 0, zoom: 1 },
        elements: record.elements,
        pannedView: { x: 0, y: -PAN_Y, zoom: 1 },
        elementsPanned: record.elementsPanned,
      },
      null,
      2,
    ),
  );
  if (chosen.spec) {
    await writeFile(LOOK_SPEC, `${JSON.stringify(lookSpec(record.elements), null, 2)}\n`);
  }
  await app.quit();
  const workspaceDiff = await changedFiles(chosen.workspace, app.workspace);
  const differences =
    chosen.against === null
      ? null
      : await comparePictures(chosen.out, chosen.against, chosen.pairs);
  await writeFile(
    join(chosen.out, "run.json"),
    JSON.stringify({ ...record, workspaceDiff, differences }, null, 2),
  );
  for (const miss of record.missed) {
    console.log(`missed  ${miss}`);
  }
  for (const [name, difference] of Object.entries(differences ?? {})) {
    console.log(shareLine(name, difference));
  }
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.message : String(error));
} finally {
  await driver.dispose().catch((error: unknown) => {
    exitCode = 1;
    console.error(error instanceof Error ? error.message : String(error));
  });
  await rm(runFolder, { recursive: true, force: true });
}
process.exitCode = exitCode;
