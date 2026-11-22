import type { Change } from "./Change";
import type { ExtraKey } from "./ExtraKey";

export type ExtraChange = { "type": "set" } & Change<Array<ExtraKey>> | { "type": "put", keys: Array<ExtraKey>, };
