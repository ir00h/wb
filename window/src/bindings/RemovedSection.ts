import type { SectionId } from "./SectionId";

export type RemovedSection = { at: number, entry: unknown, default: boolean, archive: boolean, nextOf: Array<SectionId>, };
