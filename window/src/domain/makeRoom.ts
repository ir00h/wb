import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { CardPosition } from "../bindings/CardPosition";
import type { NoteId } from "../bindings/NoteId";
import type { SectionId } from "../bindings/SectionId";
import type { SectionNode } from "../bindings/SectionNode";
import type { SectionPosition } from "../bindings/SectionPosition";
import type { StoredCard } from "../bindings/StoredCard";
import { unreachable } from "./exhaustive";
import { bottom, enclosing, type Rect, right } from "./geometry";
import {
  type CardPlacement,
  type FramePlacement,
  type Heights,
  type Layout,
  type LayoutEngine,
  NOTHING_HELD,
} from "./layout";

export const CARD_WIDTH = 236;
export const ESTIMATED_CARD_HEIGHT = 96;
export const FRAME_PADDING = 20;
export const COLUMN_GAP = 20;
export const CARD_GAP = 12;
export const FRAME_GAP = 48;

export const FRAME_MIN_HEIGHT = 120;
export const BOARD_ORIGIN = { x: 40, y: 44 } as const;
export const COLUMN_CAP = 800;
export const SAME_COLUMN_SHARE = 0.4;
export const LOOSE_GAP = 140;

type Point = { readonly x: number; readonly y: number };

const LOOSE = null;

function heightOf(note: NoteId, heights: Heights): number {
  return heights.get(note) ?? ESTIMATED_CARD_HEIGHT;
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

function sharesColumn(a: Column, b: Rect): boolean {
  const overlap = Math.min(a.x + a.width, right(b)) - Math.max(a.x, b.x);
  return overlap > Math.min(a.width, b.width) * SAME_COLUMN_SHARE;
}

type Column = { readonly x: number; readonly width: number; bottom: number };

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
  width: number;
  height: number;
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

class LoosePlaces {
  private column: { readonly x: number; readonly top: number; next: number } | null = null;

  constructor(private readonly extent: Extent) {}

  next(height: number): Point {
    const column = this.column;
    if (column === null) {
      const start =
        this.extent.far === Number.NEGATIVE_INFINITY
          ? BOARD_ORIGIN
          : { x: this.extent.far + LOOSE_GAP, y: this.extent.high };
      this.column = { x: start.x, top: start.y, next: start.y };
    } else if (column.next > column.top && column.next + height - column.top > COLUMN_CAP) {
      this.column = { x: column.x + CARD_WIDTH + COLUMN_GAP, top: column.top, next: column.top };
    }
    const now = this.column as { x: number; next: number };
    const at = { x: now.x, y: now.next };
    now.next = at.y + height + CARD_GAP;
    return at;
  }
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

type Trace = { readonly of: Item; readonly rect: Rect };

class Settling {
  private readonly cells = new Map<string, Trace[]>();
  private readonly order = new Map<Item, number>();

  firstHit(item: Rect): Item | null {
    let first: Item | null = null;
    let firstAt = Number.POSITIVE_INFINITY;
    for (const key of cellsOf(item)) {
      for (const trace of this.cells.get(key) ?? []) {
        const at = this.order.get(trace.of) as number;
        if (at < firstAt && hits(item, trace.rect)) {
          first = trace.of;
          firstAt = at;
        }
      }
    }
    return first;
  }

  remove(item: Item): void {
    this.order.delete(item);
    for (const [key, traces] of this.cells) {
      this.cells.set(
        key,
        traces.filter((trace) => trace.of !== item),
      );
    }
  }

  add(item: Item, path: readonly Rect[]): void {
    this.order.set(item, this.order.size);
    for (const rect of [rectOf(item), ...path]) {
      const trace = { of: item, rect };
      for (const key of cellsOf(rect)) {
        pushTo(this.cells, key, trace);
      }
    }
  }
}

const rectOf = (item: Item): Rect => ({
  x: item.x,
  y: item.y,
  width: item.width,
  height: item.height,
});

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

const NO_SHIFT: Point = { x: 0, y: 0 };

const settleOrder = (a: Item, b: Item): number =>
  Number(b.pinned) - Number(a.pinned) ||
  a.before.y - b.before.y ||
  a.before.x - b.before.x ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function asideOf(item: Item, held: Item): Point | null {
  if (right(item.before) <= held.before.x + TOUCHING) {
    return { x: held.x - COLUMN_GAP - item.width, y: item.y };
  }
  if (bottom(item.before) <= held.before.y + TOUCHING) {
    return { x: item.x, y: held.y - CARD_GAP - item.height };
  }
  return null;
}

function stepsAside(item: Item, held: Item, settled: Settling): boolean {
  const aside = asideOf(item, held);
  if (
    aside === null ||
    settled.firstHit({ ...aside, width: item.width, height: item.height }) !== null
  ) {
    return false;
  }
  item.x = aside.x;
  item.y = aside.y;
  return true;
}

type BoxMover = {
  readonly shiftOf: (box: Item) => Point;
  readonly shiftTo: (box: Item, shift: Point) => void;
};

type Way = { readonly box: Item; readonly by: Point; readonly far: number };

function waysApart(box: Item, other: Item): Way[] {
  if (box.kind !== "box") {
    return [];
  }
  return [
    { x: other.x - COLUMN_GAP - right(box), y: 0 },
    { x: right(other) + COLUMN_GAP - box.x, y: 0 },
    { x: 0, y: other.y - CARD_GAP - bottom(box) },
    { x: 0, y: bottom(other) + CARD_GAP - box.y },
  ].map((by) => ({ box, by, far: Math.abs(by.x) + Math.abs(by.y) }));
}

function makesWay(item: Item, hit: Item, settled: Settling, boxes: BoxMover): boolean {
  const ways = [...waysApart(hit, item), ...waysApart(item, hit)].sort((a, b) => a.far - b.far);
  for (const { box, by } of ways) {
    const was = boxes.shiftOf(box);
    settled.remove(box);
    boxes.shiftTo(box, { x: was.x + by.x, y: was.y + by.y });
    const clear = !hits(item, hit) && settled.firstHit(box) === null;
    if (!clear) {
      boxes.shiftTo(box, was);
    }
    if (box === hit) {
      settled.add(hit, []);
    }
    if (clear) {
      return true;
    }
  }
  return false;
}

function settleFree(items: readonly Item[], boxes: BoxMover): void {
  const settled = new Settling();
  for (const item of [...items].sort(settleOrder)) {
    const path: Rect[] = [];
    for (let hit = settled.firstHit(item); hit !== null; hit = settled.firstHit(item)) {
      if (item.pinned && hit.pinned && makesWay(item, hit, settled, boxes)) {
        continue;
      }
      if (hit.pinned && stepsAside(item, hit, settled)) {
        path.length = 0;
        continue;
      }
      if (right(hit.before) <= item.before.x + TOUCHING) {
        item.x = right(hit) + COLUMN_GAP;
        path.length = 0;
      } else {
        const from = rectOf(item);
        item.y = bottom(hit) + CARD_GAP;
        path.push(enclosing([from, item]) as Rect);
      }
    }
    settled.add(item, path);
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
  const holding = new Set<SectionId>();
  const shifts = new Map<SectionId, Point>();
  const settle = (container: Container, moved: Point = NO_SHIFT): void => {
    const origin =
      container === null ? { x: 0, y: 0, width: 0, height: 0 } : (boxes.get(container) as Rect);
    const mover: BoxMover = {
      shiftOf: (box) => shifts.get(box.id as SectionId) ?? NO_SHIFT,
      shiftTo: (box, shift) => {
        const section = box.id as SectionId;
        shifts.set(section, shift);
        settle(section, { x: moved.x + shift.x, y: moved.y + shift.y });
        const size = sizes.get(section) as Settled;
        box.x = box.before.x + shift.x + size.dx;
        box.y = box.before.y + shift.y + size.dy;
        box.width = size.width;
        box.height = size.height;
      },
    };
    const items: Item[] = [];
    for (const child of board.boxesIn.get(container) ?? []) {
      shifts.delete(child);
      settle(child, moved);
      const box = boxes.get(child) as Rect;
      const size = sizes.get(child) as Settled;
      const stored = {
        x: box.x - origin.x,
        y: box.y - origin.y,
        width: box.width,
        height: box.height,
      };
      items.push({
        id: child,
        kind: "box",
        before: stored,
        pinned: holding.has(child),
        x: stored.x + size.dx,
        y: stored.y + size.dy,
        width: size.width,
        height: size.height,
      });
    }
    for (const note of board.cardsIn.get(container) ?? []) {
      const card = cards.get(note) as Rect;
      const stays = pinned.has(note) ? moved : NO_SHIFT;
      const x = card.x - origin.x - stays.x;
      const y = card.y - origin.y - stays.y;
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
    settleFree(items, mover);
    for (const item of items) {
      local.set(item.id, item);
    }
    if (container === null) {
      return;
    }
    const size = grownBox(origin, items);
    sizes.set(container, size);
    if (items.some((item) => item.pinned)) {
      holding.add(container);
    }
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
  pinned: ReadonlySet<NoteId> = NOTHING_HELD,
): Layout {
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
  const loose = new LoosePlaces(extent);
  for (const note of snapshot.notes) {
    if (cards.has(note.id)) {
      continue;
    }
    const section = board.sectionOf.get(note.id) ?? LOOSE;
    const height = heightOf(note.id, heights);
    const at =
      section === LOOSE ? loose.next(height) : columnPlace(section, height, boxes, cards, board);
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

export const makeRoom: LayoutEngine = { arrange, sectionUnder };
