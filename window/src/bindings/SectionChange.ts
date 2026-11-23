import type { Change } from "./Change";
import type { NoteBack } from "./NoteBack";
import type { RemovedSection } from "./RemovedSection";
import type { Role } from "./Role";
import type { SectionId } from "./SectionId";
import type { SectionSettings } from "./SectionSettings";

export type SectionChange = { "type": "rename", section: SectionId, name: Change<string>, } | { "type": "move", section: SectionId, parent: Change<SectionId | null>, } | { "type": "remove", section: SectionId, recursive: boolean, moveTo: SectionId | null, } | { "type": "restore", sections: Array<RemovedSection>, notes: Array<NoteBack>, } | { "type": "setRole", role: Role, section: Change<SectionId | null>, } | { "type": "set", section: SectionId, settings: SectionSettings, };
