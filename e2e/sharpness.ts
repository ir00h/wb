import { join } from "node:path";
import type { RunningApp } from "./driver.ts";
import { decodePng, type Pixels } from "./png.ts";

const TEXT = ".card-title, .card-body, .section-title";
const QUIET_MS = 400;
const REST_TIMEOUT_MS = 10_000;
export const SHARP_WITHIN = 0.05;
export const SAME_WITHIN = 0.5;

type Area = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type Reading = {
  readonly ratio: number;
  readonly difference: number;
  readonly shownEnergy: number;
  readonly freshEnergy: number;
  readonly pixels: number;
  readonly capture: string;
  readonly snapshot: string;
};

function luminance(image: Pixels, x: number, y: number): number {
  const at = (y * image.width + x) * image.pixelBytes;
  return (
    0.2126 * (image.pixels[at] ?? 0) +
    0.7152 * (image.pixels[at + 1] ?? 0) +
    0.0722 * (image.pixels[at + 2] ?? 0)
  );
}

function inPixels(area: Area, scale: number, image: Pixels): Area {
  const left = Math.max(1, Math.round(area.x * scale));
  const top = Math.max(1, Math.round(area.y * scale));
  const right = Math.min(image.width - 1, Math.round((area.x + area.width) * scale));
  const bottom = Math.min(image.height - 1, Math.round((area.y + area.height) * scale));
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

function gradientEnergy(image: Pixels, area: Area): number {
  let sum = 0;
  for (let y = area.y; y < area.y + area.height; y += 1) {
    for (let x = area.x; x < area.x + area.width; x += 1) {
      const across = luminance(image, x + 1, y) - luminance(image, x - 1, y);
      const down = luminance(image, x, y + 1) - luminance(image, x, y - 1);
      sum += across * across + down * down;
    }
  }
  return sum;
}

function absoluteDifference(shown: Pixels, fresh: Pixels, area: Area): number {
  let sum = 0;
  for (let y = area.y; y < area.y + area.height; y += 1) {
    for (let x = area.x; x < area.x + area.width; x += 1) {
      sum += Math.abs(luminance(shown, x, y) - luminance(fresh, x, y));
    }
  }
  return sum;
}

export async function compareText(
  shownPath: string,
  freshPath: string,
  areas: readonly Area[],
  scale: number,
): Promise<Omit<Reading, "capture" | "snapshot">> {
  const shown = await decodePng(shownPath);
  const fresh = await decodePng(freshPath);
  if (shown.width !== fresh.width || shown.height !== fresh.height) {
    throw new Error(
      `the window is ${shown.width}x${shown.height} and the page ${fresh.width}x${fresh.height}; they cannot be compared`,
    );
  }
  let shownEnergy = 0;
  let freshEnergy = 0;
  let difference = 0;
  let pixels = 0;
  for (const area of areas) {
    const inImage = inPixels(area, scale, shown);
    shownEnergy += gradientEnergy(shown, inImage);
    freshEnergy += gradientEnergy(fresh, inImage);
    difference += absoluteDifference(shown, fresh, inImage);
    pixels += inImage.width * inImage.height;
  }
  if (pixels === 0 || freshEnergy === 0) {
    throw new Error(
      "no text of the board is inside the canvas, so its sharpness cannot be measured",
    );
  }
  return {
    ratio: shownEnergy / freshEnergy,
    difference: difference / pixels,
    shownEnergy: shownEnergy / pixels,
    freshEnergy: freshEnergy / pixels,
    pixels,
  };
}

function textAreas(selector: string): { scale: number; areas: Area[] } {
  const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
  if (canvas === undefined) {
    throw new Error("the page has no .canvas");
  }
  const areas: Area[] = [];
  for (const element of document.querySelectorAll(selector)) {
    const box = element.getBoundingClientRect();
    const x = Math.max(box.left, canvas.left);
    const y = Math.max(box.top, canvas.top);
    const width = Math.min(box.right, canvas.right) - x;
    const height = Math.min(box.bottom, canvas.bottom) - y;
    if (width > 0 && height > 0) {
      areas.push({ x, y, width, height });
    }
  }
  return { scale: devicePixelRatio, areas };
}

export function isSharp(reading: Reading): boolean {
  return Math.abs(reading.ratio - 1) <= SHARP_WITHIN && reading.difference <= SAME_WITHIN;
}

export function describe(reading: Reading): string {
  return `text sharpness ${reading.ratio.toFixed(4)} of the page's own render (difference ${reading.difference.toFixed(3)} per pixel over ${reading.pixels} pixels)`;
}

export async function readSharpness(
  app: RunningApp,
  folder: string,
  name: string,
): Promise<Reading> {
  const capture = join(folder, `${name}-window.png`);
  const snapshot = join(folder, `${name}-page.png`);
  await app.capture(capture);
  await app.snapshot(snapshot);
  const { scale, areas } = await app.evaluate(textAreas, TEXT);
  return { ...(await compareText(capture, snapshot, areas, scale)), capture, snapshot };
}

function watchTheView(): null {
  const page = window as {
    __viewChangedAt?: number;
    __viewChanges?: number;
    __viewWatched?: boolean;
  };
  page.__viewChangedAt = performance.now();
  page.__viewChanges = 0;
  if (page.__viewWatched === true) {
    return null;
  }
  page.__viewWatched = true;
  const observer = new MutationObserver(() => {
    page.__viewChangedAt = performance.now();
    page.__viewChanges = (page.__viewChanges ?? 0) + 1;
  });
  for (const selector of [".world", ".world-scale", ".canvas"]) {
    const element = document.querySelector(selector);
    if (element !== null) {
      observer.observe(element, { attributes: true });
    }
  }
  return null;
}

export async function watchView(app: RunningApp): Promise<void> {
  await app.evaluate(watchTheView);
}

export async function viewAtRest(app: RunningApp, changed: boolean): Promise<void> {
  await app.waitFor(
    (quiet, mustChange) => {
      const page = window as { __viewChangedAt?: number; __viewChanges?: number };
      const world = document.querySelector<HTMLElement>(".world");
      if (world === null || page.__viewChangedAt === undefined) {
        return null;
      }
      const stretched = new DOMMatrix(getComputedStyle(world).transform).a !== 1;
      const resting =
        !stretched &&
        world.style.willChange === "" &&
        document.querySelector(".gliding") === null &&
        performance.now() - page.__viewChangedAt >= quiet &&
        (!mustChange || (page.__viewChanges ?? 0) > 0);
      return resting ? true : null;
    },
    { timeout: REST_TIMEOUT_MS },
    QUIET_MS,
    changed,
  );
}
