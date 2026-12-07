import { Keyboard, X } from "lucide-react";
import { keysOf, SHORTCUT_LIST, shortcutRow } from "./commands";
import { Dialog } from "./Dialog";
import { Keys } from "./menu";
import { closeOverlay } from "./overlays";

export function ShortcutsDialog() {
  return (
    <Dialog
      label="Keyboard shortcuts"
      className="shortcuts-dialog"
      onClose={closeOverlay}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        closeOverlay();
      }}
    >
      <header className="shortcuts-head">
        <Keyboard size={16} />
        <h2>Keyboard shortcuts</h2>
        <button
          type="button"
          className="icon-button tip-right"
          data-tip="Close  Esc"
          onClick={closeOverlay}
        >
          <X size={16} />
        </button>
      </header>
      <div className="shortcuts-body">
        {SHORTCUT_LIST.map(({ group, rows }) => (
          <section key={group} className="shortcuts-group">
            <h3>{group}</h3>
            {rows.map(shortcutRow).map(({ label, keys, how }) => (
              <div key={label} className="shortcut-row">
                <span>{label}</span>
                {keys ? <Keys keys={keys} /> : <em>{how}</em>}
              </div>
            ))}
          </section>
        ))}
      </div>
      <footer className="palette-footer">
        <span className="hint">
          <Keys keys="Esc" strong /> Close
        </span>
        <span className="hint">
          <Keys keys={keysOf("palette")} strong /> Search and commands
        </span>
      </footer>
    </Dialog>
  );
}
