import type { LayoutSetting } from "./LayoutSetting";

export type LayoutChange = { "type": "set", layout: { base: unknown, to: unknown }, } | { "type": "adjust", settings: Array<LayoutSetting>, };
