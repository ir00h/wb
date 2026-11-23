import type { SectionId } from "./SectionId";

export type SectionNode = { id: SectionId, name: string, note: string, hue: number | null, freeCards: boolean, children: Array<SectionNode>, };
