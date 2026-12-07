import type { BoardId } from "./BoardId";

export type ListedBoard = { id: BoardId, name: string, cards: number, hue: number | null, };
