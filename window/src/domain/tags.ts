export interface TagColour {
  name: string;
  hue?: number;
}

export const DEFAULT_TAG_COLOURS: readonly TagColour[] = [
  { name: "idea" },
  { name: "feature", hue: 201 },
  { name: "decision", hue: 140 },
  { name: "question", hue: 36 },
  { name: "lesson", hue: 0 },
  { name: "session" },
];

export function tagColours(listed: readonly TagColour[] | undefined | null): readonly TagColour[] {
  return listed ?? DEFAULT_TAG_COLOURS;
}

export function normalizeTag(text: string): string {
  return text.trim().replace(/^#+/, "").trim().split(/\s+/).filter(Boolean).join("-").toLowerCase();
}

export function normalizeTags(tags: readonly string[]): string[] {
  const out: string[] = [];
  for (const tag of tags.map(normalizeTag)) if (tag && !out.includes(tag)) out.push(tag);
  return out;
}

export function addTags(tags: readonly string[], typed: string): string[] {
  return normalizeTags([...tags, ...typed.split(",")]);
}

export function readKind(kind: unknown, tags: string[]): "board" | "image" | "rules" | undefined {
  if (typeof kind !== "string") return undefined;
  const name = normalizeTag(kind);
  if (name === "board" || name === "image" || name === "rules") return name;
  if (name && name !== "note" && !tags.includes(name)) tags.unshift(name);
  return undefined;
}

export function tagColour(colours: readonly TagColour[], tag: string): TagColour | undefined {
  return colours.find((colour) => colour.name === tag);
}

export interface CardColour {
  tag: string;
  hue?: number;
}

export function colourOf(
  card: { readonly tags: readonly string[] },
  colours: readonly TagColour[],
): CardColour | null {
  for (const tag of card.tags) {
    const colour = tagColour(colours, tag);
    if (colour) return colour.hue === undefined ? { tag } : { tag, hue: colour.hue };
  }
  return null;
}

export function suggestedTags(colours: readonly TagColour[], tags: readonly string[]): string[] {
  return colours.map((colour) => colour.name).filter((name) => !tags.includes(name));
}
