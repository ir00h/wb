import type { BoardId } from "./BoardId";

export type CreateBoard = { parent: BoardId | null, name: string, };
