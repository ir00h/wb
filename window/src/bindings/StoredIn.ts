import type { SectionId } from "./SectionId";

export type StoredIn = { "type": "unrecorded" } | { "type": "loose" } | { "type": "section", id: SectionId, };
