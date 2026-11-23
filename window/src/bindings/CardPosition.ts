import type { CardPlace } from "./CardPlace";
import type { NoteId } from "./NoteId";

export type CardPosition = { note: NoteId, from: CardPlace | null, to: CardPlace | null, };
