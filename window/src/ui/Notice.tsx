import { Info } from "lucide-react";
import { useApp } from "../state/store";

export function Notice() {
  const notice = useApp((state) => state.notice);
  return notice ? (
    <div className="toast" role="status">
      <Info size={15} />
      <span>{notice}</span>
    </div>
  ) : null;
}
