import type { Change } from "./Change";
import type { LayoutChange } from "./LayoutChange";
import type { SectionId } from "./SectionId";

export type SectionSettings = { layout: LayoutChange | null, next: Change<SectionId | null> | null, };
