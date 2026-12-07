import { backend } from "../bridge";
import { attachmentName, attachmentPath } from "../domain/attachments";
import { showNotice } from "./actions";
import { useApp } from "./store";

export { inApp } from "../bridge";

export const readPicture = (board: string, name: string): Promise<Blob> =>
  backend.readImage(board, name);

export const openLink = (address: string): Promise<void> => backend.openLink(address);

export const foreignWorkspace = (): Promise<string | null> => backend.foreignWorkspace();

export const noteFile = (board: string, id: string): Promise<string | null> =>
  backend.noteFile(board, id);

export async function openAttachment(address: string): Promise<void> {
  const board = useApp.getState().boardId;
  if (!board) return;
  const path = attachmentPath(address);
  if (path === null) return showNotice(`“${address}” is not a path to a file.`);
  const name = attachmentName(address);
  try {
    const done = await backend.openBoardFile(board, path);
    if (done === "revealed")
      showNotice(`“${name}” could run a program, so it is shown in Finder instead of opened.`);
    if (done === "unavailable") showNotice("Attached files open only in the desktop app.");
  } catch (error) {
    showNotice(String(error).replace(/^Error: /, ""));
  }
}
