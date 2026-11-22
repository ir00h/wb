import type { Change } from "./Change";
import type { ExtraChange } from "./ExtraChange";
import type { TagsChange } from "./TagsChange";

export type KeysEdit = { tags: TagsChange | null, source: Change<string> | null, extra: ExtraChange | null, };
