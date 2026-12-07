import type { CardKind } from "./CardKind";

export type CopiedNote = { of: string, id: string, kind?: CardKind, tags: Array<string>, title: string, body: string, source: string, extra?: Array<[string, string]>, board?: string, stack?: string, order?: number, created?: number, section?: string, };
