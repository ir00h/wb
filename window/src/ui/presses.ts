export type Target =
  | "card"
  | "editing-card"
  | "card-resize"
  | "edge"
  | "section-title"
  | "section-body"
  | "empty"
  | "control";

export type Intent = "pan" | "move" | "copy" | "drag-out" | "box" | "resize" | "select" | "none";

export interface Press {
  button: "primary" | "secondary" | "other";
  space: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

interface Row {
  targets?: Target[];
  button?: Press["button"];
  space?: boolean;
  meta?: boolean;
  alt?: boolean;
  shift?: boolean;
  intent: Intent;
  shown?: { gesture: string; words: string; rank: number };
}

const CARD: Target[] = ["card", "editing-card"];
const SECTION: Target[] = ["section-title", "section-body"];

export const INTENTS: readonly Row[] = [
  { button: "secondary", intent: "pan", shown: { gesture: "pan", words: "right-drag", rank: 3 } },
  {
    button: "primary",
    space: true,
    intent: "pan",
    shown: { gesture: "pan", words: "Space-drag", rank: 2 },
  },
  { button: "other", intent: "none" },
  { targets: ["control"], intent: "none" },
  { targets: ["card-resize", "edge"], intent: "resize" },
  {
    targets: CARD,
    shift: true,
    intent: "select",
    shown: { gesture: "select-more", words: "⇧-click", rank: 1 },
  },
  {
    targets: ["card"],
    meta: true,
    intent: "drag-out",
    shown: { gesture: "drag-out", words: "⌘-drag a card", rank: 1 },
  },
  {
    targets: CARD,
    alt: true,
    intent: "copy",
    shown: { gesture: "copy-drag", words: "⌥-drag a card", rank: 1 },
  },
  { targets: CARD, intent: "move" },
  { targets: ["section-body"], shift: true, intent: "box" },
  { targets: SECTION, intent: "move" },
  {
    targets: ["empty"],
    shift: true,
    intent: "box",
    shown: { gesture: "select-more", words: "⇧-drag", rank: 2 },
  },
  {
    targets: ["empty"],
    intent: "pan",
    shown: { gesture: "pan", words: "Drag empty space", rank: 1 },
  },
];

const fits = (row: Row, target: Target, press: Press): boolean =>
  (!row.targets || row.targets.includes(target)) &&
  (row.button === undefined ? press.button === "primary" : row.button === press.button) &&
  (["space", "meta", "alt", "shift"] as const).every(
    (key) => row[key] === undefined || row[key] === press[key],
  );

export function intentOfPress(target: Target, press: Press): Intent {
  return INTENTS.find((row) => fits(row, target, press))?.intent ?? "none";
}

export const GESTURES: readonly { id: string; label: string; extra?: string }[] = [
  { id: "pan", label: "Pan" },
  { id: "select-more", label: "Select several" },
  { id: "copy-drag", label: "Copy the cards dragged" },
  {
    id: "drag-out",
    label: "Drag a note into another app, as text an AI can follow",
    extra: "its grip",
  },
];

export function gestureWords(id: string): string {
  const words = INTENTS.flatMap((row) => (row.shown?.gesture === id ? [row.shown] : []))
    .sort((a, b) => a.rank - b.rank)
    .map((shown) => shown.words);
  const extra = GESTURES.find((gesture) => gesture.id === id)?.extra;
  if (extra) words.push(extra);
  return words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;
}
