import { useView } from "../state/view";
import { useGuides } from "./snapping";

export function SnapGuides() {
  const guides = useGuides();
  const view = useView((current) => current);
  return guides.map((guide) => {
    const [at, from, length] =
      guide.axis === "x"
        ? [
            view.x + guide.at * view.zoom,
            view.y + guide.from * view.zoom,
            (guide.to - guide.from) * view.zoom,
          ]
        : [
            view.y + guide.at * view.zoom,
            view.x + guide.from * view.zoom,
            (guide.to - guide.from) * view.zoom,
          ];
    const style =
      guide.axis === "x"
        ? { left: at, top: from, height: length }
        : { top: at, left: from, width: length };
    return (
      <div key={`${guide.axis}${guide.at}`} className={`snap-guide ${guide.axis}`} style={style} />
    );
  });
}
