import { cardLabel } from "./text";
import type { Board, Card } from "./types";

export interface NoteLink {
  board: string | null;
  id: string;
  label: string | null;
  start: number;
  end: number;
}

export const isValidId = (id: string): boolean =>
  id.length > 0 && id.length <= 40 && /^[A-Za-z0-9_-]+$/.test(id);

export const isBoardId = (id: string): boolean =>
  id !== "" &&
  id.split("/").every((part) => part.length <= 64 && /^[a-z0-9][a-z0-9-]*$/.test(part));

export const isWellFormed = (link: NoteLink): boolean =>
  isValidId(link.id) && (link.board === null || isBoardId(link.board));

export function renderLink(link: Pick<NoteLink, "board" | "id" | "label">): string {
  return `[[${link.board === null ? "" : `${link.board}#`}${link.id}${link.label === null ? "" : `|${link.label}`}]]`;
}

export function parseLinks(body: string): NoteLink[] {
  const links: NoteLink[] = [];
  for (const [start, end] of proseRanges(body)) findLinks(body, start, end, links);
  return links;
}

function findLinks(body: string, start: number, end: number, out: NoteLink[]): void {
  const text = body.slice(start, end);
  let from = 0;
  for (;;) {
    const open = text.indexOf("[[", from);
    if (open < 0) return;
    let run = 0;
    while (text[open + run] === "[") run++;
    const inner = open + run - 2;
    const rest = text.slice(inner + 2);
    const close = rest.indexOf("]]");
    if (close < 0) return;
    const inside = rest.slice(0, close);
    if (inside.includes("\n") || inside.includes("[[") || !inside.trim()) {
      from = inner + 2;
      continue;
    }
    const bar = inside.indexOf("|");
    const target = (bar < 0 ? inside : inside.slice(0, bar)).trim();
    const label = bar < 0 ? null : inside.slice(bar + 1).trim() || null;
    const hash = target.lastIndexOf("#");
    const [board, id] =
      hash < 0 ? [null, target] : [target.slice(0, hash).trim(), target.slice(hash + 1).trim()];
    const linkEnd = inner + 2 + close + 2;
    out.push({ board, id, label, start: start + inner, end: start + linkEnd });
    from = linkEnd;
  }
}

function proseRanges(body: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (const [start, end] of outsideFences(body)) {
    let at = start;
    for (const [codeStart, codeEnd] of codeSpans(body, start, end)) {
      ranges.push([at, codeStart]);
      at = codeEnd;
    }
    ranges.push([at, end]);
  }
  return ranges.filter(([s, e]) => s < e);
}

function outsideFences(body: string): [number, number][] {
  const ranges: [number, number][] = [];
  let fence: [string, number] | null = null;
  let proseStart = 0;
  let offset = 0;
  for (const line of body.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const lineStart = offset;
    offset += line.length;
    const marker = fenceMarker(line);
    if (!fence && marker) {
      ranges.push([proseStart, lineStart]);
      fence = marker;
    } else if (
      fence &&
      marker &&
      marker[0] === fence[0] &&
      marker[1] >= fence[1] &&
      !line
        .trimStart()
        .replace(new RegExp(`^\\${fence[0]}+`), "")
        .trim()
    ) {
      fence = null;
      proseStart = offset;
    }
  }
  if (!fence) ranges.push([proseStart, body.length]);
  return ranges;
}

function fenceMarker(line: string): [string, number] | null {
  const indent = line.length - line.replace(/^ +/, "").length;
  if (indent > 3) return null;
  const trimmed = line.slice(indent);
  const c = trimmed[0];
  if (c !== "`" && c !== "~") return null;
  let n = 0;
  while (trimmed[n] === c) n++;
  return n >= 3 && !(c === "`" && trimmed.slice(n).includes("`")) ? [c, n] : null;
}

function codeSpans(body: string, start: number, end: number): [number, number][] {
  const spans: [number, number][] = [];
  const runLength = (at: number, until: number) => {
    let n = 0;
    while (at + n < until && body[at + n] === "`") n++;
    return n;
  };
  let at = start;
  while (at < end) {
    if (body[at] !== "`") {
      at++;
      continue;
    }
    const run = runLength(at, end);
    const paragraphBreak = body.slice(at, end).indexOf("\n\n");
    const paragraphEnd = paragraphBreak < 0 ? end : at + paragraphBreak;
    let search = at + run;
    let closed: number | null = null;
    while (search < paragraphEnd) {
      if (body[search] === "`") {
        const other = runLength(search, paragraphEnd);
        if (other === run) {
          closed = search + other;
          break;
        }
        search += other;
      } else {
        search++;
      }
    }
    if (closed === null) {
      at += run;
    } else {
      spans.push([at, closed]);
      at = closed;
    }
  }
  return spans;
}

export function linksTo(body: string, from: string, board: string, id: string): boolean {
  if (!body.includes("[[") || !body.includes(id)) return false;
  return parseLinks(body).some(
    (link) => isWellFormed(link) && link.id === id && (link.board || from) === board,
  );
}

export function backlinkIds(board: Board, boardId: string, id: string): string[] {
  return Object.entries(board.cards)
    .filter(
      ([other, card]) => other !== id && !card.deleted && linksTo(card.body, boardId, boardId, id),
    )
    .map(([other]) => other);
}

export interface LinkChoice {
  id: string;
  label: string;
}

export function linkChoices(
  cards: Record<string, Card>,
  query: string,
  except: string,
  limit = 8,
): LinkChoice[] {
  const wanted = query.trim().toLowerCase();
  return Object.entries(cards)
    .filter(([id, card]) => id !== except && !card.deleted)
    .map(([id, card]) => ({ id, label: cardLabel(card) }))
    .filter(
      (choice) =>
        !wanted ||
        choice.label.toLowerCase().includes(wanted) ||
        choice.id.toLowerCase().includes(wanted),
    )
    .sort(
      (a, b) =>
        Number(!a.label.toLowerCase().startsWith(wanted)) -
          Number(!b.label.toLowerCase().startsWith(wanted)) || a.label.localeCompare(b.label),
    )
    .slice(0, limit);
}
