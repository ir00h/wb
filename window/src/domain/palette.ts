import { plainLine, withoutImages } from "./text";

export const queryWords = (query: string): string[] =>
  query.toLowerCase().split(/\s+/).filter(Boolean);

const isWordChar = (char: string | undefined) => !!char && /[\p{L}\p{N}]/u.test(char);

export function wordScore(text: string, word: string): number {
  let at = text.indexOf(word);
  if (at < 0) return 0;
  if (at === 0) return 3;
  for (; at >= 0; at = text.indexOf(word, at + 1)) if (!isWordChar(text[at - 1])) return 2;
  return 1;
}

export function textScore(text: string, words: readonly string[]): number {
  let sum = 0;
  for (const word of words) {
    const score = wordScore(text, word);
    if (!score) return 0;
    sum += score;
  }
  return sum + (words.length > 1 && text.includes(words.join(" ")) ? 2 : 0);
}

export interface NoteDoc {
  id: string;
  title: string;
  section: string[];
  tags: string[];
  hue?: number;
  body: string;
  lower: { title: string; body: string; tags: string[]; section: string };
}

export function noteDoc(
  id: string,
  title: string,
  body: string,
  tags: readonly string[],
  section: readonly string[],
  hue?: number,
): NoteDoc {
  return {
    id,
    title,
    section: [...section],
    tags: [...tags],
    ...(hue === undefined ? {} : { hue }),
    body,
    lower: {
      title: title.toLowerCase(),
      body: body.toLowerCase(),
      tags: tags.map((tag) => tag.toLowerCase()),
      section: section.join(" / ").toLowerCase(),
    },
  };
}

export interface NoteHit {
  doc: NoteDoc;
  score: number;
  excerpt: string | null;
}

function noteWordScore(doc: NoteDoc, word: string): number {
  const inTitle = wordScore(doc.lower.title, word);
  if (inTitle) return inTitle * 10;
  if (doc.lower.tags.some((tag) => tag === word)) return 8;
  if (doc.lower.tags.some((tag) => tag.startsWith(word) || tag.includes(`/${word}`))) return 6;
  if (doc.lower.tags.some((tag) => tag.includes(word))) return 4;
  if (doc.lower.section.includes(word)) return 3;
  return doc.lower.body.includes(word) ? 1 : 0;
}

export function findNotes(docs: readonly NoteDoc[], query: string): NoteHit[] {
  const words = queryWords(query);
  if (!words.length) return [];
  const phrase = words.join(" ");
  const hits: NoteHit[] = [];
  for (const doc of docs) {
    let score = 0;
    let inTitle = true;
    for (const word of words) {
      const one = noteWordScore(doc, word);
      if (!one) {
        score = 0;
        break;
      }
      if (one < 10) inTitle = false;
      score += one;
    }
    if (!score) continue;
    if (words.length > 1 && doc.lower.title.includes(phrase)) score += 15;
    hits.push({ doc, score, excerpt: inTitle ? null : excerptOf(doc.body, words) });
  }
  return hits.sort(
    (a, b) =>
      b.score - a.score ||
      a.doc.title.length - b.doc.title.length ||
      a.doc.title.localeCompare(b.doc.title),
  );
}

export function excerptOf(body: string, words: readonly string[], width = 96): string | null {
  let best: string | null = null;
  let most = 0;
  for (const raw of withoutImages(body).split("\n")) {
    const line = plainLine(raw);
    const lower = line.toLowerCase();
    const count = words.filter((word) => lower.includes(word)).length;
    if (count > most) {
      [best, most] = [line, count];
      if (count === words.length) break;
    }
  }
  if (best === null) return null;
  if (best.length <= width) return best;
  const lower = best.toLowerCase();
  const at = Math.min(...words.map((word) => lower.indexOf(word)).filter((index) => index >= 0));
  let start = Math.max(0, at - Math.floor(width / 3));
  if (start > 0) {
    const space = best.indexOf(" ", start);
    if (space >= 0 && space < at) start = space + 1;
  }
  let end = Math.min(best.length, start + width);
  if (end < best.length) {
    const space = best.lastIndexOf(" ", end);
    if (space > at) end = space;
  }
  return `${start > 0 ? "…" : ""}${best.slice(start, end).trim()}${end < best.length ? "…" : ""}`;
}

export function marked(text: string, words: readonly string[]): { text: string; hit: boolean }[] {
  const wanted = words.filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!wanted.length) return [{ text, hit: false }];
  const pattern = new RegExp(`(${wanted.sort((a, b) => b.length - a.length).join("|")})`, "gi");
  return text
    .split(pattern)
    .filter(Boolean)
    .map((piece) => ({
      text: piece,
      hit: words.some((word) => word.toLowerCase() === piece.toLowerCase()),
    }));
}

export interface SectionDoc {
  id: string;
  name: string;
  path: string[];
  note: string;
  hue: number;
}

export function findSections(
  sections: readonly SectionDoc[],
  query: string,
): { section: SectionDoc; score: number }[] {
  const words = queryWords(query);
  if (!words.length) return [];
  return sections
    .map((section) => {
      const byName = textScore(section.name.toLowerCase(), words);
      return {
        section,
        score: byName
          ? byName * 10
          : textScore(
              `${section.path.join(" ")} ${section.name} ${section.note}`.toLowerCase(),
              words,
            ),
      };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.section.name.localeCompare(b.section.name));
}

const parentOf = (id: string): string | null =>
  id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : null;

export function boardTree<T extends { id: string }>(
  boards: readonly T[],
): { board: T; depth: number }[] {
  const ids = new Set(boards.map((board) => board.id));
  const children = new Map<string | null, T[]>();
  for (const board of boards) {
    let parent = parentOf(board.id);
    while (parent !== null && !ids.has(parent)) parent = parentOf(parent);
    children.set(parent, [...(children.get(parent) ?? []), board]);
  }
  const out: { board: T; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const board of children.get(parent) ?? []) {
      out.push({ board, depth });
      walk(board.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function boardPath(boards: readonly { id: string; name: string }[], id: string): string[] {
  const path: string[] = [];
  for (let at = parentOf(id); at !== null; at = parentOf(at))
    path.unshift(
      boards.find((board) => board.id === at)?.name ?? at.slice(at.lastIndexOf("/") + 1),
    );
  return path;
}

export function findBoards<T extends { id: string; name: string }>(
  boards: readonly T[],
  query: string,
): { board: T; path: string[]; score: number }[] {
  const words = queryWords(query);
  if (!words.length) return [];
  return boards
    .map((board) => {
      const path = boardPath(boards, board.id);
      const byName = textScore(board.name.toLowerCase(), words);
      return {
        board,
        path,
        score: byName
          ? byName * 10
          : textScore(`${path.join(" ")} ${board.name}`.toLowerCase(), words),
      };
    })
    .filter((hit) => hit.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.path.length - b.path.length ||
        a.board.name.localeCompare(b.board.name),
    );
}

export function initials(name: string): string {
  const words = (name.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => [...word]);
  const [first, second] = words;
  if (!first) return "··";
  const letters = second ? `${first[0] ?? ""}${second[0] ?? ""}` : first.slice(0, 2).join("");
  return letters.toUpperCase();
}

export function findActions<T extends { title: string; keywords?: string }>(
  actions: readonly T[],
  query: string,
): T[] {
  const words = queryWords(query);
  if (!words.length) return [...actions];
  return actions
    .map((action, order) => {
      const byTitle = textScore(action.title.toLowerCase(), words);
      return {
        action,
        order,
        score: byTitle
          ? byTitle * 10
          : textScore(`${action.title} ${action.keywords ?? ""}`.toLowerCase(), words),
      };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((hit) => hit.action);
}

export type Recent =
  | { type: "note"; board: string; id: string; title: string }
  | { type: "board"; id: string };

const sameRecent = (a: Recent, b: Recent) =>
  a.type === b.type &&
  (a.type === "board" ? a.id === b.id : b.type === "note" && a.board === b.board && a.id === b.id);

export function withRecent(list: readonly Recent[], item: Recent, cap = 8): Recent[] {
  return [item, ...list.filter((other) => !sameRecent(other, item))].slice(0, cap);
}
