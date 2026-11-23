import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { cardsShown, eventually, openEditor } from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";
import { addNote, BOARD, wb, wbPath } from "../garden.ts";

const run = promisify(execFile);

const PARAGRAPHS = 9;
const STILL = 0.5;
const SETTLE_MS = 600;
const FULL_SECTION_CARDS = 6;
const TALL_BODY = Array.from({ length: 4 }, (_, line) => `Line ${line + 1} of the week.`).join(
  "\n\n",
);
const ROW = 170;

type Box = readonly [number, number, number, number];
type Frame = {
  readonly cards: Readonly<Record<string, Box>>;
  readonly sections: Readonly<Record<string, Box>>;
};
type FrameWatch = { __frames?: { frames: Frame[]; watching: boolean } };

function watchFrames(): null {
  const page = window as unknown as FrameWatch;
  const record = { frames: [] as Frame[], watching: true };
  page.__frames = record;
  const boxOf = (element: Element): Box => {
    const rect = element.getBoundingClientRect();
    return [rect.x, rect.y, rect.width, rect.height];
  };
  const painted = () => setTimeout(frame, 0);
  const frame = () => {
    if (!record.watching) {
      return;
    }
    record.frames.push({
      cards: Object.fromEntries(
        Array.from(document.querySelectorAll("[data-card]"), (card) => [
          String(card.getAttribute("data-card")),
          boxOf(card),
        ]),
      ),
      sections: Object.fromEntries(
        Array.from(document.querySelectorAll("[data-section-body]"), (section) => [
          String(section.getAttribute("data-section-body")),
          boxOf(section),
        ]),
      ),
    });
    requestAnimationFrame(painted);
  };
  requestAnimationFrame(painted);
  return null;
}

function framesSeen(): Frame[] {
  const record = (window as unknown as FrameWatch).__frames;
  if (record === undefined) {
    return [];
  }
  record.watching = false;
  return record.frames;
}

const overlap = (a: Box, b: Box): boolean =>
  a[0] < b[0] + b[2] - STILL &&
  b[0] < a[0] + a[2] - STILL &&
  a[1] < b[1] + b[3] - STILL &&
  b[1] < a[1] + a[3] - STILL;

function overlapsIn(frame: Frame): string[] {
  const cards = Object.entries(frame.cards);
  return cards.flatMap(([a, boxA], index) =>
    cards
      .slice(index + 1)
      .filter(([, boxB]) => overlap(boxA, boxB))
      .map(([b]) => `${a} x ${b}`),
  );
}

function innermost(frame: Frame, card: Box): string | null {
  const x = card[0] + card[2] / 2;
  const y = card[1] + card[3] / 2;
  const under = Object.entries(frame.sections)
    .filter(([, box]) => x >= box[0] && x <= box[0] + box[2] && y >= box[1] && y <= box[1] + box[3])
    .sort(([, a], [, b]) => a[2] * a[3] - b[2] * b[3]);
  return under[0]?.[0] ?? null;
}

async function emptyBoard(
  workspace: string,
  sections: readonly string[],
): Promise<Record<string, string>> {
  await run(wbPath(), ["--workspace", workspace, "board", "add", "Garden"]);
  const ids: Record<string, string> = {};
  for (const name of sections) {
    const added = JSON.parse(await wb(workspace, "section", "add", name, "--json")) as {
      id: string;
    };
    ids[name] = added.id;
  }
  return ids;
}

async function layoutStored(app: RunningApp): Promise<void> {
  assert.ok(
    await eventually(
      async () => (await app.operations()).some((entry) => entry.kind === "placeCards"),
      5_000,
    ),
    "the window stored the places it gave the board",
  );
}

export const typingInPlace: Journey = {
  name: "typing into a card never moves it, and the cards below make room",
  async run(driver) {
    const notes: Record<string, string> = {};
    const app = await driver.launch({
      prepare: async (workspace) => {
        await emptyBoard(workspace, ["Beds"]);
        for (const title of ["First", "Second", "Third"]) {
          notes[title] = await addNote(workspace, title, "Beds", [], `${title} bed.`);
        }
      },
    });
    await cardsShown(app, 3);
    await layoutStored(app);
    const first = notes.First as string;
    await openEditor(app, first);
    await app.evaluate(watchFrames);
    for (let paragraph = 1; paragraph <= PARAGRAPHS; paragraph += 1) {
      await app.typeText(`\n\nParagraph ${paragraph}.`);
    }
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    const frames = await app.evaluate(framesSeen);
    await app.press("Escape");
    assert.ok(frames.length > PARAGRAPHS, `only ${frames.length} frames were read`);
    const start = frames[0]?.cards[first];
    assert.ok(start !== undefined, "the typed card is shown");
    const moved = frames.filter((frame) => {
      const box = frame.cards[first];
      return (
        box === undefined ||
        Math.abs(box[0] - start[0]) > STILL ||
        Math.abs(box[1] - start[1]) > STILL
      );
    });
    assert.deepEqual(
      moved.length,
      0,
      `the card typed into moved in ${moved.length} of ${frames.length} frames, first ${JSON.stringify(moved[0]?.cards[first])} against ${JSON.stringify(start)}`,
    );
    const covered = frames.map((frame) => overlapsIn(frame).length > 0);
    const lasting = covered.filter((now, index) => now && covered[index + 1] === true).length;
    assert.equal(
      lasting,
      0,
      `cards overlap in ${covered.filter(Boolean).length} of ${frames.length} frames, ${lasting} times for two frames in a row`,
    );
    assert.equal(covered.at(-1), false, "the cards overlap once the typing rests");
    const last = frames.at(-1);
    const below = [notes.Second, notes.Third].map((id) => [
      frames[0]?.cards[id as string]?.[1],
      last?.cards[id as string]?.[1],
    ]);
    assert.ok(
      below.every(
        ([before, after]) => before !== undefined && after !== undefined && after > before,
      ),
      `the cards below moved down to make room: ${JSON.stringify(below)}`,
    );
    await app.quit();
  },
};

export const noteIntoAFullSection: Journey = {
  name: "a note added to a full section beside loose cards draws every card in its own section",
  async run(driver) {
    const sectionOf: Record<string, string | null> = {};
    let inbox = "";
    const app = await driver.launch({
      prepare: async (workspace) => {
        inbox = (await emptyBoard(workspace, ["Inbox"])).Inbox as string;
        const cards: Record<string, unknown> = {};
        for (let card = 0; card < FULL_SECTION_CARDS; card += 1) {
          const id = await addNote(workspace, `Inbox ${card + 1}`, "Inbox", [], TALL_BODY);
          sectionOf[id] = inbox;
          cards[id] = { x: 60, y: 64 + card * ROW, section: inbox, noteSection: "Inbox" };
        }
        for (const [index, title] of ["Loose one", "Loose two"].entries()) {
          const id = await addNote(workspace, title, "none", [], `${title}.`);
          sectionOf[id] = null;
          cards[id] = { x: 364, y: 44 + index * ROW, noteSection: "" };
        }
        const path = join(workspace, BOARD, "board.json");
        const file = JSON.parse(await readFile(path, "utf8"));
        const sections = {
          [inbox]: {
            name: "Inbox",
            hue: 210,
            x: 40,
            y: 44,
            w: 276,
            h: 64 + FULL_SECTION_CARDS * ROW,
          },
        };
        await writeFile(path, `${JSON.stringify({ ...file, cards, sections }, null, 2)}\n`);
      },
    });
    await cardsShown(app, FULL_SECTION_CARDS + 2);
    await app.waitFor(
      () => document.querySelector(".world")?.getAttribute("data-layout") === "settled",
      { timeout: 5_000 },
    );
    await app.evaluate(watchFrames);
    const added = JSON.parse(
      await wb(
        app.workspace,
        "note",
        "add",
        "--title",
        "Added",
        "--section",
        "Inbox",
        "--body",
        "New.",
        "--json",
      ),
    ) as { id: string };
    sectionOf[added.id] = inbox;
    await app.waitFor(
      (id) => document.querySelector(`[data-card="${id}"]`) !== null,
      { timeout: 5_000 },
      added.id,
    );
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    const frames = await app.evaluate(framesSeen);
    assert.ok(frames.length > 1, `only ${frames.length} frames were read`);
    const wrong = frames.flatMap((frame, index) =>
      Object.entries(frame.cards)
        .filter(([id, box]) => innermost(frame, box) !== (sectionOf[id] ?? null))
        .map(
          ([id]) => `frame ${index}: ${id} drawn in ${innermost(frame, frame.cards[id] as Box)}`,
        ),
    );
    assert.deepEqual(
      wrong.slice(0, 3),
      [],
      `${wrong.length} cards drawn in a section their note does not name`,
    );
    const covered = frames
      .map((frame, index) => ({ index, found: overlapsIn(frame), cards: frame.cards }))
      .filter((entry) => entry.found.length > 0);
    assert.deepEqual(
      covered.slice(0, 2),
      [],
      `cards overlap in ${covered.length} of ${frames.length} frames`,
    );
    await app.quit();
  },
};
