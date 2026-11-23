import type { Change } from "./Change";
import type { SectionId } from "./SectionId";

export type SectionChange = { "type": "rename", section: SectionId, name: Change<string>, } | { "type": "move", section: SectionId, parent: Change<SectionId | null>, };
