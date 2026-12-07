import type { TagColour } from "./tags";
import { normalizeTags, tagColour } from "./tags";
import { matches } from "./text";
import type { Card } from "./types";

export function passesFilter(card: Card, filter: readonly string[]): boolean {
  return filter.every((tag) => card.tags.includes(tag));
}

export function isShown(card: Card, query: string, filter: readonly string[]): boolean {
  return matches(card, query) && passesFilter(card, filter);
}

export function withFilterTags(tags: readonly string[], filter: readonly string[]): string[] {
  return normalizeTags([...tags, ...filter]);
}

export function tagUse(cards: Iterable<Card>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const card of cards)
    if (!card.deleted) for (const tag of card.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return counts;
}

export interface TagChoice {
  name: string;
  count: number;
  hue?: number;
  picked: boolean;
}

export interface TagGroup {
  namespace: string | null;
  tags: TagChoice[];
}

export const namespaceOf = (tag: string): string | null =>
  tag.includes("/") ? tag.slice(0, tag.indexOf("/")) : null;

export function tagChoices(
  use: ReadonlyMap<string, number>,
  colours: readonly TagColour[],
  picked: readonly string[],
  typed = "",
): TagGroup[] {
  const wanted = typed.trim().replace(/^#+/, "").toLowerCase();
  const names = new Set([...use.keys(), ...colours.map((colour) => colour.name), ...picked]);
  const groups = new Map<string | null, TagChoice[]>();
  for (const name of names) {
    if (wanted && !name.includes(wanted)) continue;
    const namespace = namespaceOf(name);
    const hue = tagColour(colours, name)?.hue;
    const choice: TagChoice = {
      name,
      count: use.get(name) ?? 0,
      picked: picked.includes(name),
      ...(hue === undefined ? {} : { hue }),
    };
    groups.set(namespace, [...(groups.get(namespace) ?? []), choice]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? -1 : b === null ? 1 : a.localeCompare(b)))
    .map(([namespace, tags]) => ({
      namespace,
      tags: tags.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    }));
}
