import { useLayoutEffect, useRef } from "react";
import { shownKeys } from "../domain/commands";
import { SHORTCUT_LIST, shownRow } from "../domain/shortcuts";
import { input, useWindow } from "../state/store";
import { CloseIcon, KeyboardIcon } from "./icons";
import { Keys } from "./Keys";

const close = () => input({ type: "command", command: "shortcuts" });

export function ShortcutList() {
  const open = useWindow((state) => state.input.list);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) {
      box.current?.focus({ preventScroll: true });
    }
  }, [open]);
  if (!open) {
    return null;
  }
  return (
    <>
      <div className="backdrop" aria-hidden="true" onPointerDown={close} />
      <div
        ref={box}
        className="dialog shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        tabIndex={-1}
        data-shortcut-list
      >
        <header className="shortcuts-head">
          <KeyboardIcon />
          <h2>Keyboard shortcuts</h2>
          <button
            type="button"
            className="icon-button tip-end"
            data-tip="Close"
            data-command="escape"
            onClick={close}
          >
            <CloseIcon size={16} />
          </button>
        </header>
        <div className="shortcuts-body">
          {SHORTCUT_LIST.map(({ group, rows }) => (
            <section key={group} className="shortcuts-group">
              <h3>{group}</h3>
              {rows.map(shownRow).map(({ label, keys, how }) => (
                <div key={label} className="shortcut-row" data-shortcut={label}>
                  <span>{label}</span>
                  {how === null ? <Keys chords={keys} /> : <em>{how}</em>}
                </div>
              ))}
            </section>
          ))}
        </div>
        <footer className="shortcuts-footer">
          <span className="hint">
            <Keys chords={shownKeys("escape")} strong /> Close
          </span>
        </footer>
      </div>
    </>
  );
}
