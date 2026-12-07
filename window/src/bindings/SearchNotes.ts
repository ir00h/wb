import type { BoardId } from "./BoardId";

export type SearchNotes = { text: string, except: BoardId | null, limit: number, };
