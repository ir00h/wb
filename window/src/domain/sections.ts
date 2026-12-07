import type { CardHeights } from "./geometry";
import { parentSection, readingOrder, sectionOfCard, sectionPath } from "./geometry";
import { newId } from "./ids";
import { addSection, placeCard } from "./layout";
import type { Board } from "./types";

export const HUES: readonly [number, ...number[]] = [200, 30, 280, 140, 330, 60, 170, 0, 250, 100];

export const nextHue = (board: Board): number =>
  HUES[Object.keys(board.sections).length % HUES.length] ?? HUES[0];

export function hueFor(board: Board, parent: string | null): number {
  const parentHue = parent ? board.sections[parent]?.hue : undefined;
  return parentHue === undefined ? nextHue(board) : (parentHue + 40) % 360;
}

export function sectionNames(path: string): string[] {
  const names: string[] = [];
  let words: string[] = [];
  for (const word of [...path.split(/\s+/), "/"]) {
    if (word !== "/") {
      if (word) words.push(word);
      continue;
    }
    if (words.length) names.push(words.join(" "));
    words = [];
  }
  return names;
}

function nameInPath(name: string): string {
  let out = "";
  let glued = false;
  for (const word of name.split(/\s+/).filter(Boolean)) {
    if (word === "/") {
      out += "/";
      glued = true;
      continue;
    }
    out += (out && !glued ? " " : "") + word;
    glued = false;
  }
  return out;
}

export function pathOf(names: readonly string[]): string {
  return names.map(nameInPath).filter(Boolean).join(" / ");
}

export function cardSectionPath(board: Pick<Board, "cards" | "sections">, id: string): string {
  return pathOf(sectionPath(board.sections, sectionOfCard(board, id)));
}

const sameName = (a: string, b: string): boolean =>
  nameInPath(a).toLowerCase() === nameInPath(b).toLowerCase();

function childNamed(board: Board, parent: string | null, name: string): string | null {
  const matches = Object.entries(board.sections)
    .filter(
      ([id, section]) =>
        sameName(section.name, name) && parentSection(board.sections, id) === parent,
    )
    .sort(([, a], [, b]) => readingOrder(a, b));
  return matches[0]?.[0] ?? null;
}

export function findSection(board: Board, names: readonly string[]): string | null {
  let at: string | null = null;
  for (const name of names) {
    at = childNamed(board, at, name);
    if (!at) return null;
  }
  return at;
}

export function ensureSection(
  board: Board,
  heights: CardHeights,
  names: readonly string[],
): string | null {
  let at: string | null = null;
  for (const name of names) {
    const found: string | null = childNamed(board, at, name);
    if (found) {
      at = found;
      continue;
    }
    const id = newId("s", board.sections);
    addSection(board, heights, id, { name, hue: hueFor(board, at), parent: at });
    at = id;
  }
  return at;
}

export function moveToSection(
  board: Board,
  heights: CardHeights,
  id: string,
  path: string,
  hasPlace = true,
): void {
  const target = ensureSection(board, heights, sectionNames(path));
  if (hasPlace && sectionOfCard(board, id) === target) return;
  placeCard(board, heights, id, target);
}
