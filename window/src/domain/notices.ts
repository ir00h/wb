import type { CoreError } from "../bindings/CoreError";
import { unreachable } from "./exhaustive";

export type ErrorKind = CoreError["type"];

export const CAUSES: Readonly<Record<ErrorKind, string>> = {
  workspaceNotFound: "The boards folder cannot be found.",
  boardNotFound: "This board is no longer in the boards folder.",
  noteNotFound: "The note is no longer on this board.",
  duplicateNote: "Two files hold the same note. Remove one of them.",
  notAPlainFile: "The note's file is not a plain file.",
  versionNotFound: "That version of the note is not there any more.",
  notRecorded: "The note's history could not be recorded.",
  noteOnBoard: "The note is on the board already.",
  notInTrash: "The note is not in the trash any more.",
  fileExists: "A file with that name is in the way.",
  sectionNotFound: "That section is no longer on this board.",
  invalid: "That change is not allowed.",
  busy: "Another program is changing the note right now. Try again in a moment.",
  locksUnsupported: "The boards folder is on a drive that cannot lock files.",
  malformed: "A file of this board cannot be read as written.",
  io: "The note's file could not be read or written.",
  badCall: "Whiteboard could not do that.",
  boardCardStays: "The card of a board inside this board cannot move to another board.",
  noteIdTaken: "The other board already has a note or card with this note's id.",
  folderTaken: "The other board has a folder of that name already. Move or delete it first.",
  historyTaken: "The other board has a history for this note already. Move or delete it first.",
  noBoardToOpen: "This workspace has no board yet. Make one with wb board add.",
  pictureRefused: "Only a picture in a common image format that is not empty can be kept.",
  outsideBoardFiles: "That file is outside this board's note files, so it was not opened.",
  conflictLeft: "The merged text still marks a conflict. Settle it first.",
};

export const PLACES_CHANGED_ELSEWHERE =
  "The cards were not kept where you put them, because the board was changed elsewhere at the same time. They are shown where the board has them now.";
export const PLACES_NOT_WRITTEN =
  "The cards were not kept where you put them, because the board file could not be written. They are shown where the board has them.";

export function placeOfRemovedNote(title: string): string {
  const named = title.trim() === "" ? "A card you moved" : `“${title}”`;
  return `${named} was removed by another program, so its place was not kept. The other cards are where you put them.`;
}

export type Notice =
  | { readonly kind: "notSaved"; readonly error: ErrorKind }
  | { readonly kind: "notMoved"; readonly error: ErrorKind }
  | { readonly kind: "placesNotKept"; readonly why: "changedElsewhere" | "notWritten" }
  | { readonly kind: "placeOfRemoved"; readonly title: string }
  | { readonly kind: "notRestored"; readonly error: ErrorKind }
  | { readonly kind: "conflict" }
  | { readonly kind: "removed" }
  | { readonly kind: "notQuit"; readonly text: string };

export function sentenceOf(notice: Notice): string {
  switch (notice.kind) {
    case "notSaved":
      return `Your change was not saved. ${CAUSES[notice.error]} Your text is kept in the card: type on, or close the card, to try again.`;
    case "notMoved":
      return `The card was not moved. ${CAUSES[notice.error]}`;
    case "placesNotKept":
      return notice.why === "changedElsewhere" ? PLACES_CHANGED_ELSEWHERE : PLACES_NOT_WRITTEN;
    case "placeOfRemoved":
      return placeOfRemovedNote(notice.title);
    case "notRestored":
      return `The note was not saved as a new note. ${CAUSES[notice.error]} Your text is kept: save it as a new note again, or discard it.`;
    case "conflict":
      return "Another program changed a note while you were typing. Your text is kept: choose Keep mine or Take theirs.";
    case "removed":
      return "Another program removed a note you were typing in. Your text is kept: save it as a new note or discard it.";
    case "notQuit":
      return notice.text;
    default:
      return unreachable(notice);
  }
}

export const NOTICE_MS = 4_000;

export const staysUntilDismissed = (notice: Notice): boolean => notice.kind === "notQuit";

const QUOTED = /`([^`]+)`/;

const fileName = (path: string): string | undefined =>
  path
    .split("/")
    .filter((part) => part !== "")
    .pop();

export function cannotOpen(error: ErrorKind, path: string | null): string {
  const name = path === null ? undefined : fileName(path);
  if (name === undefined) {
    return CAUSES[error];
  }
  switch (error) {
    case "malformed":
      return `This board cannot be read: ${name} cannot be read as written. Repair it and open Whiteboard again.`;
    case "io":
      return `This board cannot be read: ${name} could not be read. Make it readable and open Whiteboard again.`;
    default:
      return CAUSES[error];
  }
}

export function unreadableSentence(problem: string): string {
  const quoted = QUOTED.exec(problem)?.[1];
  const name = quoted === undefined ? undefined : fileName(quoted);
  const what = name === undefined ? "A file of this board" : name;
  return `This board cannot be read right now: ${what} cannot be read. The cards shown are the last ones that could be read, and they come back up to date by themselves.`;
}
