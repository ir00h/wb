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

type Plan = {
  readonly heights: Heights;
  readonly stored: Stored;
  readonly flowing: ReadonlyMap<SectionId, readonly NoteCard[]>;
  readonly kept: ReadonlyMap<SectionId, readonly NoteCard[]>;
};

type Placed = { readonly frames: FramePlacement[]; readonly cards: CardPlacement[] };

type Columns = { readonly right: number; readonly bottom: number };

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

function keptRect(note: NoteCard, plan: Plan): Rect {
  const at = plan.stored.cards.get(note.id) ?? BOARD_ORIGIN;
  return { ...at, width: CARD_WIDTH, height: heightOf(note.id, plan.heights) };
}

function flowColumns(
  notes: readonly NoteCard[],
  section: SectionId | null,
  origin: Point,
  plan: Plan,
  placed: Placed,
): Columns {
  if (notes.length === 0) {
    return { right: origin.x, bottom: origin.y };
  }
  let x = origin.x;
  let y = origin.y;
  let bottom = origin.y;
  for (const note of notes) {
    const height = heightOf(note.id, plan.heights);
    if (y > origin.y && y + height - origin.y > COLUMN_LIMIT) {
      x += CARD_WIDTH + COLUMN_GAP;
      y = origin.y;
    }
    placed.cards.push({
      note: note.id,
      section,
      rect: { x, y, width: CARD_WIDTH, height },
      stored: plan.stored.cards.get(note.id) ?? null,
    });
    y += height + CARD_GAP;
    bottom = Math.max(bottom, y - CARD_GAP);
  }
  return { right: x + CARD_WIDTH, bottom };
}

function placeKept(
  notes: readonly NoteCard[],
  section: SectionId | null,
  plan: Plan,
  placed: Placed,
): Rect | null {
  const rects = notes.map((note) => {
    const rect = keptRect(note, plan);
    placed.cards.push({ note: note.id, section, rect, stored: { x: rect.x, y: rect.y } });
    return rect;
  });
  return enclosing(rects);
}

function placeFrame(
  section: SectionNode,
  depth: number,
  origin: Point,
  plan: Plan,
  placed: Placed,
): Rect {
  const index = placed.frames.length;
  const anchor = plan.stored.frames.get(section.id);
  const start = anchor ?? origin;
  const inside = { x: start.x + FRAME_PADDING, y: start.y + FRAME_PADDING };
  const columns = flowColumns(plan.flowing.get(section.id) ?? [], section.id, inside, plan, placed);
  let right = columns.right;
  let bottom = columns.bottom;
  let childX = columns.right === inside.x ? inside.x : columns.right + COLUMN_GAP;
  for (const child of section.children) {
    const rect = placeFrame(child, depth + 1, { x: childX, y: start.y }, plan, placed);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
    childX = rect.x + rect.width + COLUMN_GAP;
  }
  const kept = placeKept(plan.kept.get(section.id) ?? [], section.id, plan, placed);
  const left = Math.min(start.x, (kept?.x ?? Infinity) - FRAME_PADDING);
  const top = Math.min(start.y, (kept?.y ?? Infinity) - FRAME_PADDING);
  if (kept !== null) {
    right = Math.max(right, kept.x + kept.width);
    bottom = Math.max(bottom, kept.y + kept.height);
  }
  const rect = {
    x: left,
    y: top,
    width:
      Math.max(
        right + FRAME_PADDING,
        inside.x + CARD_WIDTH + FRAME_PADDING,
        start.x + (anchor?.width ?? 0),
      ) - left,
    height:
      Math.max(
        bottom + FRAME_PADDING,
        start.y + FRAME_MIN_HEIGHT,
        start.y + (anchor?.height ?? 0),
      ) - top,
  };
  placed.frames.splice(index, 0, { section, depth, rect });
  return rect;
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

function listed<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [value]);
  } else {
    list.push(value);
  }
}

const LOOSE = null;

function sectionShown(
  note: NoteCard,
  shown: ReadonlyMap<SectionId, SectionNode>,
): SectionId | null {
  return note.section !== null && shown.has(note.section) ? note.section : LOOSE;
}

function letsCardsKeepTheirPlace(
  snapshot: BoardSnapshot,
  shown: ReadonlyMap<SectionId, SectionNode>,
): (section: SectionId | null) => boolean {
  const ordered = new Set(
    snapshot.notes
      .filter((note) => note.order !== undefined && note.order !== null)
      .map((note) => sectionShown(note, shown)),
  );
  return (section) =>
    !ordered.has(section) && (section === LOOSE || shown.get(section)?.freeCards !== false);
}

function placeAll(
  snapshot: BoardSnapshot,
  shown: ReadonlyMap<SectionId, SectionNode>,
  keep: ReadonlySet<NoteId>,
  heights: Heights,
  stored: Stored,
): Placed {
  const flowing = new Map<SectionId, NoteCard[]>();
  const kept = new Map<SectionId, NoteCard[]>();
  const loose: NoteCard[] = [];
  const looseKept: NoteCard[] = [];
  for (const note of snapshot.notes) {
    const section = sectionShown(note, shown);
    const keeps = keep.has(note.id);
    if (section === LOOSE) {
      (keeps ? looseKept : loose).push(note);
    } else {
      listed(keeps ? kept : flowing, section, note);
    }
  }
  const plan: Plan = { heights, stored, flowing, kept };
  const placed: Placed = { frames: [], cards: [] };
  const anchored = snapshot.sections.filter((section) => stored.frames.has(section.id));
  let x: number = BOARD_ORIGIN.x;
  for (const section of anchored) {
    const rect = placeFrame(section, 0, BOARD_ORIGIN, plan, placed);
    x = Math.max(x, rect.x + rect.width + FRAME_GAP);
  }
  for (const section of snapshot.sections.filter((entry) => !stored.frames.has(entry.id))) {
    const rect = placeFrame(section, 0, { x, y: BOARD_ORIGIN.y }, plan, placed);
    x = rect.x + rect.width + FRAME_GAP;
  }
  flowColumns(loose, LOOSE, { x, y: BOARD_ORIGIN.y }, plan, placed);
  placeKept(looseKept, LOOSE, plan, placed);
  return placed;
}

function innermostAt(frames: readonly FramePlacement[], at: Point): SectionId | null {
  let best: FramePlacement | null = null;
  for (const frame of frames) {
    const { rect } = frame;
    const inside =
      at.x >= rect.x &&
      at.x <= rect.x + rect.width &&
      at.y >= rect.y &&
      at.y <= rect.y + rect.height;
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
  const free = letsCardsKeepTheirPlace(snapshot, shown);
  let keep = new Set(
    snapshot.notes
      .filter((note) => stored.cards.has(note.id) && free(sectionShown(note, shown)))
      .map((note) => note.id),
  );
  for (;;) {
    const placed = placeAll(snapshot, shown, keep, heights, stored);
    const stays = new Set(
      placed.cards
        .filter(
          (card) => keep.has(card.note) && sectionUnder(placed.frames, card.rect) === card.section,
        )
        .map((card) => card.note),
    );
    if (stays.size === keep.size) {
      return { ...placed, settled: placed.cards.every((card) => heights.has(card.note)) };
    }
    keep = stays;
  }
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
  const right = Math.max(...rects.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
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
