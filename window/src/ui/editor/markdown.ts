import { imageBlockSchema } from "@milkdown/kit/component/image-block";
import {
  InitReady,
  remarkPluginsCtx,
  remarkStringifyOptionsCtx,
  schemaTimerCtx,
} from "@milkdown/kit/core";
import type { Ctx, MilkdownPlugin } from "@milkdown/kit/ctx";
import { createTimer } from "@milkdown/kit/ctx";
import { hardbreakSchema, linkSchema } from "@milkdown/kit/preset/commonmark";
import { InputRule } from "@milkdown/kit/prose/inputrules";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Fragment } from "@milkdown/kit/prose/model";
import { $inputRule, $node } from "@milkdown/kit/utils";
import { gfmTableToMarkdown } from "mdast-util-gfm-table";
import { defaultHandlers } from "mdast-util-to-markdown";
import remarkGfm from "remark-gfm";
import remarkInlineLinks from "remark-inline-links";
import { attachmentName, isAttachment } from "../../domain/attachments";
import { escapeText } from "../../domain/escape";
import { parseLinks } from "../../domain/links";
import { GFM_STYLE, joinAdjacentLists, remarkJoinLists } from "../../domain/noteMarkdown";
import { MARKDOWN_STYLE } from "../../domain/preserve";

const KNOWN = new Set([
  "root",
  "paragraph",
  "heading",
  "thematicBreak",
  "blockquote",
  "list",
  "listItem",
  "html",
  "code",
  "text",
  "emphasis",
  "strong",
  "inlineCode",
  "break",
  "link",
  "image",
  "delete",
  "table",
  "tableRow",
  "tableCell",
  "footnoteReference",
  "footnoteDefinition",
  "math",
  "inlineMath",
  "noteLink",
]);
const FLOW = new Set(["root", "blockquote", "listItem", "footnoteDefinition"]);
const NOT_LINKED = new Set(["inlineCode", "code", "link", "math", "inlineMath", "html"]);

type MdPoint = { offset?: number | undefined };
type MdNode = {
  type: string;
  value?: string | undefined;
  children?: MdNode[] | undefined;
  position?: { start: MdPoint; end: MdPoint } | undefined;
};

function splitLinks(text: string): MdNode[] | null {
  const links = parseLinks(text);
  if (!links.length) return null;
  const out: MdNode[] = [];
  let at = 0;
  for (const link of links) {
    if (link.start > at) out.push({ type: "text", value: text.slice(at, link.start) });
    out.push({ type: "noteLink", value: text.slice(link.start, link.end) });
    at = link.end;
  }
  if (at < text.length) out.push({ type: "text", value: text.slice(at) });
  return out;
}

function remarkNoteMarkdown() {
  return (tree: MdNode, file: { value?: unknown }) => {
    const source = typeof file.value === "string" ? file.value : "";
    const visit = (node: MdNode) => {
      if (!node.children || NOT_LINKED.has(node.type)) return;
      const children: MdNode[] = [];
      for (const child of node.children) {
        if (!KNOWN.has(child.type)) {
          const start = child.position?.start.offset;
          const end = child.position?.end.offset;
          const raw =
            start !== undefined && end !== undefined
              ? source.slice(start, end)
              : String(child.value ?? "");
          children.push({
            type: FLOW.has(node.type) ? "rawBlock" : "rawInline",
            value: raw,
            position: child.position,
          });
        } else if (child.type === "text" && child.value?.includes("[["))
          children.push(...(splitLinks(child.value) ?? [child]));
        else {
          visit(child);
          children.push(child);
        }
      }
      node.children = children;
    };
    visit(tree);
  };
}

const NoteMarkdownReady = createTimer("NoteMarkdownReady");

const noteMarkdownFirst: MilkdownPlugin = (ctx: Ctx) => {
  ctx.record(NoteMarkdownReady);
  ctx.update(schemaTimerCtx, (timers) => [...timers, NoteMarkdownReady]);
  return async () => {
    await ctx.wait(InitReady);
    await new Promise((resolve) => setTimeout(resolve, 0));
    ctx.update(remarkPluginsCtx, (steps) => [
      { plugin: remarkNoteMarkdown, options: {} } as never,
      ...steps
        .filter((step) => step.plugin !== remarkInlineLinks)
        .map((step) =>
          step.plugin === remarkGfm
            ? { ...step, options: { ...(step.options as object), ...GFM_STYLE } }
            : step,
        ),
      { plugin: remarkJoinLists, options: {} } as never,
    ]);
    ctx.done(NoteMarkdownReady);
    return () => {
      ctx.clearTimer(NoteMarkdownReady);
    };
  };
};

function withChildren<T extends MdNode>(node: T): T {
  if (node.children) node.children.forEach(withChildren);
  else if (CONTAINERS.has(node.type)) node.children = [];
  return node;
}
const CONTAINERS = new Set([
  "root",
  "blockquote",
  "list",
  "listItem",
  "footnoteDefinition",
  "paragraph",
  "heading",
  "tableCell",
  "tableRow",
  "table",
  "emphasis",
  "strong",
  "delete",
  "link",
]);

const gfmTable = gfmTableToMarkdown(GFM_STYLE).handlers?.table;
if (!gfmTable) throw new Error("The GFM table writer is missing");
const tableHandler = gfmTable;

const writerStyle: MilkdownPlugin = (ctx: Ctx) => {
  ctx.update(remarkStringifyOptionsCtx, (options) => ({
    ...options,
    ...MARKDOWN_STYLE,
    handlers: {
      ...options.handlers,
      root: (...[node, ...rest]: Parameters<typeof defaultHandlers.root>) => {
        joinAdjacentLists(withChildren(node));
        return defaultHandlers.root(node, ...rest);
      },
      text: (
        node: { value: string },
        _parent: unknown,
        state: { stack: string[] },
        info: { before: string; after: string },
      ) =>
        escapeText(node.value, {
          before: info.before,
          after: info.after,
          cell: state.stack.includes("tableCell"),
          label: state.stack.includes("label"),
        }),
      break: () => "  \n",
      link: (...args: Parameters<typeof defaultHandlers.link>) => {
        const [node, , state, info] = args;
        const firstChild = node.children[0];
        const only =
          firstChild && node.children.length === 1 && firstChild.type === "text"
            ? firstChild.value
            : null;
        const bare =
          only === node.url &&
          !node.title &&
          /^https?:\/\/[^\s<>*_~`[\]]+$/.test(node.url) &&
          !state.stack.includes("label") &&
          (!info.after || /[\s)\].,;:!?'"]/.test(info.after));
        return bare ? node.url : defaultHandlers.link(...args);
      },
      table: (...args: Parameters<typeof tableHandler>) =>
        tableHandler(...args).replace(
          /^([^\n]*)\n([^\n]*)/,
          (_, head: string, row: string) =>
            `${head}\n${row.replace(/(:?)-+(:?)/g, (_m: string, left: string, right: string) => `${left}---${right}`)}`,
        ),
    } as typeof options.handlers,
  }));
  return () => {};
};

const pictureWords = imageBlockSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx);
  return {
    ...base,
    attrs: { ...base.attrs, alt: { default: "", validate: "string" } },
    parseMarkdown: {
      match: base.parseMarkdown.match,
      runner: (state, node, type) => {
        const alt = String(node.alt ?? "");
        const ratio = Number(alt);
        state.addNode(type, {
          src: String(node.url ?? ""),
          caption: String(node.title ?? ""),
          ratio: alt && Number.isFinite(ratio) && ratio > 0 ? ratio : 1,
          alt: alt && Number.isFinite(ratio) ? "" : alt,
        });
      },
    },
    toMarkdown: {
      match: base.toMarkdown.match,
      runner: (state, node) => {
        state.openNode("paragraph");
        const sized = Math.abs(Number(node.attrs.ratio) - 1) > 0.005;
        state.addNode("image", undefined, undefined, {
          title: node.attrs.caption || null,
          url: node.attrs.src,
          alt: sized ? Number(node.attrs.ratio).toFixed(2) : node.attrs.alt,
        });
        state.closeNode();
      },
    },
  };
});

export const noteLinkNode = $node("note_link", () => ({
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  attrs: { raw: { default: "" } },
  parseDOM: [
    {
      tag: "span[data-note-link]",
      getAttrs: (dom) => ({ raw: (dom as HTMLElement).dataset.noteLink ?? "" }),
    },
  ],
  toDOM: (node) => [
    "span",
    { "data-note-link": node.attrs.raw, class: "note-link-atom" },
    node.attrs.raw,
  ],
  leafText: (node) => node.attrs.raw,
  parseMarkdown: {
    match: (node) => node.type === "noteLink",
    runner: (state, node, type) => {
      state.addNode(type, { raw: String(node.value) });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "note_link",
    runner: (state, node) => {
      state.addNode("html", undefined, node.attrs.raw);
    },
  },
}));

export const noteLinkTyped = $inputRule(
  (ctx) =>
    new InputRule(/\[\[([^[\]\n]+)\]\]$/, (state, match, start, end) => {
      const [link] = parseLinks(match[0]);
      if (!link) return null;
      return state.tr.replaceWith(start, end, noteLinkNode.type(ctx).create({ raw: match[0] }));
    }),
);

export const rawBlockNode = $node("raw_block", () => ({
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  attrs: { value: { default: "" } },
  parseDOM: [
    {
      tag: "div[data-raw]",
      getAttrs: (dom) => ({ value: (dom as HTMLElement).dataset.raw ?? "" }),
    },
  ],
  toDOM: (node) => [
    "div",
    { "data-raw": node.attrs.value, class: "raw-markdown block" },
    node.attrs.value,
  ],
  parseMarkdown: {
    match: (node) => node.type === "rawBlock",
    runner: (state, node, type) => {
      state.addNode(type, { value: String(node.value) });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "raw_block",
    runner: (state, node) => {
      state.addNode("html", undefined, node.attrs.value);
    },
  },
}));

export const rawInlineNode = $node("raw_inline", () => ({
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  attrs: { value: { default: "" } },
  parseDOM: [
    {
      tag: "span[data-raw]",
      getAttrs: (dom) => ({ value: (dom as HTMLElement).dataset.raw ?? "" }),
    },
  ],
  toDOM: (node) => [
    "span",
    { "data-raw": node.attrs.value, class: "raw-markdown" },
    node.attrs.value,
  ],
  leafText: (node) => node.attrs.value,
  parseMarkdown: {
    match: (node) => node.type === "rawInline",
    runner: (state, node, type) => {
      state.addNode(type, { value: String(node.value) });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "raw_inline",
    runner: (state, node) => {
      state.addNode("html", undefined, node.attrs.value);
    },
  },
}));

export const lineBreaks = hardbreakSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx);
  return {
    ...base,
    parseDOM: [
      { tag: 'br[data-is-inline="true"]', getAttrs: () => ({ isInline: true }) },
      ...(base.parseDOM ?? []),
    ],
    toDOM: (node) => [
      "br",
      { "data-type": "hardbreak", "data-is-inline": String(node.attrs.isInline) },
    ],
  };
});

export const attachmentLinks = linkSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx);
  return {
    ...base,
    toDOM: (mark, inline) => {
      const dom = base.toDOM?.(mark, inline) as [string, Record<string, string>, ...unknown[]];
      const href = String(mark.attrs.href ?? "");
      if (!isAttachment(href)) return dom;
      const [tag, attrs, ...rest] = dom;
      return [
        tag,
        { ...attrs, class: "attachment", title: mark.attrs.title || attachmentName(href) },
        ...rest,
      ] as never;
    },
  };
});

export function withoutEmptyParagraphs(node: ProseNode): ProseNode {
  if (node.isLeaf || node.isTextblock) return node;
  const kept: ProseNode[] = [];
  let changed = false;
  node.forEach((child) => {
    if (child.type.name === "paragraph" && child.content.size === 0) {
      changed = true;
      return;
    }
    const next = withoutEmptyParagraphs(child);
    if (next !== child) changed = true;
    kept.push(next);
  });
  return changed ? node.copy(Fragment.from(kept)) : node;
}

export const noteMarkdown: MilkdownPlugin[] = [
  noteMarkdownFirst,
  writerStyle,
  noteLinkNode,
  noteLinkTyped,
  rawBlockNode,
  rawInlineNode,
  lineBreaks,
  pictureWords,
  attachmentLinks,
].flat();
