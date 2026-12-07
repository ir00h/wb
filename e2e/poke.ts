import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { authorization, TOKEN_VARIABLE } from "./channel.ts";
import type { Key, Modifier } from "./driver.ts";

const USAGE = `usage: ${TOKEN_VARIABLE}=<token> node e2e/poke.ts <address> <command> [arguments]
  <address> and <token> are the address and the token in the line node e2e/scratch-app.ts prints, like http://127.0.0.1:50123
  window                     the window's title, size, scale, visibility, level, screen, whether it ignores the cursor, and background mode
  doctor                     the window facts and what the page shows, without changing anything
  eval <body>                run <body> as an async function in the page and print its value
  type <text>                type <text> one character at a time as system text input
  key <key> [modifier ..] [down|up]
                             press one key (Escape, Enter, Tab, Backspace, Space, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Equal, Minus, Digit0, Digit1,
                             Digit2, KeyA, Slash, BracketRight, KeyQ, KeyZ, KeyK, KeyG, KeyN, Backslash),
                             with Meta, Control, Alt or Shift held; down or up sends only that half
  click <selector> [count]   click the centre of the first element matching <selector>; count 2 double-clicks
  drag <x> <y> <to x> <to y> [right] [space] [modifier ..]
                             press at (x, y), move there in 10 steps with the button held, let go;
                             right uses the right button, space holds Space during the drag,
                             Meta, Control, Alt or Shift are held for the whole drag
  hover <x> <y>              move the pointer to (x, y) with no button held, from 60 points above and left of it
  wheel <x> <y> <dx> <dy> [modifier ..]
                             scroll by (dx, dy) pixels at (x, y); Control or Meta held zooms
  applied                    how many operations and writing calls the app has answered, by kind and note
  snapshot <file>            save a PNG of the page
  capture <file>             save a PNG of the window as the window server shows it
  quit                       quit the app`;

const KEYS: readonly Key[] = [
  "Escape",
  "Enter",
  "Tab",
  "Backspace",
  "Space",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Equal",
  "Minus",
  "Digit0",
  "Digit1",
  "Digit2",
  "KeyA",
  "Slash",
  "BracketRight",
  "KeyQ",
  "KeyZ",
  "KeyK",
  "KeyG",
  "KeyN",
  "Backslash",
];
const MODIFIERS: readonly Modifier[] = ["Meta", "Control", "Alt", "Shift"];
const DRAG_STEPS = 10;

class Usage extends Error {}

function isKey(name: string): name is Key {
  return (KEYS as readonly string[]).includes(name);
}

function isModifier(name: string): name is Modifier {
  return (MODIFIERS as readonly string[]).includes(name);
}

function modifiersIn(values: readonly string[]): readonly Modifier[] {
  return values.filter(isModifier);
}

function number(values: readonly string[], index: number, name: string): number {
  const value = Number(argument(values, index, name));
  if (!Number.isFinite(value)) {
    throw new Usage(`${name} must be a number, not ${values[index]}`);
  }
  return value;
}

function argument(values: readonly string[], index: number, name: string): string {
  const value = values[index];
  if (value === undefined) {
    throw new Usage(`missing ${name}`);
  }
  return value;
}

function token(): string {
  const value = process.env[TOKEN_VARIABLE];
  if (value === undefined || value === "") {
    throw new Usage(`missing ${TOKEN_VARIABLE}`);
  }
  return value;
}

async function send(
  base: string,
  method: "GET" | "POST",
  route: string,
  body?: string,
): Promise<Response> {
  const headers = authorization(token());
  const response = await fetch(
    `${base}${route}`,
    body === undefined ? { method, headers } : { method, headers, body },
  );
  if (!response.ok) {
    throw new Error(`${method} ${route} failed (${response.status}): ${await response.text()}`);
  }
  return response;
}

async function evaluate(base: string, body: string): Promise<unknown> {
  return (await send(base, "POST", "/evaluate", body)).json();
}

const PAGE_FACTS = `return {
  title: document.title,
  board: document.querySelector(".crumbs .crumb-current")?.textContent ?? null,
  cardCount: document.querySelector(".outline-header span")?.textContent ?? null,
  cards: document.querySelectorAll("[data-card]").length,
  sections: Array.from(document.querySelectorAll(".section-title"), (title) => title.textContent),
  layout: document.querySelector(".world")?.getAttribute("data-layout") ?? null,
  notice: document.querySelector("main.notice")?.textContent ?? null,
  editor: document.querySelector("[data-editor]")?.getAttribute("data-editor") ?? null,
  panel: document.querySelector(".panel") !== null,
  outline: document.querySelector(".outline") !== null,
  zoom: document.querySelector(".zoom-level")?.textContent ?? null,
  save: document.querySelector("[data-save]")?.getAttribute("data-save") ?? null,
  line: document.querySelector(".toast")?.textContent ?? null,
  visibility: document.visibilityState,
};`;

function centreOf(selector: string): string {
  return `const element = document.querySelector(${JSON.stringify(selector)});
if (element === null) {
  return null;
}
const rect = element.getBoundingClientRect();
return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };`;
}

function isPoint(value: unknown): value is { x: number; y: number } {
  return (
    typeof value === "object" &&
    value !== null &&
    "x" in value &&
    "y" in value &&
    typeof value.x === "number" &&
    typeof value.y === "number"
  );
}

async function poke(base: string, command: string, rest: readonly string[]): Promise<unknown> {
  switch (command) {
    case "window":
      return (await send(base, "GET", "/window")).json();
    case "doctor":
      return {
        window: await (await send(base, "GET", "/window")).json(),
        page: await evaluate(base, PAGE_FACTS),
      };
    case "eval":
      return evaluate(base, argument(rest, 0, "<body>"));
    case "type": {
      const text = argument(rest, 0, "<text>");
      for (const character of text) {
        await send(base, "POST", "/type", character);
      }
      return { typed: text };
    }
    case "key": {
      const key = argument(rest, 0, "<key>");
      if (!isKey(key)) {
        throw new Usage(`unknown key ${key}`);
      }
      const modifiers = modifiersIn(rest.slice(1));
      const phase = rest.includes("down") ? "down" : rest.includes("up") ? "up" : "press";
      await send(base, "POST", "/key", JSON.stringify({ key, modifiers, phase }));
      return { pressed: key, modifiers, phase };
    }
    case "drag": {
      const [x, y, toX, toY] = [0, 1, 2, 3].map((index) => number(rest, index, "a coordinate"));
      const button = rest.includes("right") ? "right" : "left";
      const space = rest.includes("space");
      const modifiers = modifiersIn(rest.slice(4));
      const at = (step: number) => ({
        x: (x ?? 0) + (((toX ?? 0) - (x ?? 0)) * step) / DRAG_STEPS,
        y: (y ?? 0) + (((toY ?? 0) - (y ?? 0)) * step) / DRAG_STEPS,
      });
      const pointer = (step: number, phase: string) =>
        send(base, "POST", "/pointer", JSON.stringify({ ...at(step), phase, button, modifiers }));
      if (space) {
        await send(base, "POST", "/key", JSON.stringify({ key: "Space", phase: "down" }));
      }
      await pointer(0, "down");
      for (let step = 1; step <= DRAG_STEPS; step += 1) {
        await pointer(step, "drag");
      }
      await pointer(DRAG_STEPS, "up");
      if (space) {
        await send(base, "POST", "/key", JSON.stringify({ key: "Space", phase: "up" }));
      }
      return { dragged: { from: at(0), to: at(DRAG_STEPS), button, space, modifiers } };
    }
    case "hover": {
      const [x, y] = [0, 1].map((index) => number(rest, index, "a coordinate"));
      for (const at of [
        { x: (x ?? 0) - 60, y: (y ?? 0) - 60 },
        { x, y },
      ]) {
        await send(base, "POST", "/pointer", JSON.stringify({ ...at, phase: "move" }));
      }
      return { hovered: { x, y } };
    }
    case "wheel": {
      const [x, y, dx, dy] = [0, 1, 2, 3].map((index) => number(rest, index, "a number"));
      const modifiers = modifiersIn(rest.slice(4));
      await send(base, "POST", "/wheel", JSON.stringify({ x, y, dx, dy, modifiers }));
      return { scrolled: { x, y, dx, dy, modifiers } };
    }
    case "click": {
      const selector = argument(rest, 0, "<selector>");
      const count = Number(rest[1] ?? "1");
      if (!Number.isInteger(count) || count < 1) {
        throw new Usage(`the click count must be a whole number from 1, not ${rest[1]}`);
      }
      const point = await evaluate(base, centreOf(selector));
      if (!isPoint(point)) {
        throw new Error(`nothing on the page matches ${selector}`);
      }
      await send(base, "POST", "/click", JSON.stringify({ x: point.x, y: point.y, count }));
      return { clicked: selector, at: point, count };
    }
    case "applied":
      return (await send(base, "GET", "/applied")).json();
    case "snapshot": {
      const file = resolve(argument(rest, 0, "<file>"));
      const response = await send(base, "GET", "/snapshot");
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, new Uint8Array(await response.arrayBuffer()));
      return { snapshot: file };
    }
    case "capture": {
      const file = resolve(argument(rest, 0, "<file>"));
      const response = await send(base, "GET", "/capture");
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, new Uint8Array(await response.arrayBuffer()));
      return { capture: file };
    }
    case "quit":
      await send(base, "POST", "/quit");
      return { quit: true };
    default:
      throw new Usage(`unknown command ${command}`);
  }
}

const [address, command, ...rest] = process.argv.slice(2);
try {
  if (address === undefined || command === undefined) {
    throw new Usage("missing <address> or <command>");
  }
  console.log(JSON.stringify(await poke(address.replace(/\/$/, ""), command, rest), null, 2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(error instanceof Usage ? `${message}\n${USAGE}` : message);
  process.exitCode = error instanceof Usage ? 2 : 1;
}
