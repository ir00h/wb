import { normalizeTags, readKind } from "./tags";

export const CARD_KINDS = ["board", "image", "rules"] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export const IDENTITY_KEYS = ["id", "kind", "board"] as const;
export const CONTENT_KEYS = ["tags", "source"] as const;
export const PLACEMENT_KEYS = ["section", "stack", "order"] as const;

export const BOARD_VERSION = 2;

export interface Card {
  x: number;
  y: number;
  w?: number;
  kind?: CardKind;
  tags: string[];
  title: string;
  body: string;
  source: string;
  board?: string;
  extra?: [string, string][];
  deleted?: boolean;
  deletedAt?: number;
  unplaced?: boolean;
  copying?: boolean;
  requestedSection?: string;
  section?: string;
  stack?: string;
  created?: number;
  order?: number;
  sectionPath?: string;
}

export interface NoteContent {
  kind?: CardKind;
  tags: string[];
  title: string;
  body: string;
  source: string;
  extra?: [string, string][];
  board?: string;
  stack?: string;
  order?: number;
  created?: number;
  section?: string;
}

export interface NoteCopy {
  of: string;
  id: string;
  note?: NoteContent;
  section?: string;
  stack?: string;
  order?: number;
}

export type CopiedNote = { of: string; id: string } & NoteContent;

export interface NoteVersion {
  id: string;
  v: string;
  parents: string[];
  hash: string;
  at: number;
  author: string;
  sealed: boolean;
  copiedFrom?: string;
}

export interface NoteHistory {
  head: string | null;
  created: number | null;
  versions: NoteVersion[];
}

export interface MergeDraft {
  a: string;
  b: string;
  base: string | null;
  ours: string;
  theirs: string;
  text: string;
  conflicts: number;
}

export type OutsideChange =
  | ({ type: "added" | "updated"; id: string } & NoteContent)
  | { type: "removed"; id: string };

export interface Section {
  name: string;
  note: string;
  parent?: string;
  hue: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface View {
  x: number;
  y: number;
  zoom: number;
}

export interface Ui {
  outlineOpen: boolean;
  outlineWidth?: number;
  panelWidth: number;
  folded: Record<string, boolean>;
  filter: string[];
  snap: boolean;
  openStacks?: Record<string, boolean>;
}

export interface Board {
  version?: number;
  name: string;
  cards: Record<string, Card>;
  sections: Record<string, Section>;
  view: View;
  ui: Ui;
  configSections?: string[];
}

export interface BoardInfo {
  id: string;
  name: string;
  cards: number;
  hue?: number;
}

export const DEFAULT_VIEW: View = { x: 0, y: 0, zoom: 1 };
export const OUTLINE_WIDTH = 256;
export const OUTLINE_MIN = 200;
export const OUTLINE_MAX = 520;
export const outlineWidth = (wanted: number | undefined, room: number): number =>
  Math.round(Math.max(OUTLINE_MIN, Math.min(wanted ?? OUTLINE_WIDTH, OUTLINE_MAX, room * 0.45)));

export const DEFAULT_UI: Ui = {
  outlineOpen: true,
  panelWidth: 1040,
  folded: {},
  filter: [],
  snap: true,
};

export function normalizeBoard(raw: Partial<Board> & { name?: string }): Board {
  const view =
    raw.view && typeof raw.view === "object"
      ? { ...DEFAULT_VIEW, ...raw.view }
      : { ...DEFAULT_VIEW };
  return {
    ...(typeof raw.version === "number" ? { version: raw.version } : {}),
    name: raw.name || "Untitled",
    cards: Object.fromEntries(
      Object.entries(raw.cards ?? {}).map(([id, card]) => [id, normalizeCard(card)]),
    ),
    sections: raw.sections ?? {},
    view: Number.isFinite(view.zoom) && view.zoom > 0 ? view : { ...DEFAULT_VIEW },
    ui: normalizeUi(raw.ui),
    ...(Array.isArray(raw.configSections)
      ? { configSections: raw.configSections.filter((id) => typeof id === "string") }
      : {}),
  };
}

function normalizeUi(raw: unknown): Ui {
  const {
    chatOpen: _chatOpen,
    chatWidth: _chatWidth,
    ...ui
  } = {
    ...DEFAULT_UI,
    ...(raw && typeof raw === "object" ? raw : {}),
  } as Ui & { chatOpen?: unknown; chatWidth?: unknown };
  return {
    ...ui,
    snap: ui.snap !== false,
    filter: Array.isArray(ui.filter)
      ? normalizeTags(ui.filter.filter((tag): tag is string => typeof tag === "string"))
      : [],
  };
}

function normalizeCard(raw: Card): Card {
  const tags = normalizeTags(Array.isArray(raw.tags) ? raw.tags : []);
  const kind = readKind((raw as { kind?: unknown }).kind, tags);
  const { kind: _old, ...card } = raw;
  return kind ? { ...card, kind, tags } : { ...card, tags };
}

export function parentBoard(id: string): string | null {
  const cut = id.lastIndexOf("/");
  return cut < 0 ? null : id.slice(0, cut);
}
