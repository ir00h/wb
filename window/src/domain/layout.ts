import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { Canvas } from "../bindings/Canvas";
import type { CardPosition } from "../bindings/CardPosition";
import type { NoteCard } from "../bindings/NoteCard";
import type { NoteId } from "../bindings/NoteId";
import type { SectionId } from "../bindings/SectionId";
import type { SectionNode } from "../bindings/SectionNode";
import type { SectionPosition } from "../bindings/SectionPosition";
import type { StoredCard } from "../bindings/StoredCard";
import { unreachable } from "./exhaustive";

export const CARD_WIDTH = 236;
export const ESTIMATED_CARD_HEIGHT = 96;
export const FRAME_PADDING = 20;
export const COLUMN_GAP = 20;
export const CARD_GAP = 12;
export const FRAME_GAP = 48;
export const COLUMN_LIMIT = 1200;
export const FRAME_MIN_HEIGHT = 120;
export const BOARD_ORIGIN = { x: 40, y: 44 } as const;
export const COLUMN_CAP = 800;
export const SAME_COLUMN_SHARE = 0.4;
export const LOOSE_GAP = 140;

export type Rect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type FramePlacement = {
  readonly section: SectionNode;
  readonly depth: number;
  readonly rect: Rect;
};

export type CardPlacement = {
  readonly note: NoteId;
  readonly section: SectionId | null;
  readonly rect: Rect;
  readonly stored: Point | null;
};

export type Layout = {
  readonly frames: readonly FramePlacement[];
  readonly cards: readonly CardPlacement[];
  readonly settled: boolean;
};

export type Heights = ReadonlyMap<NoteId, number>;

type Point = { readonly x: number; readonly y: number };

type Stored = {
  readonly cards: ReadonlyMap<NoteId, Point>;
  readonly frames: ReadonlyMap<SectionId, Rect>;
};

type Placed = { readonly frames: FramePlacement[]; readonly cards: CardPlacement[] };

type Columns = { readonly right: number; readonly bottom: number };

const LOOSE = null;

function heightOf(note: NoteId, heights: Heights): number {
  return heights.get(note) ?? ESTIMATED_CARD_HEIGHT;
}

function storedOf(canvas: Canvas): Stored {
  return {
    cards: new Map(canvas.cards.map((card) => [card.note, { x: card.x, y: card.y }])),
    frames: new Map(
      canvas.sections.map((frame) => [
        frame.section,
        { x: frame.x, y: frame.y, width: frame.w, height: frame.h },
      ]),
    ),
  };
}

function shownSections(sections: readonly SectionNode[]): Map<SectionId, SectionNode> {
  const shown = new Map<SectionId, SectionNode>();
  const visit = (nodes: readonly SectionNode[]) => {
    for (const node of nodes) {
      shown.set(node.id, node);
      visit(node.children);
    }
  };
  visit(sections);
  return shown;
}

function sectionShown(
  note: NoteCard,
  shown: ReadonlyMap<SectionId, SectionNode>,
): SectionId | null {
  return note.section !== null && shown.has(note.section) ? note.section : LOOSE;
}

function notesBySection(
  snapshot: BoardSnapshot,
  shown: ReadonlyMap<SectionId, SectionNode>,
): Map<SectionId | null, NoteCard[]> {
  const bySection = new Map<SectionId | null, NoteCard[]>();
  for (const note of snapshot.notes) {
    const section = sectionShown(note, shown);
    const list = bySection.get(section);
    if (list === undefined) {
      bySection.set(section, [note]);
    } else {
      list.push(note);
    }
  }
  return bySection;
}

function flowColumns(
  notes: readonly NoteCard[],
  section: SectionId | null,
  origin: Point,
  heights: Heights,
  placed: Placed,
): Columns {
  if (notes.length === 0) {
    return { right: origin.x, bottom: origin.y };
  }
  let x = origin.x;
  let y = origin.y;
  let bottom = origin.y;
  for (const note of notes) {
    const height = heightOf(note.id, heights);
    if (y > origin.y && y + height - origin.y > COLUMN_LIMIT) {
      x += CARD_WIDTH + COLUMN_GAP;
      y = origin.y;
    }
    placed.cards.push({
      note: note.id,
      section,
      rect: { x, y, width: CARD_WIDTH, height },
      stored: null,
    });
    y += height + CARD_GAP;
    bottom = Math.max(bottom, y - CARD_GAP);
  }
  return { right: x + CARD_WIDTH, bottom };
}

function flowFrame(
  section: SectionNode,
  depth: number,
  origin: Point,
  notesOf: ReadonlyMap<SectionId | null, readonly NoteCard[]>,
  heights: Heights,
  placed: Placed,
): Rect {
  const index = placed.frames.length;
  const inside = { x: origin.x + FRAME_PADDING, y: origin.y + FRAME_PADDING };
  const columns = flowColumns(notesOf.get(section.id) ?? [], section.id, inside, heights, placed);
  let right = columns.right;
  let bottom = columns.bottom;
  let childX = columns.right === inside.x ? inside.x : columns.right + COLUMN_GAP;
  for (const child of section.children) {
    const rect = flowFrame(child, depth + 1, { x: childX, y: origin.y }, notesOf, heights, placed);
    right = rect.x + rect.width;
    bottom = Math.max(bottom, rect.y + rect.height);
    childX = right + COLUMN_GAP;
  }
  const rect = {
    x: origin.x,
    y: origin.y,
    width: Math.max(right + FRAME_PADDING, inside.x + CARD_WIDTH + FRAME_PADDING) - origin.x,
    height: Math.max(bottom + FRAME_PADDING - origin.y, FRAME_MIN_HEIGHT),
  };
  placed.frames.splice(index, 0, { section, depth, rect });
  return rect;
}

function flowLayout(
  snapshot: BoardSnapshot,
  notesOf: ReadonlyMap<SectionId | null, readonly NoteCard[]>,
  heights: Heights,
): Placed {
  const placed: Placed = { frames: [], cards: [] };
  let x: number = BOARD_ORIGIN.x;
  for (const section of snapshot.sections) {
    const rect = flowFrame(section, 0, { x, y: BOARD_ORIGIN.y }, notesOf, heights, placed);
    x = rect.x + rect.width + FRAME_GAP;
  }
  flowColumns(notesOf.get(LOOSE) ?? [], LOOSE, { x, y: BOARD_ORIGIN.y }, heights, placed);
  return placed;
}

type Tree = {
  readonly section: SectionNode;
  readonly depth: number;
  readonly parent: SectionId | null;
};

function parentsFirst(sections: readonly SectionNode[]): Tree[] {
  const order: Tree[] = [];
  const visit = (nodes: readonly SectionNode[], depth: number, parent: SectionId | null) => {
    for (const section of nodes) {
      order.push({ section, depth, parent });
      visit(section.children, depth + 1, section.id);
    }
  };
  visit(sections, 0, null);
  return order;
}

const right = (rect: Rect): number => rect.x + rect.width;
const bottom = (rect: Rect): number => rect.y + rect.height;

function newFrame(
  tree: Tree,
  boxes: ReadonlyMap<SectionId, Rect>,
  storedCards: readonly Rect[],
): Rect {
  const size = { width: CARD_WIDTH + 2 * FRAME_PADDING, height: FRAME_MIN_HEIGHT };
  const parent = tree.parent === null ? undefined : boxes.get(tree.parent);
  if (parent === undefined) {
    const taken = [...boxes.values(), ...storedCards];
    const x = taken.length === 0 ? BOARD_ORIGIN.x : Math.max(...taken.map(right)) + FRAME_GAP;
    return { x, y: BOARD_ORIGIN.y, ...size };
  }
  const within = [...boxes.values(), ...storedCards].filter(
    (rect) => rect !== parent && contains(parent, rect),
  );
  const y = Math.max(parent.y + FRAME_PADDING, ...within.map((rect) => bottom(rect) + CARD_GAP));
  return { x: parent.x + FRAME_PADDING, y, ...size };
}

function sharesColumn(a: Column, b: Rect): boolean {
  const overlap = Math.min(a.x + a.width, right(b)) - Math.max(a.x, b.x);
  return overlap > Math.min(a.width, b.width) * SAME_COLUMN_SHARE;
}

type Column = { readonly x: number; readonly width: number; bottom: number };

function inSection(
  box: Rect,
  siblings: readonly Rect[],
  members: readonly Rect[],
  inside: readonly Rect[],
  height: number,
): Point {
  const top = Math.max(box.y + FRAME_PADDING, ...inside.map((rect) => bottom(rect) + CARD_GAP));
  const columns: Column[] = [];
  for (const card of members) {
    const end = bottom(card) + CARD_GAP;
    const column = columns.find((entry) => sharesColumn(entry, card));
    if (column === undefined) {
      columns.push({ x: card.x, width: card.width, bottom: Math.max(end, top) });
    } else {
      column.bottom = Math.max(column.bottom, end);
    }
  }
  if (columns.length === 0) {
    return { x: box.x + FRAME_PADDING, y: top };
  }
  const cap = Math.max(COLUMN_CAP, ...siblings.map((rect) => rect.height));
  const shortest = columns.reduce((a, b) => (b.bottom < a.bottom ? b : a));
  if (shortest.bottom + height + FRAME_PADDING - box.y <= cap) {
    return { x: shortest.x, y: shortest.bottom };
  }
  return { x: Math.max(...columns.map((column) => column.x + column.width)) + COLUMN_GAP, y: top };
}

function clearOf(start: Rect, obstacles: readonly Rect[]): Rect {
  let rect = start;
  for (;;) {
    const hit = obstacles.filter((obstacle) => overlaps(rect, obstacle));
    if (hit.length === 0) {
      return rect;
    }
    rect = { ...rect, y: Math.max(...hit.map(bottom)) + CARD_GAP };
  }
}

function grown(
  tree: readonly Tree[],
  boxes: ReadonlyMap<SectionId, Rect>,
  cards: readonly CardPlacement[],
): Map<SectionId, Rect> {
  const sized = new Map<SectionId, Rect>();
  for (const { section } of [...tree].reverse()) {
    const box = boxes.get(section.id);
    if (box === undefined) {
      continue;
    }
    let left = box.x;
    let top = box.y;
    let far = right(box);
    let low = bottom(box);
    for (const card of cards) {
      if (card.section === section.id) {
        left = Math.min(left, card.rect.x - FRAME_PADDING);
        top = Math.min(top, card.rect.y - FRAME_PADDING);
        far = Math.max(far, right(card.rect) + FRAME_PADDING);
        low = Math.max(low, bottom(card.rect) + FRAME_PADDING);
      }
    }
    for (const child of section.children) {
      const rect = sized.get(child.id);
      if (rect !== undefined) {
        left = Math.min(left, rect.x);
        top = Math.min(top, rect.y);
        far = Math.max(far, right(rect) + FRAME_PADDING);
        low = Math.max(low, bottom(rect) + FRAME_PADDING);
      }
    }
    sized.set(section.id, { x: left, y: top, width: far - left, height: low - top });
  }
  return sized;
}

function storedLayout(
  snapshot: BoardSnapshot,
  shown: ReadonlyMap<SectionId, SectionNode>,
  stored: Stored,
  heights: Heights,
): Placed {
  const tree = parentsFirst(snapshot.sections);
  const notes = snapshot.notes;
  const storedRects = notes.flatMap((note) => {
    const at = stored.cards.get(note.id);
    return at === undefined
      ? []
      : [{ ...at, width: CARD_WIDTH, height: heightOf(note.id, heights) }];
  });
  const boxes = new Map<SectionId, Rect>();
  for (const entry of tree) {
    boxes.set(
      entry.section.id,
      stored.frames.get(entry.section.id) ?? newFrame(entry, boxes, storedRects),
    );
  }
  const frames: FramePlacement[] = tree.map(({ section, depth }) => ({
    section,
    depth,
    rect: boxes.get(section.id) as Rect,
  }));
  const cards: CardPlacement[] = [];
  const unplaced: NoteCard[] = [];
  for (const note of notes) {
    const at = stored.cards.get(note.id);
    const rect =
      at === undefined ? null : { ...at, width: CARD_WIDTH, height: heightOf(note.id, heights) };
    const section = sectionShown(note, shown);
    if (rect !== null && sectionUnder(frames, rect) === section) {
      cards.push({ note: note.id, section, rect, stored: at ?? null });
    } else {
      unplaced.push(note);
    }
  }
  for (const note of unplaced.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const section = sectionShown(note, shown);
    const height = heightOf(note.id, heights);
    const start = freePlace(section, height, tree, boxes, cards);
    const ancestors = ancestorsOf(section, tree);
    const obstacles = [
      ...cards.map((card) => card.rect),
      ...tree
        .filter((entry) => !ancestors.has(entry.section.id))
        .map((entry) => boxes.get(entry.section.id) as Rect),
    ];
    const rect = clearOf({ ...start, width: CARD_WIDTH, height }, obstacles);
    cards.push({ note: note.id, section, rect, stored: stored.cards.get(note.id) ?? null });
  }
  const sized = grown(tree, boxes, cards);
  return {
    frames: frames.map((frame) => ({ ...frame, rect: sized.get(frame.section.id) ?? frame.rect })),
    cards,
  };
}

function ancestorsOf(section: SectionId | null, tree: readonly Tree[]): Set<SectionId> {
  const ancestors = new Set<SectionId>();
  let at = section;
  while (at !== null && !ancestors.has(at)) {
    ancestors.add(at);
    at = tree.find((entry) => entry.section.id === at)?.parent ?? null;
  }
  return ancestors;
}

function freePlace(
  section: SectionId | null,
  height: number,
  tree: readonly Tree[],
  boxes: ReadonlyMap<SectionId, Rect>,
  cards: readonly CardPlacement[],
): Point {
  const entry = tree.find((candidate) => candidate.section.id === section);
  const box = section === null ? undefined : boxes.get(section);
  if (entry === undefined || box === undefined) {
    const all = enclosing([...boxes.values(), ...cards.map((card) => card.rect)]);
    return all === null ? BOARD_ORIGIN : { x: right(all) + LOOSE_GAP, y: all.y };
  }
  const siblings = tree
    .filter((other) => other.parent === entry.parent && other !== entry)
    .map((other) => boxes.get(other.section.id) as Rect);
  const inside = entry.section.children.map((child) => boxes.get(child.id) as Rect);
  const members = cards.filter((card) => card.section === section).map((card) => card.rect);
  return inSection(box, siblings, members, inside, height);
}

function innermostAt(frames: readonly FramePlacement[], at: Point): SectionId | null {
  let best: FramePlacement | null = null;
  for (const frame of frames) {
    const { rect } = frame;
    const inside = at.x >= rect.x && at.x <= right(rect) && at.y >= rect.y && at.y <= bottom(rect);
    if (inside && (best === null || area(rect) < area(best.rect))) {
      best = frame;
    }
  }
  return best?.section.id ?? null;
}

export function sectionUnder(frames: readonly FramePlacement[], card: Rect): SectionId | null {
  return innermostAt(frames, centreOf(card));
}

const area = (rect: Rect): number => rect.width * rect.height;

const centreOf = (rect: Rect): Point => ({
  x: rect.x + rect.width / 2,
  y: rect.y + rect.height / 2,
});

export function layout(snapshot: BoardSnapshot, heights: Heights): Layout {
  const shown = shownSections(snapshot.sections);
  const stored = storedOf(snapshot.canvas);
  const placed =
    stored.cards.size === 0 && stored.frames.size === 0
      ? flowLayout(snapshot, notesBySection(snapshot, shown), heights)
      : storedLayout(snapshot, shown, stored, heights);
  return { ...placed, settled: placed.cards.every((card) => heights.has(card.note)) };
}

export function contains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

export function enclosing(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) {
    return null;
  }
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const far = Math.max(...rects.map(right));
  const low = Math.max(...rects.map(bottom));
  return { x: left, y: top, width: far - left, height: low - top };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function boundsOf(placed: Layout): Rect | null {
  return enclosing([
    ...placed.frames.map((frame) => frame.rect),
    ...placed.cards.map((card) => card.rect),
  ]);
}

export type Given = {
  readonly cards: readonly CardPosition[];
  readonly sections: readonly SectionPosition[];
};

export type Arranged = Layout & { readonly given: Given };

export const NOTHING_PINNED: ReadonlySet<NoteId> = new Set();

const ANCHOR_BELOW_TOP = 20;
const TOUCHING = 0.01;
const GRID_CELL = 512;

type Container = SectionId | null;

type Item = {
  readonly id: NoteId | SectionId;
  readonly kind: "card" | "box";
  readonly before: Rect;
  readonly pinned: boolean;
  x: number;
  y: number;
  readonly width: number;
  readonly height: number;
};

type Settled = {
  readonly dx: number;
  readonly dy: number;
  readonly width: number;
  readonly height: number;
};

type Board = {
  readonly tree: readonly Tree[];
  readonly parentOf: ReadonlyMap<SectionId, SectionId | null>;
  readonly sectionOf: ReadonlyMap<NoteId, SectionId | null>;
  readonly boxesIn: ReadonlyMap<Container, readonly SectionId[]>;
  readonly cardsIn: ReadonlyMap<Container, readonly NoteId[]>;
};

function boardOf(snapshot: BoardSnapshot): Board {
  const tree = parentsFirst(snapshot.sections);
  const parentOf = new Map(tree.map((entry) => [entry.section.id, entry.parent]));
  const sectionOf = new Map<NoteId, SectionId | null>();
  const boxesIn = new Map<Container, SectionId[]>();
  const cardsIn = new Map<Container, NoteId[]>();
  for (const entry of tree) {
    pushTo(boxesIn, entry.parent, entry.section.id);
  }
  for (const note of snapshot.notes) {
    const section = note.section !== null && parentOf.has(note.section) ? note.section : LOOSE;
    sectionOf.set(note.id, section);
    pushTo(cardsIn, section, note.id);
  }
  return { tree, parentOf, sectionOf, boxesIn, cardsIn };
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [value]);
  } else {
    list.push(value);
  }
}

function storedBoxes(snapshot: BoardSnapshot, board: Board): Map<SectionId, Rect> {
  const boxes = new Map<SectionId, Rect>();
  for (const frame of snapshot.canvas.sections) {
    if (board.parentOf.has(frame.section) && frame.w >= 0 && frame.h >= 0) {
      boxes.set(frame.section, { x: frame.x, y: frame.y, width: frame.w, height: frame.h });
    }
  }
  return boxes;
}

function innermostBox(boxes: ReadonlyMap<SectionId, Rect>, at: Point): SectionId | null {
  let best: SectionId | null = null;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const [section, rect] of boxes) {
    const inside = at.x >= rect.x && at.x <= right(rect) && at.y >= rect.y && at.y <= bottom(rect);
    if (inside && area(rect) < bestArea) {
      best = section;
      bestArea = area(rect);
    }
  }
  return best;
}

function placeHolds(
  stored: StoredCard,
  section: SectionId | null,
  boxes: ReadonlyMap<SectionId, Rect>,
): boolean {
  switch (stored.section.type) {
    case "section":
      return stored.section.id === section;
    case "loose":
      return section === LOOSE;
    case "unrecorded":
      return (
        innermostBox(boxes, { x: stored.x + CARD_WIDTH / 2, y: stored.y + ANCHOR_BELOW_TOP }) ===
        section
      );
    default:
      return unreachable(stored.section);
  }
}

function newBox(
  entry: Tree,
  boxes: ReadonlyMap<SectionId, Rect>,
  cards: ReadonlyMap<NoteId, Rect>,
  board: Board,
): Rect {
  const size = { width: CARD_WIDTH + 2 * FRAME_PADDING, height: FRAME_MIN_HEIGHT };
  const parent = entry.parent === null ? undefined : boxes.get(entry.parent);
  if (parent === undefined) {
    const taken = [
      ...[...boxes]
        .filter(([section]) => board.parentOf.get(section) === null)
        .map(([, box]) => box),
      ...[...cards].filter(([note]) => board.sectionOf.get(note) === LOOSE).map(([, card]) => card),
    ];
    const x = taken.length === 0 ? BOARD_ORIGIN.x : Math.max(...taken.map(right)) + FRAME_GAP;
    return { x, y: BOARD_ORIGIN.y, ...size };
  }
  const within = contentOf(entry.parent, boxes, cards, board);
  const y = Math.max(parent.y + FRAME_PADDING, ...within.map((rect) => bottom(rect) + CARD_GAP));
  return { x: parent.x + FRAME_PADDING, y, ...size };
}

function contentOf(
  section: SectionId | null,
  boxes: ReadonlyMap<SectionId, Rect>,
  cards: ReadonlyMap<NoteId, Rect>,
  board: Board,
): Rect[] {
  const rects: Rect[] = [];
  for (const child of board.boxesIn.get(section) ?? []) {
    const box = boxes.get(child);
    if (box !== undefined) {
      rects.push(box);
    }
  }
  for (const note of board.cardsIn.get(section) ?? []) {
    const card = cards.get(note);
    if (card !== undefined) {
      rects.push(card);
    }
  }
  return rects;
}

function columnPlace(
  section: SectionId,
  height: number,
  boxes: ReadonlyMap<SectionId, Rect>,
  cards: ReadonlyMap<NoteId, Rect>,
  board: Board,
): Point {
  const box = boxes.get(section) as Rect;
  const parent = board.parentOf.get(section) ?? null;
  const siblings = (board.boxesIn.get(parent) ?? []).filter((other) => other !== section);
  const cap = Math.max(COLUMN_CAP, ...siblings.map((other) => (boxes.get(other) as Rect).height));
  const top = Math.max(
    box.y + FRAME_PADDING,
    ...(board.boxesIn.get(section) ?? []).map(
      (child) => bottom(boxes.get(child) as Rect) + CARD_GAP,
    ),
  );
  const columns: Column[] = [];
  for (const note of board.cardsIn.get(section) ?? []) {
    const card = cards.get(note);
    if (card === undefined) {
      continue;
    }
    const end = bottom(card) + CARD_GAP;
    const column = columns.find((entry) => sharesColumn(entry, card));
    if (column === undefined) {
      columns.push({ x: card.x, width: card.width, bottom: Math.max(end, top) });
    } else {
      column.bottom = Math.max(column.bottom, end);
    }
  }
  if (columns.length === 0) {
    return { x: box.x + FRAME_PADDING, y: top };
  }
  const shortest = columns.reduce((a, b) => (b.bottom < a.bottom ? b : a));
  if (shortest.bottom + height + FRAME_PADDING - box.y <= cap) {
    return { x: shortest.x, y: shortest.bottom };
  }
  return { x: Math.max(...columns.map((column) => column.x + column.width)) + COLUMN_GAP, y: top };
}

type Extent = { far: number; high: number };

function loosePlace(extent: Extent): Point {
  return extent.far === Number.NEGATIVE_INFINITY
    ? BOARD_ORIGIN
    : { x: extent.far + LOOSE_GAP, y: extent.high };
}

function widen(extent: Extent, rect: Rect): void {
  extent.far = Math.max(extent.far, right(rect));
  extent.high = Math.min(extent.high, rect.y);
}

const hits = (a: Rect, b: Rect): boolean =>
  a.x < right(b) - TOUCHING &&
  b.x < right(a) - TOUCHING &&
  a.y < bottom(b) - TOUCHING &&
  b.y < bottom(a) - TOUCHING;

class Settling {
  private readonly cells = new Map<string, Item[]>();
  private readonly order = new Map<Item, number>();

  firstHit(item: Rect): Item | null {
    let first: Item | null = null;
    let firstAt = Number.POSITIVE_INFINITY;
    for (const key of cellsOf(item)) {
      for (const other of this.cells.get(key) ?? []) {
        const at = this.order.get(other) as number;
        if (at < firstAt && hits(item, other)) {
          first = other;
          firstAt = at;
        }
      }
    }
    return first;
  }

  add(item: Item): void {
    this.order.set(item, this.order.size);
    for (const key of cellsOf(item)) {
      pushTo(this.cells, key, item);
    }
  }
}

function* cellsOf(rect: Rect): Generator<string> {
  for (
    let column = Math.floor(rect.x / GRID_CELL);
    column <= Math.floor(right(rect) / GRID_CELL);
    column += 1
  ) {
    for (
      let row = Math.floor(rect.y / GRID_CELL);
      row <= Math.floor(bottom(rect) / GRID_CELL);
      row += 1
    ) {
      yield `${column},${row}`;
    }
  }
}

const settleOrder = (a: Item, b: Item): number =>
  Number(b.pinned) - Number(a.pinned) ||
  a.before.y - b.before.y ||
  a.before.x - b.before.x ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function settleFree(items: readonly Item[]): void {
  const settled = new Settling();
  for (const item of [...items].sort(settleOrder)) {
    for (let hit = settled.firstHit(item); hit !== null; hit = settled.firstHit(item)) {
      if (right(hit.before) <= item.before.x + TOUCHING) {
        item.x = right(hit) + COLUMN_GAP;
      } else {
        item.y = bottom(hit) + CARD_GAP;
      }
    }
    settled.add(item);
  }
}

function grownBox(origin: Rect, items: readonly Item[]): Settled {
  let left = 0;
  let top = 0;
  let far = origin.width;
  let low = origin.height;
  for (const item of items) {
    const pad = item.kind === "card" ? FRAME_PADDING : 0;
    left = Math.min(left, item.x - pad);
    top = Math.min(top, item.y - pad);
    far = Math.max(far, right(item) + FRAME_PADDING);
    low = Math.max(low, bottom(item) + FRAME_PADDING);
  }
  return { dx: left, dy: top, width: far - left, height: low - top };
}

function settleAll(
  board: Board,
  boxes: ReadonlyMap<SectionId, Rect>,
  cards: ReadonlyMap<NoteId, Rect>,
  pinned: ReadonlySet<NoteId>,
): Map<NoteId | SectionId, Item> {
  const local = new Map<NoteId | SectionId, Item>();
  const sizes = new Map<SectionId, Settled>();
  const settle = (container: Container): void => {
    const origin =
      container === null ? { x: 0, y: 0, width: 0, height: 0 } : (boxes.get(container) as Rect);
    const items: Item[] = [];
    for (const child of board.boxesIn.get(container) ?? []) {
      settle(child);
      const box = boxes.get(child) as Rect;
      const size = sizes.get(child) as Settled;
      const x = box.x - origin.x + size.dx;
      const y = box.y - origin.y + size.dy;
      items.push({
        id: child,
        kind: "box",
        before: { x, y, width: box.width, height: box.height },
        pinned: false,
        x,
        y,
        width: size.width,
        height: size.height,
      });
    }
    for (const note of board.cardsIn.get(container) ?? []) {
      const card = cards.get(note) as Rect;
      const x = card.x - origin.x;
      const y = card.y - origin.y;
      items.push({
        id: note,
        kind: "card",
        before: { x, y, width: card.width, height: card.height },
        pinned: pinned.has(note),
        x,
        y,
        width: card.width,
        height: card.height,
      });
    }
    settleFree(items);
    for (const item of items) {
      local.set(item.id, item);
    }
    if (container === null) {
      return;
    }
    const size = grownBox(origin, items);
    sizes.set(container, size);
    for (const item of items) {
      item.x -= size.dx;
      item.y -= size.dy;
    }
  };
  settle(LOOSE);
  return local;
}

export function arrange(
  snapshot: BoardSnapshot,
  heights: Heights,
  pinned: ReadonlySet<NoteId> = NOTHING_PINNED,
): Arranged {
  const board = boardOf(snapshot);
  const boxes = storedBoxes(snapshot, board);
  const storedCards = new Map(snapshot.canvas.cards.map((card) => [card.note, card]));
  const cards = new Map<NoteId, Rect>();
  const given = { cards: [] as CardPosition[], sections: [] as SectionPosition[] };
  for (const note of snapshot.notes) {
    const stored = storedCards.get(note.id);
    const section = board.sectionOf.get(note.id) ?? LOOSE;
    if (stored !== undefined && placeHolds(stored, section, boxes)) {
      cards.set(note.id, {
        x: stored.x,
        y: stored.y,
        width: CARD_WIDTH,
        height: heightOf(note.id, heights),
      });
    }
  }
  for (const entry of board.tree) {
    if (!boxes.has(entry.section.id)) {
      const box = newBox(entry, boxes, cards, board);
      boxes.set(entry.section.id, box);
      given.sections.push({
        section: entry.section.id,
        from: null,
        to: { x: box.x, y: box.y, w: box.width, h: box.height },
      });
    }
  }
  const extent: Extent = { far: Number.NEGATIVE_INFINITY, high: Number.POSITIVE_INFINITY };
  for (const rect of [...boxes.values(), ...cards.values()]) {
    widen(extent, rect);
  }
  for (const note of snapshot.notes) {
    if (cards.has(note.id)) {
      continue;
    }
    const section = board.sectionOf.get(note.id) ?? LOOSE;
    const height = heightOf(note.id, heights);
    const at =
      section === LOOSE ? loosePlace(extent) : columnPlace(section, height, boxes, cards, board);
    const rect = { ...at, width: CARD_WIDTH, height };
    cards.set(note.id, rect);
    widen(extent, rect);
    const stored = storedCards.get(note.id);
    given.cards.push({
      note: note.id,
      from: stored === undefined ? null : { x: stored.x, y: stored.y, section: stored.section },
      to: {
        x: at.x,
        y: at.y,
        section: section === LOOSE ? { type: "loose" } : { type: "section", id: section },
      },
    });
  }
  const local = settleAll(board, boxes, cards, pinned);
  const frames: FramePlacement[] = [];
  const placedCards: CardPlacement[] = [];
  const absolute = new Map<Container, Point>([[LOOSE, { x: 0, y: 0 }]]);
  for (const entry of board.tree) {
    const origin = absolute.get(entry.parent) as Point;
    const item = local.get(entry.section.id) as Item;
    const rect = {
      x: origin.x + item.x,
      y: origin.y + item.y,
      width: item.width,
      height: item.height,
    };
    absolute.set(entry.section.id, rect);
    frames.push({ section: entry.section, depth: entry.depth, rect });
  }
  for (const note of snapshot.notes) {
    const section = board.sectionOf.get(note.id) ?? LOOSE;
    const origin = absolute.get(section) as Point;
    const item = local.get(note.id) as Item;
    const stored = storedCards.get(note.id);
    placedCards.push({
      note: note.id,
      section,
      rect: { x: origin.x + item.x, y: origin.y + item.y, width: item.width, height: item.height },
      stored: stored === undefined ? null : { x: stored.x, y: stored.y },
    });
  }
  return {
    frames,
    cards: placedCards,
    settled: snapshot.notes.every((note) => heights.has(note.id)),
    given,
  };
}
