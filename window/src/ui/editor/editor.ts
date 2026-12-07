import { CrepeBuilder } from "@milkdown/crepe/builder";
import { blockEdit } from "@milkdown/crepe/feature/block-edit";
import { cursor } from "@milkdown/crepe/feature/cursor";
import { imageBlock } from "@milkdown/crepe/feature/image-block";
import { linkTooltip } from "@milkdown/crepe/feature/link-tooltip";
import { listItem } from "@milkdown/crepe/feature/list-item";
import { placeholder } from "@milkdown/crepe/feature/placeholder";
import { table } from "@milkdown/crepe/feature/table";
import { toolbar } from "@milkdown/crepe/feature/toolbar";
import { editorViewCtx, parserCtx, serializerCtx } from "@milkdown/kit/core";
import type { Node } from "@milkdown/kit/prose/model";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { isAttachment } from "../../domain/attachments";
import { showNotice, storePicture } from "../../state/actions";
import { openAddress } from "../Markdown";
import { pictureUrl } from "../pictures";
import { blockBehaviour, leavesAtStart } from "./blocks";
import * as icon from "./icons";
import { noteLinkView } from "./links";
import { noteMarkdown, withoutEmptyParagraphs } from "./markdown";
import { editSelectedRaw, htmlView, rawBlockView, rawInlineView } from "./raw";
import { selectionLook } from "./selection";
import { byOwner, followTransaction, NoteText } from "./sync";

export interface EditorHooks {
  write(text: string): void;
  changed(): void;
  focused(focused: boolean): void;
  offerKey(event: KeyboardEvent): boolean;
  left(): void;
  leaveStart?(): boolean;
}

export interface NoteEditor {
  view: EditorView;
  follow(text: string): void;
  markdown(): string;
  destroy(): void;
}

const popupOpen = (root: HTMLElement): boolean =>
  !!root.querySelector(
    '.milkdown-slash-menu[data-show="true"], .milkdown-link-edit[data-show="true"], .milkdown-latex-inline-edit[data-show="true"]',
  );

export function opensOnClick(
  href: string,
  event: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean },
): boolean {
  if (event.altKey || event.shiftKey) return false;
  return event.metaKey || event.ctrlKey || isAttachment(href);
}

async function upload(file: File): Promise<string> {
  try {
    const line = await storePicture(file);
    return /\]\(([^)]+)\)$/.exec(line)?.[1] ?? "";
  } catch (error) {
    showNotice(`The picture could not be added: ${String(error).replace(/^Error: /, "")}`);
    throw error;
  }
}

const shownAddress = async (ref: string): Promise<string> => (await pictureUrl(ref)) ?? ref;

async function features(builder: CrepeBuilder, compact: boolean) {
  const { codeFeatures } = await import("./codeBlocks");
  builder
    .addFeature(cursor, { virtual: false })
    .addFeature(listItem, {
      bulletIcon: icon.bullet,
      checkBoxCheckedIcon: icon.checked,
      checkBoxUncheckedIcon: icon.unchecked,
    })
    .addFeature(linkTooltip, {
      linkIcon: icon.copy,
      editButton: icon.edit,
      removeButton: icon.remove,
      confirmButton: icon.confirm,
      inputPlaceholder: "Paste or type an address…",
    })
    .addFeature(imageBlock, {
      onUpload: upload,
      proxyDomURL: shownAddress,
      inlineImageIcon: icon.image,
      inlineConfirmButton: icon.confirm,
      inlineUploadButton: "Upload",
      inlineUploadPlaceholderText: "or paste an address",
      blockImageIcon: icon.imageAdd,
      blockConfirmButton: "Add",
      blockCaptionIcon: icon.caption,
      blockUploadButton: "Choose a picture",
      blockCaptionPlaceholderText: "Caption",
      blockUploadPlaceholderText: "or paste an address",
    })
    .addFeature(blockEdit, {
      blockHandle: { getOffset: () => 6 },
      handleAddIcon: icon.plus,
      handleDragIcon: icon.grip,
      textGroup: {
        label: "Text",
        text: { label: "Text", icon: icon.text },
        h1: { label: "Heading 1", icon: icon.h1 },
        h2: { label: "Heading 2", icon: icon.h2 },
        h3: { label: "Heading 3", icon: icon.h3 },
        h4: { label: "Heading 4", icon: icon.h4 },
        h5: { label: "Heading 5", icon: icon.h5 },
        h6: { label: "Heading 6", icon: icon.h6 },
        quote: { label: "Quote", icon: icon.quote },
        divider: { label: "Divider", icon: icon.divider },
      },
      listGroup: {
        label: "Lists",
        bulletList: { label: "Bulleted list", icon: icon.bullets },
        orderedList: { label: "Numbered list", icon: icon.numbers },
        taskList: { label: "Tasks", icon: icon.tasks },
      },
      advancedGroup: {
        label: "Insert",
        image: { label: "Picture", icon: icon.image },
        codeBlock: { label: "Code", icon: icon.codeBlock },
        table: { label: "Table", icon: icon.table },
        math: { label: "Maths", icon: icon.maths },
      },
    })
    .addFeature(placeholder, {
      text: compact ? "Write…" : "Write, or type / for blocks and [[ for a link",
      mode: "block",
    })
    .addFeature(toolbar, {
      boldIcon: icon.bold,
      italicIcon: icon.italic,
      strikethroughIcon: icon.strike,
      codeIcon: icon.code,
      linkIcon: icon.link,
      latexIcon: icon.maths,
    })
    .addFeature(codeFeatures.codeMirror, codeFeatures.codeMirrorConfig)
    .addFeature(table, {
      addRowIcon: icon.plus,
      addColIcon: icon.plus,
      deleteRowIcon: icon.remove,
      deleteColIcon: icon.remove,
      alignLeftIcon: icon.alignLeft,
      alignCenterIcon: icon.alignCenter,
      alignRightIcon: icon.alignRight,
      colDragHandleIcon: icon.grip,
      rowDragHandleIcon: icon.grip,
    })
    .addFeature(codeFeatures.latex, codeFeatures.latexConfig);
}

export async function createNoteEditor(
  root: HTMLElement,
  text: string,
  hooks: EditorHooks,
  compact = false,
): Promise<NoteEditor> {
  const builder = new CrepeBuilder({ root, defaultValue: text });
  await features(builder, compact);

  let note: NoteText | null = null;
  let owned = false;
  let markdownOf: (doc: Node) => string = () => "";
  let failed = false;
  const toWrite = (doc: Node): string | null => {
    try {
      return note ? note.written(markdownOf(doc)) : null;
    } catch (error) {
      if (!failed) {
        failed = true;
        console.error("The note could not be written as Markdown", error);
        showNotice("This change could not be saved; the note keeps its last saved text.");
      }
      return null;
    }
  };

  const bridge = $prose(
    () =>
      new Plugin({
        appendTransaction(transactions) {
          if (byOwner(transactions)) owned = true;
          return null;
        },
        view: () => ({
          update(view) {
            if (owned && note) {
              owned = false;
              const written = toWrite(view.state.doc);
              if (written !== null) hooks.write(written);
            }
            hooks.changed();
          },
        }),
        props: {
          attributes: {
            class: `md note-text rich-text${compact ? " compact card-body" : ""}`,
            spellcheck: "true",
          },
          handleKeyDown(view, event) {
            if (hooks.offerKey(event)) return true;
            if (
              (event.key === "ArrowUp" || event.key === "Backspace") &&
              !event.shiftKey &&
              !event.altKey &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.isComposing &&
              leavesAtStart(view, event.key) &&
              hooks.leaveStart?.()
            )
              return true;
            if (event.key === "Enter" && editSelectedRaw(view)) return true;
            if (event.key !== "Escape" || event.isComposing || popupOpen(root)) return false;
            if (!view.state.selection.empty) {
              view.dispatch(
                view.state.tr.setSelection(TextSelection.near(view.state.selection.$head)),
              );
              return true;
            }
            event.stopPropagation();
            view.dom.blur();
            hooks.left();
            return true;
          },
          handleClick(view, _pos, event) {
            const link = (event.target as HTMLElement).closest?.("a[href]");
            const href = link?.getAttribute("href") ?? "";
            if (!link || !opensOnClick(href, event)) return false;
            openAddress(href, view.dom);
            return true;
          },
          handlePaste(view, event) {
            const address = event.clipboardData?.getData("text/plain").trim() ?? "";
            const { from, to, empty, $from, $to } = view.state.selection;
            const linkMark = view.state.schema.marks.link;
            if (
              empty ||
              !linkMark ||
              !/^https?:\/\/\S+$/i.test(address) ||
              !$from.sameParent($to) ||
              $from.parent.type.spec.code
            )
              return false;
            view.dispatch(view.state.tr.addMark(from, to, linkMark.create({ href: address })));
            return true;
          },
          handleDOMEvents: {
            focus: () => void hooks.focused(true),
            blur: () => void hooks.focused(false),
          },
        },
      }),
  );

  builder.editor
    .use(noteMarkdown)
    .use(
      [
        noteLinkView,
        rawBlockView,
        rawInlineView,
        htmlView,
        selectionLook,
        bridge,
        blockBehaviour,
      ].flat(),
    );
  await builder.create();

  const { ctx } = builder.editor;
  const view = ctx.get(editorViewCtx);
  const serialize = ctx.get(serializerCtx);
  const parse = ctx.get(parserCtx);
  markdownOf = (doc) => serialize(withoutEmptyParagraphs(doc)).replace(/\n+$/, "");
  note = new NoteText(text, markdownOf(view.state.doc));
  const current = note;

  return {
    view,
    follow(next) {
      if (next === current.known || view.isDestroyed) return;
      const tr = followTransaction(view.state, parse(next));
      if (tr) view.dispatch(tr);
      current.reset(next, markdownOf(view.state.doc));
    },
    markdown: () => markdownOf(view.state.doc),
    destroy: () => void builder.destroy(),
  };
}
