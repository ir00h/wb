import { Check, ChevronLeft, ChevronRight, GitMerge, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { NoteHistory } from "../domain/types";
import { authorWords, hasConflicts, stepVersion, tipsOf, versionWhen } from "../domain/versions";
import type { VersionsView } from "../state/store";
import { useApp } from "../state/store";
import {
  cancelMerge,
  closeVersions,
  makeHead,
  rereadVersions,
  saveMerge,
  showVersion,
  startMerge,
  versionsShown,
} from "../state/versions";
import { AutoTextarea } from "./AutoTextarea";
import { tipOf } from "./commands";
import { NoteFields } from "./NoteFields";

function inHead(history: NoteHistory, v: string): boolean {
  const seen = new Set<string>();
  const queue = history.head ? [history.head] : [];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (next === v) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...(history.versions.find((version) => version.v === next)?.parents ?? []));
  }
  return false;
}

export function Versions({ id, full }: { id: string; full: boolean }) {
  const view = useApp((state) => versionsShown(state));
  useApp((state) => `${state.board?.cards[id]?.title}\n${state.board?.cards[id]?.body}`);
  useApp((state) => state.historyChanged);
  useEffect(() => void rereadVersions(), []);
  if (!view) return null;
  return (
    <div className={`note versions${full ? " full" : ""}`}>
      <VersionBar view={view} />
      {view.merging ? (
        <MergeView key={`${view.merging.a}+${view.merging.b}`} draft={view.merging} />
      ) : view.content ? (
        <NoteFields
          key={view.shown}
          id={id}
          variant={full ? "full" : "panel"}
          readOnly
          shown={view.content}
          between={
            view.content.tags.length > 0 && (
              <div className="version-tags">
                {view.content.tags.map((tag) => (
                  <span key={tag} className="tag">
                    {tag}
                  </span>
                ))}
              </div>
            )
          }
        />
      ) : (
        !view.history.versions.length && (
          <p className="versions-empty">
            This note has no versions yet. Its next change makes the first.
          </p>
        )
      )}
    </div>
  );
}

function VersionBar({ view }: { view: VersionsView }) {
  const { history, shown, merging } = view;
  const older = stepVersion(history, shown, -1);
  const newer = stepVersion(history, shown, 1);
  const version = history.versions.find((other) => other.v === shown);
  const at = history.versions.findIndex((other) => other.v === shown);
  const head = shown === history.head;
  const tips = tipsOf(history);
  return (
    <div className="version-bar" role="toolbar" aria-label="Versions">
      <div className="version-row">
        <button
          type="button"
          className="icon-button"
          aria-label="Older version"
          data-tip={tipOf("Older version", "older-version")}
          disabled={!!merging || !older}
          onClick={() => {
            if (older) void showVersion(older);
          }}
        >
          <ChevronLeft size={16} />
        </button>
        <span className="version-label">
          <strong>{shown || "–"}</strong>
          <span className="version-count"> of {history.versions.length}</span>
        </span>
        <button
          type="button"
          className="icon-button"
          aria-label="Newer version"
          data-tip={tipOf("Newer version", "newer-version")}
          disabled={!!merging || !newer}
          onClick={() => {
            if (newer) void showVersion(newer);
          }}
        >
          <ChevronRight size={16} />
        </button>
        {version && (
          <span className="version-who">
            {authorWords(version.author)} · {versionWhen(version.at)}
            {version.parents.length > 0 &&
              ` · ${version.parents.length > 1 ? "merge of" : "from"} ${version.parents.join(" and ")}`}
            {version.copiedFrom && " · a copy"}
          </span>
        )}
        <span className="version-actions">
          {head ? (
            <span className="version-head">
              <Check size={13} /> What the note says now
            </span>
          ) : (
            !merging &&
            version && (
              <>
                <button
                  type="button"
                  className="icon-button primary make-head"
                  data-tip={tipOf(
                    "The note says what this version says; undo moves it back",
                    "make-head",
                  )}
                  onClick={() => void makeHead()}
                >
                  Make this the head
                </button>
                {history.head && !inHead(history, shown) && (
                  <button
                    type="button"
                    className="icon-button start-merge"
                    data-tip={`Merge ${shown} and the head ${history.head} into a new version`}
                    onClick={() => void startMerge()}
                  >
                    <GitMerge size={15} /> Merge
                  </button>
                )}
              </>
            )
          )}
          <button
            type="button"
            className="icon-button close-versions"
            aria-label="Back to the note"
            data-tip={tipOf("Back to the note", "close-versions")}
            onClick={closeVersions}
          >
            <X size={16} />
          </button>
        </span>
      </div>
      {tips.length > 1 && !merging && (
        <div className="version-branches">
          <span className="version-branches-label">Branches</span>
          {tips.map((tip) => (
            <button
              key={tip.v}
              type="button"
              className={`version-branch${tip.v === shown ? " active" : ""}`}
              aria-pressed={tip.v === shown}
              title={`${authorWords(tip.author)} · ${versionWhen(tip.at)}`}
              onClick={() => void showVersion(tip.v)}
            >
              {tip.v}
              {tip.v === history.head && <span className="version-branch-head"> head</span>}
            </button>
          ))}
        </div>
      )}
      {view.error && <p className="version-error">{view.error}</p>}
      {at < 0 && history.versions.length > 0 && (
        <p className="version-error">The version shown is gone from the history.</p>
      )}
    </div>
  );
}

function MergeView({ draft }: { draft: NonNullable<VersionsView["merging"]> }) {
  const [text, setText] = useState(draft.text);
  const [saving, setSaving] = useState(false);
  const conflicted = hasConflicts(text);
  return (
    <div className="merge">
      <p className="merge-intro">
        Merging <strong>{draft.b}</strong> into the head <strong>{draft.a}</strong>
        {draft.base ? `, both made from ${draft.base}` : ""}.{" "}
        {draft.conflicts
          ? `Both changed the same part in ${draft.conflicts === 1 ? "one place" : `${draft.conflicts} places`}: settle each between the <<<<<<< and >>>>>>> lines.`
          : "Nothing conflicts; check the merge and save it."}
      </p>
      <div className="merge-sides">
        <section>
          <h5>{draft.a}, the head</h5>
          <pre className="merge-side">{draft.ours}</pre>
        </section>
        <section>
          <h5>{draft.b}</h5>
          <pre className="merge-side">{draft.theirs}</pre>
        </section>
      </div>
      <h5>The merge</h5>
      <AutoTextarea
        className="merge-text"
        aria-label="The merged note, as Markdown"
        spellCheck={false}
        value={text}
        onChange={(event) => setText(event.target.value)}
        autoFocus
      />
      <div className="merge-actions">
        <button
          type="button"
          className="setting-action save-merge"
          disabled={conflicted || saving}
          title={
            conflicted
              ? "Settle every conflict first"
              : "A new version with both as parents; the note says it from now on"
          }
          onClick={async () => {
            setSaving(true);
            if (!(await saveMerge(text))) setSaving(false);
          }}
        >
          Save the merge
        </button>
        <button type="button" className="setting-action cancel-merge" onClick={cancelMerge}>
          Cancel
        </button>
        {conflicted && <span className="merge-left">Conflicts are still marked.</span>}
      </div>
    </div>
  );
}
