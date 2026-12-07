import type { EditorView } from "@milkdown/kit/prose/view";

const views = new WeakMap<Element, EditorView>();

export const addEditorView = (view: EditorView): void => void views.set(view.dom, view);

export function editorViewAt(element: Element): EditorView | null {
  const dom = element.closest(".ProseMirror");
  const view = dom ? views.get(dom) : undefined;
  return view && !view.isDestroyed ? view : null;
}
