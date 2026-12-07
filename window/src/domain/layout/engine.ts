import type { CardHeights, Rect } from "../geometry";
import { CARD_WIDTH, cardWidth, GAP, PAD, SECTION_HEADER, SECTION_LABEL } from "../geometry";
import type { Intent, Size } from "../intent";
import { byPlace, byStackPlace } from "../order";
import type { Board, Card, Section } from "../types";

export const ESTIMATED_CARD_HEIGHT = 120;
export const ARRANGE_GAP = { x: PAD, y: GAP + SECTION_LABEL } as const;
export const MIN_TIDY_WIDTH = 2 * PAD + CARD_WIDTH;
export const MIN_TIDY_HEIGHT = 120;
export const MIN_SECTION_SIZE = { w: 200, h: 120 } as const;
export const titleWidth = (name: string): number => Math.ceil(name.length * 9) + 24;

export const widthForColumns = (columns: number): number =>
  2 * PAD + columns * CARD_WIDTH + (columns - 1) * GAP;

export interface LayoutInput {
  board: Pick<Board, "cards" | "sections">;
  intentOf: (section: string) => Intent;
  root: Intent;
  heights: CardHeights;
  laidOut?: (id: string) => number | undefined;
  frozen?: ReadonlySet<string>;
  tidy?: ReadonlyMap<string | null, Partial<Intent>>;
  openStacks?: (section: string | null, stack: string) => boolean;
  listed?: readonly string[];
}

export interface Placed {
  cards: Record<string, { x: number; y: number }>;
  sections: Record<string, Rect>;
}

interface Item {
  kind: "section" | "card" | "stack";
  id: string;
  cards?: string[];
  ox: number;
  oy: number;
  ow: number;
  oh: number;
  x: number;
  y: number;
  w: number;
  h: number;
  pile?: boolean;
}

interface CardItem extends Item {
  kind: "card" | "stack";
  lead: Card;
}

const overlap = (a1: number, a2: number, b1: number, b2: number): number =>
  Math.min(a2, b2) - Math.max(a1, b1);
const labelOf = (card: Pick<Card, "title" | "body">): string =>
  (card.title || card.body).trim().toLowerCase();
const clamp = (value: number, size: Size | undefined): number =>
  Math.min(size?.max ?? Infinity, Math.max(size?.min ?? 0, value));

export function layout(input: LayoutInput): Placed {
  const { board, heights } = input;
  const laidOut = input.laidOut ?? (() => undefined);
  const frozen = input.frozen ?? new Set<string>();
  const sections = board.sections;

  const childSections = new Map<string | null, [string, Section][]>();
  const childCards = new Map<string | null, [string, Card][]>();
  const parentOf = (id: string): string | null => {
    const parent = sections[id]?.parent;
    if (!parent || parent === id || !sections[parent]) return null;
    for (
      let at: string | undefined = parent, guard = 0;
      at && guard < 32;
      at = sections[at]?.parent, guard++
    )
      if (at === id) return null;
    return parent;
  };
  for (const entry of Object.entries(sections)) push(childSections, parentOf(entry[0]), entry);
  for (const entry of Object.entries(board.cards)) {
    const card = entry[1];
    if (card.deleted) continue;
    const section = card.section && sections[card.section] ? card.section : null;
    push(childCards, section, entry);
  }
  const listed = new Map((input.listed ?? []).map((id, index) => [id, index]));

  const localSection = new Map<string, { x: number; y: number; w: number; h: number }>();
  const localCard = new Map<string, { x: number; y: number }>();

  const cardHeight = (id: string) => heights(id);
  const laidHeight = (id: string) => laidOut(id) ?? Math.min(heights(id), ESTIMATED_CARD_HEIGHT);

  function cardItems(container: string | null, origin: { x: number; y: number }): CardItem[] {
    const entries = childCards.get(container) ?? [];
    const stacks = new Map<string, [string, Card][]>();
    const items: CardItem[] = [];
    for (const entry of entries) {
      const [id, card] = entry;
      const stack = card.stack;
      if (stack) push(stacks, stack, entry);
      else {
        items.push({
          kind: "card",
          id,
          lead: card,
          ox: card.x - origin.x,
          oy: card.y - origin.y,
          ow: cardWidth(card),
          oh: laidHeight(id),
          x: 0,
          y: 0,
          w: cardWidth(card),
          h: cardHeight(id),
        });
      }
    }
    for (const [name, members] of stacks) {
      members.sort(([, a], [, b]) => byStackPlace(a, b));
      const [first] = members;
      const top = anchorOf(members.map(([, card]) => card));
      if (!first || !top) continue;
      const cards = members.map(([id]) => id);
      const open = input.openStacks?.(container, name) ?? true;
      const w = Math.max(...members.map(([, card]) => cardWidth(card)));
      const counted = open ? cards : cards.slice(0, 1);
      const sum = (h: (id: string) => number) =>
        counted.reduce((total, id) => total + h(id), 0) + GAP * (counted.length - 1);
      items.push({
        kind: "stack",
        id: `${container ?? ""}/${name}`,
        lead: first[1],
        cards: open ? cards : [...cards],
        ox: top.x - origin.x,
        oy: top.y - origin.y,
        ow: w,
        oh: sum(laidHeight),
        x: 0,
        y: 0,
        w,
        h: sum(cardHeight),
        ...(open ? {} : { pile: true }),
      });
    }
    return items;
  }

  function putCards(item: Item): void {
    if (item.kind === "card") {
      localCard.set(item.id, { x: item.x, y: item.y });
      return;
    }
    let y = item.y;
    for (const id of item.cards ?? []) {
      localCard.set(id, { x: item.x, y });
      if (!item.pile) y += cardHeight(id) + GAP;
    }
  }

  function sectionItems(
    container: string | null,
    origin: { x: number; y: number },
    natural: boolean,
  ): Item[] {
    return (childSections.get(container) ?? []).map(([id, s]) => {
      const size = measure(id, s, natural);
      return {
        kind: "section" as const,
        id,
        ox: s.x - origin.x,
        oy: s.y - origin.y,
        ow: s.w,
        oh: s.h,
        x: 0,
        y: 0,
        w: size.w,
        h: size.h,
      };
    });
  }

  function measure(id: string, section: Section, natural: boolean): { w: number; h: number } {
    const tidy = input.tidy?.get(id) ?? input.tidy?.get(null);
    const intent: Intent = tidy ? { ...input.intentOf(id), ...tidy } : input.intentOf(id);
    const origin = { x: section.x, y: section.y };
    const arranged = intent.arrange !== "free";
    const cards = cardItems(id, origin);
    const ordered = cards.some((item) => item.kind === "card" && item.lead.order !== undefined);
    const mode: "flow" | "pack" | "free" =
      tidy ||
      intent.cardColumns ||
      intent.cardOrder !== "manual" ||
      ordered ||
      intent.height?.max !== undefined
        ? "flow"
        : intent.view !== "cards"
          ? "pack"
          : "free";
    const children = sectionItems(id, origin, arranged && intent.align === "stretch");

    let contentRight = PAD;
    let contentBottom = SECTION_HEADER;
    let sectionsBottom = SECTION_HEADER;
    if (arranged && children.length) {
      const block = arrange(children, intent, { x: PAD, y: SECTION_HEADER + SECTION_LABEL });
      sectionsBottom = block.bottom + GAP;
      contentRight = Math.max(contentRight, block.right);
    } else if (children.length) {
      const free = mode === "free" ? [...children, ...cards] : children;
      settleFree(free);
      for (const child of children)
        sectionsBottom = Math.max(sectionsBottom, child.y + child.h + GAP);
    }
    for (const child of children) {
      localSection.set(child.id, { x: child.x, y: child.y, w: child.w, h: child.h });
      contentRight = Math.max(contentRight, child.x + child.w);
      contentBottom = Math.max(contentBottom, child.y + child.h + GAP);
    }

    const width = intent.width;
    if (mode === "flow") {
      const room =
        width?.size !== undefined && typeof width.size === "number"
          ? width.size
          : clamp(section.w, width);
      let columns =
        intent.cardColumns || Math.max(1, Math.floor((room - 2 * PAD + GAP) / (CARD_WIDTH + GAP)));
      if (width?.max !== undefined)
        columns = Math.min(
          columns,
          Math.max(1, Math.floor((width.max - 2 * PAD + GAP) / (CARD_WIDTH + GAP))),
        );
      const order = sortCards(cards, intent, ordered);
      let filled = flow(order, columns, sectionsBottom, order.sorted);
      const maxHeight = intent.height?.max;
      const widest =
        width?.max !== undefined
          ? Math.max(1, Math.floor((width.max - 2 * PAD + GAP) / (CARD_WIDTH + GAP)))
          : 24;
      while (
        maxHeight !== undefined &&
        sectionsBottom + filled - GAP + PAD > maxHeight &&
        columns < Math.min(widest, cards.length)
      )
        filled = flow(order, ++columns, sectionsBottom, order.sorted);
      contentBottom = Math.max(contentBottom, sectionsBottom + filled);
    } else if (mode === "pack") {
      contentBottom = Math.max(contentBottom, pack(cards, children));
    } else if (arranged && children.length && cards.length) {
      settleFree(cards);
      const top = Math.min(...cards.map((card) => card.y));
      const left = Math.min(...cards.map((card) => card.x));
      for (const card of cards)
        [card.x, card.y] = [card.x - left + Math.max(PAD, left), card.y - top + sectionsBottom];
    } else if (!children.length) settleFree(cards);
    for (const card of cards) {
      putCards(card);
      contentRight = Math.max(contentRight, card.x + card.w);
      contentBottom = Math.max(contentBottom, card.y + card.h + GAP);
    }

    const closes = natural || arranged || mode !== "free" || width?.size === "fit";
    const minW = Math.max(closes ? MIN_TIDY_WIDTH : MIN_SECTION_SIZE.w, titleWidth(section.name));
    let w = Math.max(minW, contentRight + PAD);
    let h = Math.max(closes ? MIN_TIDY_HEIGHT : MIN_SECTION_SIZE.h, contentBottom - GAP + PAD);
    if (!closes) w = Math.max(w, section.w);
    if (!(natural || arranged || mode !== "free" || intent.height?.size === "fit"))
      h = Math.max(h, section.h);
    if (typeof width?.size === "number") w = Math.max(width.size, minW);
    if (typeof intent.height?.size === "number") h = intent.height.size;
    return { w: Math.max(minW, clamp(w, width)), h: clamp(h, intent.height) };
  }

  function arrange(
    children: Item[],
    intent: Intent,
    at: { x: number; y: number },
  ): { right: number; bottom: number } {
    const nameOf = (item: Item) => sections[item.id]?.name ?? "";
    if (intent.order === "name")
      children.sort((a, b) =>
        nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true, sensitivity: "base" }),
      );
    else if (intent.order === "listed")
      children.sort((a, b) => (listed.get(a.id) ?? Infinity) - (listed.get(b.id) ?? Infinity));
    else if (intent.arrange === "row") children.sort((a, b) => a.ox - b.ox || a.oy - b.oy);
    else {
      children.sort((a, b) => a.oy - b.oy || a.ox - b.ox);
      if (intent.arrange === "grid") {
        const rows: Item[][] = [];
        for (const child of children) {
          const row = rows[rows.length - 1];
          const head = row?.[0];
          if (row && head && child.oy < head.oy + head.oh / 2) row.push(child);
          else rows.push([child]);
        }
        children.splice(
          0,
          children.length,
          ...rows.flatMap((row) => row.sort((a, b) => a.ox - b.ox)),
        );
      }
    }
    const perRow =
      intent.arrange === "row"
        ? children.length
        : intent.arrange === "column"
          ? 1
          : Math.max(1, intent.columns);
    const rowCount = Math.ceil(children.length / perRow);
    const columnWidth = Array.from({ length: perRow }, (_, column) =>
      Math.max(
        0,
        ...children.filter((_, index) => index % perRow === column).map((child) => child.w),
      ),
    );
    const rowHeight = Array.from({ length: rowCount }, (_, row) =>
      Math.max(0, ...children.slice(row * perRow, (row + 1) * perRow).map((child) => child.h)),
    );
    const stretch = intent.align === "stretch";
    let y = at.y;
    for (const [row, height] of rowHeight.entries()) {
      let x = at.x;
      for (const [column, width] of columnWidth.entries()) {
        const child = children[row * perRow + column];
        if (!child) break;
        const own = input.intentOf(child.id);
        [child.x, child.y] = [x, y];
        if (stretch || own.width?.size === "fill") child.w = clamp(width, own.width);
        if (stretch || own.height?.size === "fill") child.h = clamp(height, own.height);
        x += width + ARRANGE_GAP.x;
      }
      y += height + ARRANGE_GAP.y;
    }
    return {
      right:
        at.x + columnWidth.reduce((sum, width) => sum + width, 0) + (perRow - 1) * ARRANGE_GAP.x,
      bottom: y - ARRANGE_GAP.y,
    };
  }

  function sortCards(
    items: CardItem[],
    intent: Intent,
    ordered: boolean,
  ): CardItem[] & { sorted: boolean } {
    const out = [...items].sort((a, b) => a.oy - b.oy || a.ox - b.ox) as CardItem[] & {
      sorted: boolean;
    };
    const by = intent.cardOrder;
    const compare: Record<string, (a: Card, b: Card) => number> = {
      title: (a, b) => labelOf(a).localeCompare(labelOf(b), undefined, { numeric: true }),
      "title-desc": (a, b) => labelOf(b).localeCompare(labelOf(a), undefined, { numeric: true }),
      tag: (a, b) =>
        (a.tags[0] ?? "￿").localeCompare(b.tags[0] ?? "￿") || labelOf(a).localeCompare(labelOf(b)),
      date: (a, b) => (a.created ?? 0) - (b.created ?? 0),
      "date-desc": (a, b) => (b.created ?? 0) - (a.created ?? 0),
    };
    const chosen = compare[by];
    if (chosen) out.sort((a, b) => chosen(a.lead, b.lead));
    else if (ordered) out.sort((a, b) => byPlace(a.lead, b.lead));
    out.sorted = !!chosen || ordered;
    return out;
  }

  function flow(items: Item[], columns: number, top: number, sorted: boolean): number {
    const filled = Array<number>(columns).fill(0);
    for (const [index, item] of items.entries()) {
      const column = sorted ? index % columns : filled.indexOf(Math.min(...filled));
      const height = filled[column] ?? 0;
      [item.x, item.y] = [PAD + column * (CARD_WIDTH + GAP), top + height];
      filled[column] = height + item.h + GAP;
    }
    return Math.max(...filled, GAP);
  }

  function pack(items: Item[], children: Item[]): number {
    const columns: Item[][] = [];
    for (const item of [...items].sort((a, b) => a.ox - b.ox || a.oy - b.oy)) {
      const column = columns.find(([head]) =>
        head
          ? overlap(head.ox, head.ox + head.ow, item.ox, item.ox + item.ow) >
            Math.min(head.ow, item.ow) * 0.4
          : false,
      );
      if (column) column.push(item);
      else columns.push([item]);
    }
    let lowest = SECTION_HEADER;
    for (const column of columns) {
      const [first] = column;
      if (!first) continue;
      let y = SECTION_HEADER;
      for (const child of children)
        if (
          overlap(child.x, child.x + child.w, first.ox, first.ox + first.ow) > 4 &&
          child.y < first.oy
        )
          y = Math.max(y, child.y + child.h + GAP);
      for (const item of column.sort((a, b) => a.oy - b.oy)) {
        [item.x, item.y] = [item.ox, y];
        y += item.h + GAP;
      }
      lowest = Math.max(lowest, y);
    }
    return lowest;
  }

  function settleFree(items: Item[]): void {
    const isCard = (item: Item) => item.kind !== "section";
    const below = [...items].sort((a, b) => a.oy - b.oy || a.ox - b.ox);
    const done: Item[] = [];
    const moved = (above: Item) => above.y + above.h - (above.oy + above.oh);
    for (const item of below) {
      let nearest: Item | null = null;
      const pushes: number[] = [];
      for (const above of done) {
        if (above.oy + above.oh > item.oy + 8) continue;
        const shared = overlap(
          above.ox,
          above.ox + Math.max(above.ow, above.w),
          item.ox,
          item.ox + item.ow,
        );
        const column =
          isCard(above) && isCard(item) ? shared > Math.min(above.ow, item.ow) * 0.4 : shared > 4;
        if (!column) continue;
        if (!nearest || above.oy + above.oh > nearest.oy + nearest.oh) nearest = above;
        if (moved(above) > 0) pushes.push(moved(above));
      }
      const follows = nearest && isCard(nearest) && isCard(item) ? moved(nearest) : 0;
      item.y = item.oy + Math.max(follows, ...pushes);
      done.push(item);
    }
    const across = [...items].sort((a, b) => a.ox - b.ox || a.oy - b.oy);
    const placed: Item[] = [];
    for (const item of across) {
      let dx = 0;
      for (const left of placed) {
        if (
          left.ox + left.ow > item.ox + 8 ||
          overlap(left.y, left.y + left.h, item.y, item.y + item.h) <= 4
        )
          continue;
        dx = Math.max(dx, left.x + left.w - (left.ox + left.ow));
      }
      item.x = item.ox + dx;
      placed.push(item);
    }
  }

  const root = input.root;
  const top = sectionItems(
    null,
    { x: 0, y: 0 },
    root.arrange !== "free" && root.align === "stretch",
  );
  const loose = cardItems(null, { x: 0, y: 0 });
  if (root.arrange !== "free" && top.length) {
    const at = { x: Math.min(...top.map((s) => s.ox)), y: Math.min(...top.map((s) => s.oy)) };
    arrange(top, root, at);
    settleFree(loose);
  } else settleFree([...top, ...loose]);
  for (const section of top)
    localSection.set(section.id, { x: section.x, y: section.y, w: section.w, h: section.h });
  for (const card of loose) putCards(card);

  const placed: Placed = { cards: {}, sections: {} };
  const visit = (parent: string | null, origin: { x: number; y: number }) => {
    for (const [id] of childSections.get(parent) ?? []) {
      const local = localSection.get(id);
      if (!local) continue;
      const rect = { x: origin.x + local.x, y: origin.y + local.y, w: local.w, h: local.h };
      placed.sections[id] = rect;
      visit(id, rect);
    }
    for (const [id, card] of childCards.get(parent) ?? []) {
      const local = localCard.get(id);
      placed.cards[id] =
        frozen.has(id) || !local
          ? { x: card.x, y: card.y }
          : { x: origin.x + local.x, y: origin.y + local.y };
    }
  };
  visit(null, { x: 0, y: 0 });
  return placed;
}

function anchorOf(cards: readonly Pick<Card, "x" | "y">[]): { x: number; y: number } | undefined {
  const counts = new Map<string, { x: number; y: number; n: number }>();
  for (const card of cards) {
    const key = `${Math.round(card.x)},${Math.round(card.y)}`;
    const spot = counts.get(key) ?? { x: card.x, y: card.y, n: 0 };
    spot.n++;
    counts.set(key, spot);
  }
  return [...counts.values()].sort((a, b) => b.n - a.n || a.y - b.y || a.x - b.x)[0];
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function applyLayout(board: Board, placed: Placed): boolean {
  let changed = false;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  for (const [id, at] of Object.entries(placed.cards)) {
    const card = board.cards[id];
    if (!card || (near(card.x, at.x) && near(card.y, at.y))) continue;
    [card.x, card.y, changed] = [at.x, at.y, true];
  }
  for (const [id, rect] of Object.entries(placed.sections)) {
    const section = board.sections[id];
    if (
      !section ||
      (near(section.x, rect.x) &&
        near(section.y, rect.y) &&
        near(section.w, rect.w) &&
        near(section.h, rect.h))
    )
      continue;
    Object.assign(section, rect);
    changed = true;
  }
  return changed;
}

export function relayout(board: Board, input: Omit<LayoutInput, "board">): boolean {
  return applyLayout(board, layout({ ...input, board }));
}
