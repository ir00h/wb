import type { Journey } from "./driver.ts";
import { boardFolder } from "./journeys/board-folder.ts";
import { cardsInSections } from "./journeys/cards-in-sections.ts";
import { channelToken } from "./journeys/channel-token.ts";
import { commandsAndToolbar } from "./journeys/commands.ts";
import { conflictKeepMine, conflictTakeTheirs } from "./journeys/conflict.ts";
import { dragDrop } from "./journeys/drag-drop.ts";
import { editOneOperation } from "./journeys/edit-one-operation.ts";
import { floating } from "./journeys/floating.ts";
import { keyReadsOnlyInTheTable } from "./journeys/key-reads.ts";
import { keyboards } from "./journeys/keyboards.ts";
import { look } from "./journeys/look.ts";
import { noteIntoAFullSection, typingInPlace } from "./journeys/making-room.ts";
import { outsideChanges } from "./journeys/outside-changes.ts";
import { panZoom } from "./journeys/pan-zoom.ts";
import { heldNudges, placement, placesNotWritten, storedBoard } from "./journeys/placement.ts";
import { quitDuringAConflict, quitKeepsTypedText } from "./journeys/quit.ts";
import { removedNote } from "./journeys/removed-note.ts";
import { saveFailure } from "./journeys/save-failure.ts";
import { savedView } from "./journeys/saved-view.ts";
import { ringFollowsZoom, sectionTitleKeepsSelection, selection } from "./journeys/selection.ts";
import { windowOpens } from "./journeys/window-opens.ts";
import { zoomPercent } from "./journeys/zoom-percent.ts";

export const JOURNEYS: readonly Journey[] = [
  keyReadsOnlyInTheTable,
  windowOpens,
  channelToken,
  cardsInSections,
  editOneOperation,
  outsideChanges,
  boardFolder,
  removedNote,
  conflictTakeTheirs,
  conflictKeepMine,
  quitKeepsTypedText,
  quitDuringAConflict,
  panZoom,
  selection,
  sectionTitleKeepsSelection,
  ringFollowsZoom,
  dragDrop,
  placement,
  storedBoard,
  heldNudges,
  typingInPlace,
  noteIntoAFullSection,
  placesNotWritten,
  savedView,
  commandsAndToolbar,
  keyboards,
  floating,
  zoomPercent,
  saveFailure,
  look,
];
