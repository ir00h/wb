import { isBoardId, isValidId, renderLink } from "./links";

export const NOTES_TYPE = "application/x-whiteboard-notes";
export const SECTION_TYPE = "application/x-whiteboard-section";

export interface NoteRef {
  board: string;
  id: string;
}

export const encodeRefs = (refs: readonly NoteRef[]): string =>
  JSON.stringify(refs.map(({ board, id }) => ({ board, id })));

export function decodeRefs(text: string | null | undefined): NoteRef[] | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed) || !parsed.length) return null;
    const refs = parsed.filter(
      (item): item is NoteRef =>
        !!item &&
        typeof item.board === "string" &&
        typeof item.id === "string" &&
        isBoardId(item.board) &&
        isValidId(item.id),
    );
    return refs.length === parsed.length ? refs.map(({ board, id }) => ({ board, id })) : null;
  } catch {
    return null;
  }
}

export function decodeSection(text: string | null | undefined): NoteRef | null {
  const refs = decodeRefs(text ? `[${text}]` : null);
  return refs?.length === 1 ? (refs[0] ?? null) : null;
}

export const linkTo = (ref: NoteRef, onBoard: string): string =>
  renderLink({ board: ref.board === onBoard ? null : ref.board, id: ref.id, label: null });
