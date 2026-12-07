import type { CardHeights } from "./geometry";
import { parentSection } from "./geometry";
import type { ContainerIntent, Intent, LayoutEdit, Request } from "./intent";
import { effectiveIntent, patchLayout } from "./intent";
import { addColumn, addSection, moveSectionInto, removeSectionBox } from "./layout";
import { hueFor } from "./sections";
import type { TagColour } from "./tags";
import { DEFAULT_TAG_COLOURS } from "./tags";
import type { Board } from "./types";

export type { ContainerIntent, Intent, LayoutEdit, LayoutPatch, Request } from "./intent";
export type { TagColour };

export interface ConfigSection {
  id: string;
  name: string;
  parent?: string | null;
  note?: string;
  hue?: number;
  layout?: ContainerIntent;
  next?: string;
}

export function intentOf(config: BoardConfig | null, id: string): Intent {
  const entries = new Map((config?.sections ?? []).map((entry) => [entry.id, entry]));
  const around: unknown[] = [];
  const seen = new Set([id]);
  for (
    let parent = entries.get(id)?.parent;
    parent && !seen.has(parent) && entries.has(parent);
    parent = entries.get(parent)?.parent
  ) {
    seen.add(parent);
    around.push(entries.get(parent)?.layout);
  }
  around.push(config?.layout);
  return effectiveIntent(entries.get(id)?.layout, around);
}

export function layoutsOf(config: BoardConfig | null): {
  intentOf: (id: string) => Intent;
  root: Intent;
  listed: string[];
} {
  const cache = new Map<string, Intent>();
  const of = (id: string): Intent => {
    const known = cache.get(id);
    if (known) return known;
    const fresh = intentOf(config, id);
    cache.set(id, fresh);
    return fresh;
  };
  return {
    intentOf: of,
    root: effectiveIntent(config?.layout, []),
    listed: (config?.sections ?? []).map((entry) => entry.id),
  };
}

export interface BoardConfig {
  version?: number;
  tags?: TagColour[];
  sections?: ConfigSection[];
  defaultSection?: string | null;
  archiveSection?: string | null;
  autoTags?: string[];
  repos?: string[];
  hue?: number;
  layout?: ContainerIntent;
  requests?: Request[];
  [key: string]: unknown;
}

export interface ConfigEdit {
  sections?: ConfigSection[];
  removedSections?: string[];
  tags?: TagColour[];
  removedTags?: string[];
  hue?: number | null;
  defaultSection?: string | null;
  archiveSection?: string | null;
  layouts?: LayoutEdit[];
  removedRequests?: string[];
}

export type KnownSections = Map<string, ConfigSection | null>;

function complete(entry: ConfigSection): {
  id: string;
  name: string;
  parent: string | null;
  note: string;
  hue?: number;
} {
  const out = {
    id: entry.id,
    name: entry.name ?? "",
    parent: entry.parent || null,
    note: entry.note ?? "",
  };
  return typeof entry.hue === "number" ? { ...out, hue: entry.hue } : out;
}

const FIELDS = ["name", "note", "hue", "parent"] as const;

function sameEntry(a: ConfigSection, b: ConfigSection): boolean {
  const [x, y] = [complete(a), complete(b)];
  return FIELDS.every((field) => x[field] === y[field]);
}

export function knownOf(config: BoardConfig | null): KnownSections {
  return new Map(
    (config?.sections ?? [])
      .filter((entry) => typeof entry?.id === "string")
      .map((entry) => [entry.id, complete(entry)]),
  );
}

export function knownFromRecord(ids: readonly string[] | undefined): KnownSections {
  return new Map((ids ?? []).map((id) => [id, null]));
}

export function recordOf(known: KnownSections): string[] {
  return [...known.keys()].sort();
}

export function withEdit(known: KnownSections, edit: ConfigEdit): KnownSections {
  const next = new Map(known);
  for (const id of edit.removedSections ?? []) next.delete(id);
  for (const entry of edit.sections ?? []) next.set(entry.id, complete(entry));
  return next;
}

export function sectionsOnCanvas(board: Board): ConfigSection[] {
  return Object.entries(board.sections).map(([id, section]) => ({
    id,
    name: section.name,
    parent: parentSection(board.sections, id),
    note: section.note,
    hue: section.hue,
  }));
}

function parentsFirst<T extends ConfigSection>(entries: T[]): T[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const [out, done, visiting] = [[] as T[], new Set<string>(), new Set<string>()];
  const visit = (entry: T) => {
    if (done.has(entry.id) || visiting.has(entry.id)) return;
    visiting.add(entry.id);
    const parent = entry.parent ? byId.get(entry.parent) : undefined;
    if (parent) visit(parent);
    visiting.delete(entry.id);
    done.add(entry.id);
    out.push(entry);
  };
  entries.forEach(visit);
  return out;
}

export function followConfig(
  board: Board,
  heights: CardHeights,
  known: KnownSections,
  declared: ConfigSection[] | undefined,
): boolean {
  if (!Array.isArray(declared)) return false;
  const entries = declared.filter((entry) => typeof entry?.id === "string").map(complete);
  const listed = new Set(entries.map((entry) => entry.id));
  let changed = false;

  for (const id of Object.keys(board.sections)) {
    if (!listed.has(id) && known.has(id)) {
      removeSectionBox(board, id);
      changed = true;
    }
  }

  let lastColumn: string | null = null;
  for (const entry of parentsFirst(entries)) {
    const before = known.get(entry.id);
    const box = board.sections[entry.id];
    const parent =
      entry.parent && entry.parent !== entry.id && board.sections[entry.parent]
        ? entry.parent
        : null;
    if (!box) {
      if (known.has(entry.id)) continue;
      const init = {
        name: entry.name || "New section",
        note: entry.note,
        hue: entry.hue ?? hueFor(board, parent),
      };
      if (parent) addSection(board, heights, entry.id, { ...init, parent });
      else {
        addColumn(board, heights, entry.id, init, lastColumn);
        lastColumn = entry.id;
      }
      changed = true;
      continue;
    }
    const wanted = (field: (typeof FIELDS)[number]) =>
      !before || complete(before)[field] !== entry[field];
    if (wanted("name") && entry.name && box.name !== entry.name)
      [box.name, changed] = [entry.name, true];
    if (wanted("note") && box.note !== entry.note) [box.note, changed] = [entry.note, true];
    if (wanted("hue") && entry.hue !== undefined && box.hue !== entry.hue)
      [box.hue, changed] = [entry.hue, true];
    if (wanted("parent") && parentSection(board.sections, entry.id) !== parent) {
      moveSectionInto(board, heights, entry.id, parent);
      changed = true;
    }
  }
  return changed;
}

export function configEdits(board: Board, known: KnownSections): ConfigEdit | null {
  const sections = sectionsOnCanvas(board).filter((entry) => {
    const before = known.get(entry.id);
    return !before || !sameEntry(before, entry);
  });
  const removedSections = [...known.keys()].filter((id) => !board.sections[id]);
  if (!sections.length && !removedSections.length) return null;
  return { sections: sections.map(complete), removedSections };
}

export function defaultSectionOf(config: BoardConfig | null, board: Board): string | null {
  const id = config?.defaultSection;
  return typeof id === "string" && board.sections[id] ? id : null;
}

export function applyConfigEdit(config: BoardConfig | null, edit: ConfigEdit): BoardConfig {
  const next: BoardConfig = { version: 1, ...structuredClone(config ?? {}) };
  if (edit.sections?.length || edit.removedSections?.length) {
    const sections = (next.sections ?? []).filter(
      (entry) => !edit.removedSections?.includes(entry.id),
    );
    for (const entry of sections)
      if (entry.next && edit.removedSections?.includes(entry.next)) delete entry.next;
    for (const entry of edit.sections ?? [])
      upsert(sections, withoutEmpty(entry), (other) => other.id === entry.id, [
        "id",
        "name",
        "parent",
        "note",
        "hue",
      ]);
    next.sections = sections;
  }
  if (edit.tags?.length || edit.removedTags?.length) {
    const tags = (next.tags ?? DEFAULT_TAG_COLOURS.map((tag) => ({ ...tag }))).filter(
      (tag) => !edit.removedTags?.includes(tag.name),
    );
    for (const tag of edit.tags ?? [])
      upsert(
        tags,
        tag.hue === undefined ? { name: tag.name } : { name: tag.name, hue: tag.hue },
        (other) => other.name === tag.name,
        ["name", "hue"],
      );
    next.tags = tags;
  }
  if (edit.hue === null) delete next.hue;
  else if (edit.hue !== undefined) next.hue = edit.hue;
  if (edit.defaultSection !== undefined) next.defaultSection = edit.defaultSection;
  if (edit.archiveSection !== undefined) next.archiveSection = edit.archiveSection;
  for (const change of edit.layouts ?? []) {
    const target =
      change.section === null ? next : next.sections?.find((entry) => entry.id === change.section);
    if (!target) continue;
    const layout = patchLayout(target.layout, change.layout ?? {});
    if (layout) target.layout = layout;
    else delete target.layout;
    if (change.section !== null && change.next !== undefined && change.next !== change.section) {
      const section = target as ConfigSection;
      if (change.next === null) delete section.next;
      else section.next = change.next;
    }
  }
  if (edit.removedRequests?.length && next.requests) {
    next.requests = next.requests.filter((request) => !edit.removedRequests?.includes(request.id));
    if (!next.requests.length) delete next.requests;
  }
  return next;
}

export function boardHue(config: { hue?: unknown } | null | undefined): number | undefined {
  const hue = config?.hue;
  if (typeof hue !== "number" || !Number.isFinite(hue)) return undefined;
  return ((Math.round(hue) % 360) + 360) % 360;
}

function upsert<T extends object>(
  list: T[],
  entry: T,
  same: (other: T) => boolean,
  known: readonly string[],
): void {
  const at = list.findIndex(same);
  const found = list[at];
  if (!found) {
    list.push(entry);
    return;
  }
  const kept = Object.fromEntries(Object.entries(found).filter(([key]) => !known.includes(key)));
  list[at] = { ...kept, ...entry };
}

function withoutEmpty(entry: ConfigSection): ConfigSection {
  const out: ConfigSection = { id: entry.id, name: entry.name };
  if (entry.parent) out.parent = entry.parent;
  if (entry.note) out.note = entry.note;
  if (entry.hue !== undefined) out.hue = entry.hue;
  if (entry.layout !== undefined) out.layout = entry.layout;
  if (entry.next !== undefined) out.next = entry.next;
  return out;
}
