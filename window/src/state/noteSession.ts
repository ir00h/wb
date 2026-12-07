import { sealNote } from "./session";

export function onSessionEnd(noteId: string): void {
  void sealNote(noteId);
}
