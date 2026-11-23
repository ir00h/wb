import type { Change } from "./Change";
import type { LayoutChange } from "./LayoutChange";

export type BoardSettings = { name: Change<string> | null, hue: Change<number | null> | null, layout: LayoutChange | null, };
