import type { ReactNode } from "react";

export function Floating({
  top = null,
  notices,
  tools = null,
}: {
  readonly top?: ReactNode;
  readonly notices: ReactNode;
  readonly tools?: ReactNode;
}) {
  return (
    <div className="floating">
      <div className="floating-top">{top}</div>
      <div className="floating-notices">{notices}</div>
      <div className="floating-tools">{tools}</div>
    </div>
  );
}
