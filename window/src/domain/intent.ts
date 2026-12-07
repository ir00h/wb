export const ARRANGES = ["free", "row", "column", "grid"] as const;
export type Arrange = (typeof ARRANGES)[number];
export const ORDERS = ["manual", "name", "listed"] as const;
export type Order = (typeof ORDERS)[number];
export const ALIGNS = ["stretch", "start"] as const;
export type Align = (typeof ALIGNS)[number];
export const VIEWS = ["cards", "compact", "list"] as const;
export type View = (typeof VIEWS)[number];
export const CARD_ORDERS = ["manual", "title", "title-desc", "tag", "date", "date-desc"] as const;
export type CardOrder = (typeof CARD_ORDERS)[number];

export const MAX_COLUMNS = 8;
export const REQUEST_TTL_MS = 24 * 60 * 60 * 1000;

export interface Size {
  size?: "fit" | "fill" | number;
  min?: number;
  max?: number;
}

export interface ContainerIntent {
  arrange?: Arrange;
  columns?: number;
  order?: Order;
  align?: Align;
  width?: Size;
  height?: Size;
  view?: View;
  cardColumns?: number;
  cardOrder?: CardOrder;
  [key: string]: unknown;
}

export interface LayoutPatch {
  arrange?: Arrange | null;
  columns?: number | null;
  order?: Order | null;
  align?: Align | null;
  width?: Size | null;
  height?: Size | null;
  view?: View | null;
  cardColumns?: number | null;
  cardOrder?: CardOrder | null;
}

export interface LayoutEdit {
  section: string | null;
  layout?: LayoutPatch;
  next?: string | null;
}

export interface Request {
  id: string;
  kind: string;
  target?: string;
  layout?: ContainerIntent;
  at: number;
  [key: string]: unknown;
}

export interface Intent {
  arrange: Arrange;
  columns: number;
  order: Order;
  align: Align;
  view: View;
  cardColumns: number | null;
  cardOrder: CardOrder;
  width?: Size;
  height?: Size;
}

export const DEFAULT_INTENT: Intent = {
  arrange: "free",
  columns: 3,
  order: "manual",
  align: "stretch",
  view: "cards",
  cardColumns: null,
  cardOrder: "manual",
};

const INHERITED = ["view", "cardColumns", "cardOrder"] as const;

const oneOf = <T extends string>(list: readonly T[], value: unknown): T | undefined =>
  list.includes(value as T) ? (value as T) : undefined;
const columnsOf = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.min(MAX_COLUMNS, Math.round(value))
    : undefined;

export function readIntent(raw: unknown): Partial<Intent> {
  if (!raw || typeof raw !== "object") return {};
  const layout = raw as Record<string, unknown>;
  const out: Partial<Intent> = {};
  const put = <K extends keyof Intent>(key: K, value: Intent[K] | undefined) => {
    if (value !== undefined) out[key] = value;
  };
  put("arrange", oneOf(ARRANGES, layout.arrange));
  put("columns", columnsOf(layout.columns));
  put("order", oneOf(ORDERS, layout.order));
  put("align", oneOf(ALIGNS, layout.align));
  put("view", oneOf(VIEWS, layout.view));
  put("cardColumns", columnsOf(layout.cardColumns));
  put("cardOrder", oneOf(CARD_ORDERS, layout.cardOrder));
  for (const axis of ["width", "height"] as const) {
    const size = layout[axis];
    if (size && typeof size === "object") put(axis, size as Size);
  }
  return out;
}

export function effectiveIntent(own: unknown, around: readonly unknown[]): Intent {
  const intent: Intent = { ...DEFAULT_INTENT, ...readIntent(own) };
  const set = readIntent(own);
  const inherit = <K extends (typeof INHERITED)[number]>(key: K) => {
    if (set[key] !== undefined) return;
    for (const outer of around) {
      const value = readIntent(outer)[key];
      if (value !== undefined) {
        intent[key] = value;
        return;
      }
    }
  };
  for (const key of INHERITED) inherit(key);
  return intent;
}

export function patchLayout(
  layout: ContainerIntent | undefined,
  patch: LayoutPatch,
): ContainerIntent | undefined {
  const next: Record<string, unknown> = { ...(layout ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return Object.keys(next).length ? (next as ContainerIntent) : undefined;
}

export const expired = (request: Pick<Request, "at">, now = Date.now()): boolean =>
  now - (typeof request.at === "number" ? request.at : 0) > REQUEST_TTL_MS;
