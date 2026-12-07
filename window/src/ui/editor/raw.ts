import { htmlSchema } from "@milkdown/kit/preset/commonmark";
import type { Node } from "@milkdown/kit/prose/model";
import type { EditorView, NodeViewConstructor } from "@milkdown/kit/prose/view";
import { $view } from "@milkdown/kit/utils";
import { rawBlockNode, rawInlineNode } from "./markdown";

function rawView(block: boolean): NodeViewConstructor {
  return (initial: Node, view: EditorView, getPos: () => number | undefined) => {
    let node = initial;
    const dom = document.createElement(block ? "div" : "span");
    dom.className = `raw-markdown${block ? " block" : ""}`;
    dom.title = "Markdown kept as written. Click to edit it.";
    dom.contentEditable = "false";
    const shown = () => {
      dom.textContent = node.attrs.value;
    };
    shown();

    let field: HTMLTextAreaElement | HTMLInputElement | null = null;
    const finish = (keep: boolean) => {
      if (!field) return;
      const value = field.value;
      field = null;
      const pos = getPos();
      shown();
      if (keep && value !== node.attrs.value && pos !== undefined)
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { value }));
      view.focus();
    };
    const edit = () => {
      if (field || !view.editable) return;
      field = document.createElement(block ? "textarea" : "input");
      field.className = "raw-markdown-field";
      field.value = node.attrs.value;
      field.spellcheck = false;
      if (field instanceof HTMLTextAreaElement)
        field.rows = Math.min(12, node.attrs.value.split("\n").length + 1);
      else field.size = Math.max(4, node.attrs.value.length);
      field.addEventListener("keydown", (event: Event) => {
        if (!(event instanceof KeyboardEvent)) return;
        event.stopPropagation();
        if (event.key === "Escape") finish(false);
        else if (event.key === "Enter" && (!block || event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          finish(true);
        }
      });
      field.addEventListener("blur", () => finish(true));
      dom.replaceChildren(field);
      field.focus();
    };
    dom.addEventListener("mousedown", (event) => {
      if (field) return;
      event.preventDefault();
      edit();
    });

    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        node = next;
        if (!field) shown();
        return true;
      },
      selectNode: () => dom.classList.add("selected"),
      deselectNode: () => dom.classList.remove("selected"),
      stopEvent: (event) => !!field || event.type === "mousedown",
      ignoreMutation: () => true,
      destroy: () => {
        field = null;
      },
    };
  };
}

export const rawBlockView = $view(rawBlockNode, () => rawView(true));
export const rawInlineView = $view(rawInlineNode, () => rawView(false));
export const htmlView = $view(htmlSchema.node, () => rawView(false));

export function editSelectedRaw(view: EditorView): boolean {
  const selected = view.state.selection as { node?: Node; from: number };
  if (
    !selected.node ||
    !(selected.node.type.name.startsWith("raw_") || selected.node.type.name === "html")
  )
    return false;
  const dom = view.nodeDOM(selected.from) as HTMLElement | null;
  dom?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  return !!dom;
}
