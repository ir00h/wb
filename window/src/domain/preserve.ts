import type { List, ListItem, Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import type { Options } from "remark-stringify";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import { GFM_STYLE, listKind } from "./noteMarkdown";

export const MARKDOWN_STYLE: Options = {
  bullet: "-",
  bulletOther: "*",
  bulletOrdered: ".",
  emphasis: "*",
  strong: "*",
  fence: "`",
  fences: true,
  rule: "-",
  ruleRepetition: 3,
  ruleSpaces: false,
  setext: false,
  closeAtx: false,
  listItemIndent: "one",
  incrementListMarker: true,
  tightDefinitions: true,
  resourceLink: false,
  quote: '"',
};

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm, GFM_STYLE)
  .use(remarkMath)
  .use(remarkStringify, MARKDOWN_STYLE);

interface Span {
  start: number;
  end: number;
  node: RootContent | ListItem;
}

interface Split {
  text: string;
  spans: Span[];
}

function spansOf(nodes: (RootContent | ListItem)[]): Span[] {
  return nodes.flatMap((node) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    return start === undefined || end === undefined ? [] : [{ start, end, node }];
  });
}

function itemAt<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new RangeError(`Nothing at index ${index}`);
  return item;
}

export function splitBlocks(text: string): Split {
  const tree = processor.parse(text) as Root;
  return { text, spans: spansOf(tree.children) };
}

const canonicalCache = new Map<string, string>();

export function canonical(markdown: string): string {
  let known = canonicalCache.get(markdown);
  if (known === undefined) {
    try {
      known = processor.stringify(processor.parse(markdown) as Root).trim();
    } catch {
      known = markdown.trim();
    }
    if (canonicalCache.size > 4000) canonicalCache.clear();
    canonicalCache.set(markdown, known);
  }
  return known;
}

const source = (split: Split, index: number): string => {
  const span = itemAt(split.spans, index);
  return split.text.slice(span.start, span.end);
};

export function pairUp<A, B>(
  a: readonly A[],
  b: readonly B[],
  same: (x: A, y: B) => boolean,
): [number, number][] {
  let head = 0;
  while (head < a.length && head < b.length && same(itemAt(a, head), itemAt(b, head))) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    same(itemAt(a, a.length - 1 - tail), itemAt(b, b.length - 1 - tail))
  )
    tail++;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  const pairs: [number, number][] = [];
  for (let i = 0; i < head; i++) pairs.push([i, i]);
  if (n > 0 && m > 0) {
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    const cell = (i: number, j: number): number => table[i * width + j] ?? 0;
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = same(itemAt(a, head + i), itemAt(b, head + j))
          ? cell(i + 1, j + 1) + 1
          : Math.max(cell(i + 1, j), cell(i, j + 1));
      }
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (same(itemAt(a, head + i), itemAt(b, head + j))) {
        pairs.push([head + i, head + j]);
        i++;
        j++;
      } else if (cell(i + 1, j) >= cell(i, j + 1)) i++;
      else j++;
    }
  }
  for (let i = tail; i > 0; i--) pairs.push([a.length - i, b.length - i]);
  return pairs;
}

interface Group {
  o: [number, number];
  b: [number, number];
}

function groups(original: Split, baseline: Split): Group[] {
  const say = (split: Split) => split.spans.map((_, index) => canonical(source(split, index)));
  const pairs = pairUp(say(original), say(baseline), (x, y) => x === y);
  const out: Group[] = [];
  let [o, b] = [0, 0];
  const gap = (toO: number, toB: number) => {
    if (toO === o && toB === b) return;
    if (toO - o === toB - b)
      for (let i = 0; i < toO - o; i++) out.push({ o: [o + i, o + i + 1], b: [b + i, b + i + 1] });
    else out.push({ o: [o, toO], b: [b, toB] });
  };
  for (const [po, pb] of pairs) {
    gap(po, pb);
    out.push({ o: [po, po + 1], b: [pb, pb + 1] });
    [o, b] = [po + 1, pb + 1];
  }
  gap(original.spans.length, baseline.spans.length);
  return out;
}

interface Piece {
  text: string;
  first: number | null;
  last: number | null;
}

type Joiner = (before: Piece, after: Piece) => string;

function mergeSpans(
  original: Split,
  baseline: Split,
  written: Split,
  refine: (o: number, b: number, w: number) => string | null,
  adjust: (text: string) => string,
): Piece[] {
  const parts = groups(original, baseline);
  const matched = new Array<number>(baseline.spans.length).fill(-1);
  for (const [b, w] of pairUp(
    baseline.spans.map((_, i) => source(baseline, i)),
    written.spans.map((_, i) => source(written, i)),
    (x, y) => x === y,
  ))
    matched[b] = w;
  const pieces: Piece[] = [];
  const kept = (o: [number, number]): Piece => ({
    text: original.text.slice(
      itemAt(original.spans, o[0]).start,
      itemAt(original.spans, o[1] - 1).end,
    ),
    first: o[0],
    last: o[1] - 1,
  });
  const fresh = (w: number): Piece => ({
    text: adjust(source(written, w)),
    first: null,
    last: null,
  });
  let w = 0;
  for (const [index, part] of parts.entries()) {
    const bs = Array.from({ length: part.b[1] - part.b[0] }, (_, i) => part.b[0] + i);
    if (!bs.length) {
      if (part.o[1] > part.o[0]) pieces.push(kept(part.o));
      continue;
    }
    const ws = bs.map((b) => itemAt(matched, b));
    const intact = ws.every((at, i) => at >= 0 && (i === 0 || at === itemAt(ws, i - 1) + 1));
    if (intact) {
      while (w < itemAt(ws, 0)) pieces.push(fresh(w++));
      if (part.o[1] > part.o[0]) pieces.push(kept(part.o));
      w = itemAt(ws, ws.length - 1) + 1;
      continue;
    }
    const lastOwn = Math.max(...ws);
    let until = lastOwn + 1;
    if (lastOwn < 0) {
      until = written.spans.length;
      for (const later of parts.slice(index + 1)) {
        const first = matched.slice(later.b[0], later.b[1]).find((at) => at >= 0);
        if (first !== undefined) {
          until = first;
          break;
        }
      }
    }
    until = Math.max(until, w);
    const own: Piece[] = [];
    if (until - w === 1 && part.o[1] - part.o[0] === 1 && bs.length === 1) {
      const finer = refine(part.o[0], itemAt(bs, 0), w);
      own.push(finer === null ? fresh(w) : { text: finer, first: null, last: null });
    } else for (let at = w; at < until; at++) own.push(fresh(at));
    const [head] = own;
    const tail = own[own.length - 1];
    if (head && tail && part.o[1] > part.o[0]) {
      head.first = part.o[0];
      tail.last = part.o[1] - 1;
    }
    pieces.push(...own);
    w = until;
  }
  while (w < written.spans.length) pieces.push(fresh(w++));
  return pieces;
}

function joined(original: Split, pieces: Piece[], join: Joiner): string {
  let out = "";
  let before: Piece | null = null;
  for (const piece of pieces) {
    if (before) {
      out +=
        before.last !== null && piece.first !== null && piece.first === before.last + 1
          ? original.text.slice(
              itemAt(original.spans, before.last).end,
              itemAt(original.spans, piece.first).start,
            )
          : join(before, piece);
    }
    out += piece.text;
    before = piece;
  }
  return out;
}

function markerOf(text: string, item: Span): string {
  return /^(?:[-*+]|\d+[.)])/.exec(text.slice(item.start, item.end))?.[0] ?? "";
}

function mergeList(
  original: Split,
  o: number,
  baseline: Split,
  b: number,
  written: Split,
  w: number,
): string | null {
  const [lo, lb, lw] = [
    itemAt(original.spans, o).node,
    itemAt(baseline.spans, b).node,
    itemAt(written.spans, w).node,
  ];
  if (
    lo.type !== "list" ||
    lb.type !== "list" ||
    lw.type !== "list" ||
    lo.ordered !== lw.ordered ||
    lo.ordered !== lb.ordered
  )
    return null;
  const items = (split: Split, list: List): Split => ({
    text: split.text,
    spans: spansOf(list.children),
  });
  const [io, ib, iw] = [items(original, lo), items(baseline, lb), items(written, lw)];
  const [firstItem] = io.spans;
  if (!firstItem) return null;
  const marker = markerOf(original.text, firstItem);
  const adjust = (text: string) => {
    if (!marker) return text;
    if (lo.ordered)
      return text.replace(/^(\d+)[.)]/, (_, number: string) => `${number}${marker.slice(-1)}`);
    return text.replace(/^[-*+]/, marker);
  };
  const spaced = io.spans.some((span, index) => {
    const previous = io.spans[index - 1];
    return (
      previous !== undefined && /\n[ \t]*\n/.test(original.text.slice(previous.end, span.start))
    );
  });
  const join: Joiner = () => (spaced ? "\n\n" : "\n");
  const pieces = mergeSpans(io, ib, iw, () => null, adjust);
  return joined(io, pieces, join);
}

export function preserveBlocks(
  original: string | Split,
  baseline: string | Split,
  written: string | Split,
): string {
  const toSplit = (text: string | Split): Split =>
    typeof text === "string" ? splitBlocks(text) : text;
  const [o, b, w] = [toSplit(original), toSplit(baseline), toSplit(written)];
  const [firstSpan] = o.spans;
  const lastSpan = o.spans[o.spans.length - 1];
  if (!firstSpan || !lastSpan) return w.text;
  const join: Joiner = () => "\n\n";
  const pieces = mergeSpans(
    o,
    b,
    w,
    (oi, bi, wi) => mergeList(o, oi, b, bi, w, wi),
    (text) => text,
  );
  const [firstPiece] = pieces;
  if (!firstPiece) return "";
  const lead = firstPiece.first === 0 ? o.text.slice(0, firstSpan.start) : "";
  const trail = o.text.slice(lastSpan.end);
  const merged = lead + joined(o, pieces, join) + trail;
  return merged === w.text || shapeOf(splitBlocks(merged)) === shapeOf(w) ? merged : w.text;
}

function shapeOf(split: Split): string {
  const lists: string[] = [];
  let previous: string | null = null;
  for (const { node } of split.spans) {
    const kind = listKind(node);
    if (kind && kind !== previous) lists.push(kind);
    previous = kind;
  }
  return lists.join(" ");
}
