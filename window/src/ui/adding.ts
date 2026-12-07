import type { LucideIcon } from "lucide-react";
import { FileText, Image, Layers, SquareDashed, StickyNote } from "lucide-react";
import { CARD_WIDTH, newNoteRect } from "../domain/geometry";
import {
  addCard,
  addPictures,
  addSection,
  open,
  openBoardCard,
  picturesIn,
  setEditing,
} from "../state/actions";
import { currentBoard } from "../state/store";
import { getView } from "../state/view";
import { canvasBox, viewCentre } from "./viewport";

type Point = { x: number; y: number };

export type Addable = "note" | "card" | "picture" | "section" | "whiteboard";

export const ADDABLES: {
  kind: Addable;
  name: string;
  command: string;
  tip: string;
  icon: LucideIcon;
}[] = [
  {
    kind: "note",
    name: "Sticky note",
    command: "add-note",
    tip: "Sticky note — or double-click empty space",
    icon: StickyNote,
  },
  {
    kind: "card",
    name: "Card",
    command: "add-card",
    tip: "Card with a title and text",
    icon: FileText,
  },
  {
    kind: "picture",
    name: "Picture",
    command: "add-picture",
    tip: "Picture — or paste / drop one",
    icon: Image,
  },
  {
    kind: "section",
    name: "Section",
    command: "add-section",
    tip: "Section to group cards — ⌘G wraps the selected ones",
    icon: SquareDashed,
  },
  {
    kind: "whiteboard",
    name: "Whiteboard inside",
    command: "add-whiteboard",
    tip: "A whiteboard inside this one",
    icon: Layers,
  },
];

function pickPictures(at: Point): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.multiple = true;
  input.onchange = () => void addPictures(picturesIn(input.files), at.x - 170, at.y - 80);
  input.click();
}

export function addAt(kind: Addable, at: Point = viewCentre()): void {
  const corner = { x: at.x - CARD_WIDTH / 2, y: at.y - 30 };
  if (kind === "note") {
    addNote(at);
    return;
  }
  if (kind === "card") {
    setEditing(addCard(corner.x, corner.y, { title: "New card", tags: ["idea"] }));
    return;
  }
  if (kind === "picture") {
    pickPictures(at);
    return;
  }
  if (kind === "whiteboard") {
    open({ type: "card", id: addCard(corner.x, corner.y, { kind: "board" }) });
    return;
  }
  const box = canvasBox();
  const zoom = getView().zoom;
  const [w, h] = [
    Math.max(420, (box.width * 0.34) / zoom),
    Math.max(280, (box.height * 0.36) / zoom),
  ];
  open({ type: "section", id: addSection({ x: at.x - w / 2, y: at.y - h / 2, w, h }) });
}

export function addNote(at: Point): void {
  const { x, y, w } = newNoteRect(currentBoard().sections, at.x, at.y);
  setEditing(addCard(x, y, { w }));
}

export async function addBoardInside(name: string): Promise<void> {
  const at = viewCentre();
  const id = addCard(at.x - CARD_WIDTH / 2, at.y - 30, {
    kind: "board",
    title: name.trim() || "New whiteboard",
  });
  await openBoardCard(id);
}
