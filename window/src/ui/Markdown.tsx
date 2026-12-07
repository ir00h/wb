import type { MouseEvent } from "react";
import { memo } from "react";
import type { Components, Options } from "react-markdown";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkMath from "remark-math";
import { attachmentName, isAttachment } from "../domain/attachments";
import { NOTE_REMARK } from "../domain/noteMarkdown";
import { hasMath, toggleTask } from "../domain/text";
import { updateCard } from "../state/actions";
import { openAttachment, openLink } from "../state/outside";
import { useApp } from "../state/store";
import { NoteLink, noteLinks } from "./NoteLink";
import { followLink } from "./navigate";
import { usePicture } from "./pictures";

function Picture({ source, alt }: { source: string; alt: string }) {
  const url = usePicture(source);
  return url ? (
    <img src={url} alt={alt} draggable={false} />
  ) : (
    <span className="picture-missing">{alt || "picture"}</span>
  );
}

const noop = () => {};

const components: Components = {
  img: ({ src, alt }) => <Picture source={typeof src === "string" ? src : ""} alt={alt ?? ""} />,
  a: ({ node, ...rest }) =>
    node?.properties?.dataNoteId === undefined ? (
      <a
        {...rest}
        title={
          rest.title ??
          (rest.href && isAttachment(rest.href) ? attachmentName(rest.href) : undefined)
        }
        draggable={false}
      />
    ) : (
      <NoteLink node={node} />
    ),
  li: ({ node, ...rest }) => <li {...rest} data-line={node?.position?.start.line} />,
  input: ({ node: _node, disabled: _disabled, checked, ...rest }) => (
    <input {...rest} checked={!!checked} onChange={noop} />
  ),
  table: ({ node: _node, ...rest }) => (
    <div className="table-scroll">
      <table {...rest} />
    </div>
  ),
};

type Plugins = Pick<Options, "remarkPlugins" | "rehypePlugins">;
const pluginSets = new Map<string, Plugins>();

function pluginsFor(text: string): Plugins {
  const math = hasMath(text);
  const code = /```|~~~/.test(text);
  const html = /<[a-z/!]/i.test(text);
  const links = text.includes("[[");
  const key = `${math}${code}${html}${links}`;
  const cached = pluginSets.get(key);
  if (cached) return cached;
  const plugins: Plugins = {
    remarkPlugins: [...NOTE_REMARK, ...(math ? [remarkMath] : [])],
    rehypePlugins: [
      ...(html ? [rehypeRaw, rehypeSanitize] : []),
      ...(math ? [rehypeKatex] : []),
      ...(code ? [rehypeHighlight] : []),
      ...(links ? [noteLinks] : []),
    ],
  };
  pluginSets.set(key, plugins);
  return plugins;
}

export function openAddress(address: string, within?: HTMLElement) {
  if (address.startsWith("#")) {
    const name = decodeURIComponent(address.slice(1));
    const target =
      within &&
      [...within.querySelectorAll("[id]")].find(
        (element) => element.id === name || element.id === `user-content-${name}`,
      );
    if (within?.closest(".live")) target?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  } else if (/^(https?:|mailto:)/i.test(address)) {
    void openLink(address);
  } else if (isAttachment(address)) {
    void openAttachment(address);
  }
}

function follow(link: HTMLAnchorElement, within: HTMLElement) {
  if (link.dataset.noteId !== undefined)
    void followLink(link.dataset.noteBoard || null, link.dataset.noteId);
  else openAddress(link.getAttribute("href") ?? "", within);
}

export const Markdown = memo(function Markdown({
  text,
  className,
  card,
}: {
  text: string;
  className?: string | undefined;
  card?: string | undefined;
}) {
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const link = target.closest("a");
    if (link) {
      event.preventDefault();
      event.stopPropagation();
      return follow(link, event.currentTarget);
    }
    if (target instanceof HTMLInputElement && target.type === "checkbox") {
      event.stopPropagation();
      const line = Number(target.closest("li")?.dataset.line);
      const body = card && useApp.getState().board?.cards[card]?.body;
      if (!card || !line || body === undefined) return event.preventDefault();
      updateCard(card, { body: toggleTask(body, line) });
    }
  };

  return (
    <div className={`md${className ? ` ${className}` : ""}`} onClick={onClick}>
      <ReactMarkdown {...pluginsFor(text)} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
