import { type CommandId, commandRow, shownKeys } from "./commands";
import { unreachable } from "./exhaustive";
import { PRESSES, type PressGesture } from "./interaction";

export type GestureId = PressGesture | "zoom" | "write";

type Gesture = { readonly label: string; readonly also: readonly string[] };

const GESTURES: Readonly<Record<GestureId, Gesture>> = {
  pan: { label: "Pan", also: [] },
  selectMore: { label: "Select several", also: [] },
  zoom: { label: "Zoom", also: ["Pinch or ⌘-scroll"] },
  write: { label: "Write in a card", also: ["Double-click it"] },
};

export type ListRow =
  | { readonly kind: "command"; readonly id: CommandId }
  | { readonly kind: "commands"; readonly label: string; readonly ids: readonly CommandId[] }
  | { readonly kind: "gesture"; readonly id: GestureId };

export type ListGroup = { readonly group: string; readonly rows: readonly ListRow[] };

const command = (id: CommandId): ListRow => ({ kind: "command", id });
const gesture = (id: GestureId): ListRow => ({ kind: "gesture", id });

export const SHORTCUT_LIST: readonly ListGroup[] = [
  { group: "Search and commands", rows: [command("shortcuts")] },
  {
    group: "Moving around",
    rows: [
      gesture("pan"),
      gesture("zoom"),
      { kind: "commands", label: "Zoom in and out", ids: ["zoomIn", "zoomOut"] },
      command("actualSize"),
      command("fitAll"),
      command("fitSelection"),
    ],
  },
  {
    group: "Cards",
    rows: [
      gesture("selectMore"),
      command("selectAll"),
      {
        kind: "commands",
        label: "Move the selection, with ⇧ ten times as far",
        ids: ["nudgeLeft", "nudgeRight", "nudgeUp", "nudgeDown"],
      },
      gesture("write"),
      command("escape"),
    ],
  },
];

export function gestureWords(id: GestureId): string {
  const words = [
    ...PRESSES.flatMap((row) => (row.shown?.gesture === id ? [row.shown] : []))
      .sort((a, b) => a.rank - b.rank)
      .map((shown) => shown.words),
    ...GESTURES[id].also,
  ];
  return words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;
}

export type ShownRow = {
  readonly label: string;
  readonly keys: readonly (readonly string[])[];
  readonly how: string | null;
};

export function shownRow(row: ListRow): ShownRow {
  switch (row.kind) {
    case "command":
      return { label: commandRow(row.id).label, keys: shownKeys(row.id), how: null };
    case "commands":
      return { label: row.label, keys: row.ids.flatMap(shownKeys), how: null };
    case "gesture":
      return { label: GESTURES[row.id].label, keys: [], how: gestureWords(row.id) };
    default:
      return unreachable(row);
  }
}

export const listedCommands = (): readonly CommandId[] =>
  SHORTCUT_LIST.flatMap((group) =>
    group.rows.flatMap((row) =>
      row.kind === "command" ? [row.id] : row.kind === "commands" ? row.ids : [],
    ),
  );
