import type { MouseEvent } from "react";
import { sentenceOf, unreadableSentence } from "../domain/notices";
import { dismissNotice, quitWithoutSaving, useWindow } from "../state/store";
import { InfoIcon } from "./icons";

function keepFocus(event: MouseEvent) {
  event.preventDefault();
}

export function Toast() {
  const notice = useWindow((state) => state.notice);
  const problem = useWindow((state) => (state.board.kind === "open" ? state.board.problem : null));
  if (notice === null) {
    return problem === null ? null : (
      <div className="toast" role="status" data-board-problem>
        <InfoIcon />
        <span>{unreadableSentence(problem)}</span>
      </div>
    );
  }
  return (
    <div className="toast" role="status" data-notice={notice.kind}>
      <InfoIcon />
      <span>{sentenceOf(notice)}</span>
      {notice.kind === "notQuit" && (
        <>
          <button
            type="button"
            data-quit-without-saving
            onMouseDown={keepFocus}
            onClick={quitWithoutSaving}
          >
            Quit without saving
          </button>
          <button type="button" onClick={dismissNotice}>
            Dismiss
          </button>
        </>
      )}
    </div>
  );
}
