import type { Frame } from "./Frame";
import type { SectionId } from "./SectionId";

export type SectionPosition = { section: SectionId, from: Frame | null, to: Frame | null, };
