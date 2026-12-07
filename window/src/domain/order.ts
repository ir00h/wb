import type { Membership } from "./geometry";
import { readingOrder } from "./geometry";
import type { Board, Card } from "./types";

export const columnOrder = (a: Pick<Card, "x" | "y">, b: Pick<Card, "x" | "y">): number =>
  Math.round(a.x / 60) - Math.round(b.x / 60) || a.y - b.y;

export const byPlace = (
  a: Pick<Card, "x" | "y" | "order">,
  b: Pick<Card, "x" | "y" | "order">,
): number => {
  if (a.order !== undefined && b.order !== undefined && a.order !== b.order)
    return a.order - b.order;
  if ((a.order === undefined) !== (b.order === undefined)) return a.order === undefined ? 1 : -1;
  return columnOrder(a, b);
};

export const byStackPlace = (
  a: Pick<Card, "x" | "y" | "order" | "created">,
  b: Pick<Card, "x" | "y" | "order" | "created">,
): number => {
  if (a.order !== undefined || b.order !== undefined) return byPlace(a, b);
  return (b.created ?? 0) - (a.created ?? 0) || columnOrder(a, b);
};

export function childSections(
  board: Pick<Board, "sections">,
  members: Membership,
  parent: string | null,
): string[] {
  return Object.entries(board.sections)
    .filter(([id]) => (members.ofSection[id] ?? null) === parent)
    .sort(([, a], [, b]) => readingOrder(a, b))
    .map(([id]) => id);
}

export function noteOrder(board: Pick<Board, "cards" | "sections">, members: Membership): string[] {
  const bySection = new Map<string | null, [string, Card][]>();
  for (const entry of Object.entries(board.cards)) {
    const [id, card] = entry;
    if (card.deleted) continue;
    const at = members.ofCard[id] ?? null;
    const section = at !== null && board.sections[at] ? at : null;
    bySection.set(section, [...(bySection.get(section) ?? []), entry]);
  }
  const ordered = new Map<string | null, string[]>();
  for (const [section, entries] of bySection) {
    entries.sort(([, a], [, b]) => byPlace(a, b));
    const stacks = new Map<string, [string, Card][]>();
    for (const entry of entries) {
      const name = entry[1].stack;
      if (name) stacks.set(name, [...(stacks.get(name) ?? []), entry]);
    }
    for (const stacked of stacks.values()) stacked.sort(([, a], [, b]) => byStackPlace(a, b));
    const walked = new Set<string>();
    ordered.set(
      section,
      entries.flatMap(([id, card]) => {
        const name = card.stack;
        if (!name) return [id];
        if (walked.has(name)) return [];
        walked.add(name);
        return (stacks.get(name) ?? []).map(([member]) => member);
      }),
    );
  }

  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(...(ordered.get(id) ?? []));
    for (const child of childSections(board, members, id)) walk(child);
  };
  for (const id of childSections(board, members, null)) walk(id);
  out.push(...(ordered.get(null) ?? []));
  return out;
}

export function neighbour(
  order: readonly string[],
  current: string,
  step: 1 | -1,
  shown: (id: string) => boolean = () => true,
): string | null {
  const at = order.indexOf(current);
  if (at < 0) return null;
  for (let index = at + step; index >= 0 && index < order.length; index += step) {
    const id = order[index];
    if (id !== undefined && shown(id)) return id;
  }
  return null;
}
