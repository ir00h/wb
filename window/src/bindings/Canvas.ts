import type { SavedView } from "./SavedView";
import type { StoredCard } from "./StoredCard";
import type { StoredFrame } from "./StoredFrame";

export type Canvas = { cards: Array<StoredCard>, sections: Array<StoredFrame>, view: SavedView | null, };
