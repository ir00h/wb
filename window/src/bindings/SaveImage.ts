import type { Base64Bytes } from "./Base64Bytes";
import type { BoardId } from "./BoardId";

export type SaveImage = { board: BoardId, extension: string, bytes: Base64Bytes, };
