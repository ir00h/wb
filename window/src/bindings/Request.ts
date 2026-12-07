import type { SectionId } from "./SectionId";

export type Request = { id: string, kind: string, target?: SectionId, layout?: unknown, at: number, };
