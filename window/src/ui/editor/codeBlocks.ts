import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { codeMirror } from "@milkdown/crepe/feature/code-mirror";
import { latex } from "@milkdown/crepe/feature/latex";
import { chevronDown, clear, copy, edit, hide, search } from "./icons";

const highlight = HighlightStyle.define([
  { tag: [tags.comment, tags.quote], color: "#6f7785", fontStyle: "italic" },
  {
    tag: [
      tags.keyword,
      tags.literal,
      tags.bool,
      tags.null,
      tags.meta,
      tags.modifier,
      tags.operatorKeyword,
    ],
    color: "#c39ef5",
  },
  { tag: [tags.string, tags.regexp, tags.special(tags.string), tags.inserted], color: "#9bd49b" },
  { tag: [tags.number, tags.atom, tags.unit], color: "#e0a66a" },
  {
    tag: [
      tags.function(tags.variableName),
      tags.definition(tags.variableName),
      tags.heading,
      tags.attributeName,
      tags.propertyName,
      tags.className,
    ],
    color: "#9eb8fa",
  },
  {
    tag: [tags.typeName, tags.standard(tags.variableName), tags.tagName, tags.namespace],
    color: "#7fcfd6",
  },
  { tag: tags.deleted, color: "#e07a7a" },
  { tag: tags.invalid, color: "#e07a7a" },
  { tag: tags.link, color: "#9eb8fa", textDecoration: "underline" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strong, fontWeight: "650" },
]);

const look = EditorView.theme(
  {
    "&": { backgroundColor: "transparent", color: "var(--text)", fontSize: "0.87em" },
    ".cm-content": { fontFamily: "var(--mono)", caretColor: "var(--accent)", padding: "0" },
    ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.45" },
    ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "var(--dim)" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "transparent" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
      backgroundColor: "var(--selection)",
    },
    ".cm-cursor": { borderLeftColor: "var(--accent)" },
    ".cm-matchingBracket": { backgroundColor: "#ffffff1a", outline: "none" },
    ".cm-tooltip": {
      backgroundColor: "var(--surface-2)",
      border: "1px solid var(--menu-line)",
      borderRadius: "var(--radius-md)",
    },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
      backgroundColor: "var(--item-active)",
      color: "var(--text)",
    },
  },
  { dark: true },
);

export const codeFeatures = {
  codeMirror,
  codeMirrorConfig: {
    languages,
    theme: [look, syntaxHighlighting(highlight)],
    expandIcon: chevronDown,
    searchIcon: search,
    clearSearchIcon: clear,
    searchPlaceholder: "Find a language",
    noResultText: "No such language",
    copyText: "Copy",
    copyIcon: copy,
    previewToggleIcon: (previewOnly: boolean) => (previewOnly ? edit : hide),
    previewToggleText: (previewOnly: boolean) => (previewOnly ? "Edit" : "Hide"),
    previewLabel: "Preview",
    previewOnlyByDefault: true,
  },
  latex,
  latexConfig: { katexOptions: { throwOnError: false } },
};
