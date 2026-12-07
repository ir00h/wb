import type { Journey } from "./driver.ts";
import { adding } from "./journeys/adding.ts";
import { boardFolder } from "./journeys/board-folder.ts";
import { cardsInSections } from "./journeys/cards-in-sections.ts";
import { channelToken } from "./journeys/channel-token.ts";
import { dragCards } from "./journeys/drag.ts";
import { editInPlace } from "./journeys/edit-in-place.ts";
import { look } from "./journeys/look.ts";
import { namedBoard } from "./journeys/named-board.ts";
import { outlinePalette } from "./journeys/outline-palette.ts";
import { outsideChanges } from "./journeys/outside-changes.ts";
import { panZoom } from "./journeys/pan-zoom.ts";
import { panel } from "./journeys/panel.ts";
import { quitKeepsTypedText } from "./journeys/quit.ts";
import { removedNote } from "./journeys/removed-note.ts";
import { saveFailure } from "./journeys/save-failure.ts";
import { selection } from "./journeys/selection.ts";
import { undoRedo } from "./journeys/undo-redo.ts";
import { windowOpens } from "./journeys/window-opens.ts";

export const JOURNEYS: readonly Journey[] = [
  windowOpens,
  namedBoard,
  channelToken,
  cardsInSections,
  editInPlace,
  panel,
  dragCards,
  adding,
  undoRedo,
  panZoom,
  selection,
  outlinePalette,
  outsideChanges,
  boardFolder,
  removedNote,
  quitKeepsTypedText,
  saveFailure,
  look,
];
