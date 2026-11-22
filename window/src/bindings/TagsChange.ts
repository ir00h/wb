import type { Change } from "./Change";
import type { Tag } from "./Tag";

export type TagsChange = { "type": "set" } & Change<Array<Tag>> | { "type": "adjust", add: Array<Tag>, remove: Array<Tag>, };
