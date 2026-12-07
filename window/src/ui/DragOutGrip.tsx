import { GripVertical } from "lucide-react";
import { dragOutHandlers } from "./dragOut";

export function DragOutGrip({ ids, className }: { ids: () => string[]; className: string }) {
  return (
    <span
      className={`drag-out-grip ${className}`}
      data-no-drag
      data-tip="Drag into another app to point to this note"
      aria-hidden
      {...dragOutHandlers(ids)}
    >
      <GripVertical size={14} />
    </span>
  );
}
