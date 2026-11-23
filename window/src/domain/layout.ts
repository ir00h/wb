import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { Canvas } from "../bindings/Canvas";
import type { NoteCard } from "../bindings/NoteCard";
import type { NoteId } from "../bindings/NoteId";
import type { SectionId } from "../bindings/SectionId";
import type { SectionNode } from "../bindings/SectionNode";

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
