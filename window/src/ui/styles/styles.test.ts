import { describe, expect, it } from "vitest";
import sourceAppTsx from "../App.tsx?raw";
import sourceAutotextareaTsx from "../AutoTextarea.tsx?raw";
import sourceAddingTs from "../adding.ts?raw";
import sourceBoardmenuTsx from "../BoardMenu.tsx?raw";
import sourceBoardsettingsTsx from "../BoardSettings.tsx?raw";
import sourceCanvasTsx from "../Canvas.tsx?raw";
import sourceCanvasmenuTsx from "../CanvasMenu.tsx?raw";
import sourceCanvastoolsTsx from "../CanvasTools.tsx?raw";
import sourceCardviewTsx from "../CardView.tsx?raw";
import sourceCanvasmenustateTs from "../canvasMenuState.ts?raw";
import sourceChordsTs from "../chords.ts?raw";
import sourceClipboardTs from "../clipboard.ts?raw";
import sourceColourTs from "../colour.ts?raw";
import sourceCommandsTs from "../commands.ts?raw";
import sourceDialogTsx from "../Dialog.tsx?raw";
import sourceDragoutgripTsx from "../DragOutGrip.tsx?raw";
import sourceDragoutTs from "../dragOut.ts?raw";
import sourceDropzonesTs from "../dropZones.ts?raw";
import sourceEditorBlocksTs from "../editor/blocks.ts?raw";
import sourceEditorCodeblocksTs from "../editor/codeBlocks.ts?raw";
import sourceEditorEditorTs from "../editor/editor.ts?raw";
import sourceEditorIconsTs from "../editor/icons.ts?raw";
import sourceEditorLinksTsx from "../editor/links.tsx?raw";
import sourceEditorMarkdownTs from "../editor/markdown.ts?raw";
import sourceEditorRichnoteTsx from "../editor/RichNote.tsx?raw";
import sourceEditorRawTs from "../editor/raw.ts?raw";
import sourceEditorSelectionTs from "../editor/selection.ts?raw";
import sourceEditorSyncTs from "../editor/sync.ts?raw";
import sourceEditorviewsTs from "../editorViews.ts?raw";
import sourceFloatingTs from "../floating.ts?raw";
import sourceGesturesTs from "../gestures.ts?raw";
import sourceHuedotTsx from "../HueDot.tsx?raw";
import sourceHuepickerTsx from "../HuePicker.tsx?raw";
import sourceInputTs from "../input.ts?raw";
import sourceMarkdownTsx from "../Markdown.tsx?raw";
import sourceMarkdownkeysTs from "../markdownKeys.ts?raw";
import sourceMenuTsx from "../menu.tsx?raw";
import sourceNotefieldsTsx from "../NoteFields.tsx?raw";
import sourceNotelinkTsx from "../NoteLink.tsx?raw";
import sourceNoticeTsx from "../Notice.tsx?raw";
import sourceNavigateTs from "../navigate.ts?raw";
import sourceNotebodyTs from "../noteBody.ts?raw";
import sourceOutlineTsx from "../Outline.tsx?raw";
import sourceOverlaysTs from "../overlays.ts?raw";
import sourcePaletteTsx from "../Palette.tsx?raw";
import sourcePanelTsx from "../Panel.tsx?raw";
import sourcePicturesTs from "../pictures.ts?raw";
import sourcePopoverTs from "../popover.ts?raw";
import sourcePressesTs from "../presses.ts?raw";
import sourceSectionframeTsx from "../SectionFrame.tsx?raw";
import sourceSectionsettingsTsx from "../SectionSettings.tsx?raw";
import sourceShortcutsdialogTsx from "../ShortcutsDialog.tsx?raw";
import sourceSnapguidesTsx from "../SnapGuides.tsx?raw";
import sourceShortcutsTs from "../shortcuts.ts?raw";
import sourceSnappingTs from "../snapping.ts?raw";
import sourceTagfilterTsx from "../TagFilter.tsx?raw";
import sourceTileTsx from "../Tile.tsx?raw";
import sourceToolbarTsx from "../Toolbar.tsx?raw";
import sourceTooltipTsx from "../Tooltip.tsx?raw";
import sourceVersionsTsx from "../Versions.tsx?raw";
import sourceViewportTs from "../viewport.ts?raw";
import sheetBase from "./base.css?raw";
import sheetCanvas from "./canvas.css?raw";
import sheetChrome from "./chrome.css?raw";
import sheetDragout from "./dragout.css?raw";
import sheetEditor from "./editor.css?raw";
import sheetMarkdown from "./markdown.css?raw";
import sheetMenus from "./menus.css?raw";
import sheetPalette from "./palette.css?raw";
import sheetPanel from "./panel.css?raw";
import sheetTokens from "./tokens.css?raw";

const files: Record<string, string> = {
  "./base.css": sheetBase,
  "./canvas.css": sheetCanvas,
  "./chrome.css": sheetChrome,
  "./dragout.css": sheetDragout,
  "./editor.css": sheetEditor,
  "./markdown.css": sheetMarkdown,
  "./menus.css": sheetMenus,
  "./palette.css": sheetPalette,
  "./panel.css": sheetPanel,
  "./tokens.css": sheetTokens,
};
const sources: Record<string, string> = {
  "../App.tsx": sourceAppTsx,
  "../AutoTextarea.tsx": sourceAutotextareaTsx,
  "../BoardMenu.tsx": sourceBoardmenuTsx,
  "../BoardSettings.tsx": sourceBoardsettingsTsx,
  "../Canvas.tsx": sourceCanvasTsx,
  "../CanvasMenu.tsx": sourceCanvasmenuTsx,
  "../CanvasTools.tsx": sourceCanvastoolsTsx,
  "../CardView.tsx": sourceCardviewTsx,
  "../Dialog.tsx": sourceDialogTsx,
  "../DragOutGrip.tsx": sourceDragoutgripTsx,
  "../HueDot.tsx": sourceHuedotTsx,
  "../HuePicker.tsx": sourceHuepickerTsx,
  "../Markdown.tsx": sourceMarkdownTsx,
  "../NoteFields.tsx": sourceNotefieldsTsx,
  "../NoteLink.tsx": sourceNotelinkTsx,
  "../Notice.tsx": sourceNoticeTsx,
  "../Outline.tsx": sourceOutlineTsx,
  "../Palette.tsx": sourcePaletteTsx,
  "../Panel.tsx": sourcePanelTsx,
  "../SectionFrame.tsx": sourceSectionframeTsx,
  "../SectionSettings.tsx": sourceSectionsettingsTsx,
  "../ShortcutsDialog.tsx": sourceShortcutsdialogTsx,
  "../SnapGuides.tsx": sourceSnapguidesTsx,
  "../TagFilter.tsx": sourceTagfilterTsx,
  "../Tile.tsx": sourceTileTsx,
  "../Toolbar.tsx": sourceToolbarTsx,
  "../Tooltip.tsx": sourceTooltipTsx,
  "../Versions.tsx": sourceVersionsTsx,
  "../adding.ts": sourceAddingTs,
  "../canvasMenuState.ts": sourceCanvasmenustateTs,
  "../chords.ts": sourceChordsTs,
  "../clipboard.ts": sourceClipboardTs,
  "../colour.ts": sourceColourTs,
  "../commands.ts": sourceCommandsTs,
  "../dragOut.ts": sourceDragoutTs,
  "../dropZones.ts": sourceDropzonesTs,
  "../editor/RichNote.tsx": sourceEditorRichnoteTsx,
  "../editor/blocks.ts": sourceEditorBlocksTs,
  "../editor/codeBlocks.ts": sourceEditorCodeblocksTs,
  "../editor/editor.ts": sourceEditorEditorTs,
  "../editor/icons.ts": sourceEditorIconsTs,
  "../editor/links.tsx": sourceEditorLinksTsx,
  "../editor/markdown.ts": sourceEditorMarkdownTs,
  "../editor/raw.ts": sourceEditorRawTs,
  "../editor/selection.ts": sourceEditorSelectionTs,
  "../editor/sync.ts": sourceEditorSyncTs,
  "../editorViews.ts": sourceEditorviewsTs,
  "../floating.ts": sourceFloatingTs,
  "../gestures.ts": sourceGesturesTs,
  "../input.ts": sourceInputTs,
  "../markdownKeys.ts": sourceMarkdownkeysTs,
  "../menu.tsx": sourceMenuTsx,
  "../navigate.ts": sourceNavigateTs,
  "../noteBody.ts": sourceNotebodyTs,
  "../overlays.ts": sourceOverlaysTs,
  "../pictures.ts": sourcePicturesTs,
  "../popover.ts": sourcePopoverTs,
  "../presses.ts": sourcePressesTs,
  "../shortcuts.ts": sourceShortcutsTs,
  "../snapping.ts": sourceSnappingTs,
  "../viewport.ts": sourceViewportTs,
};
const sheets = Object.keys(files).map((path) => path.slice(2));
const read = (name: string) => files[`./${name}`] ?? "";
const code = (name: string) => read(name).replace(/\/\*[\s\S]*?\*\//g, "");

describe("colour roles", () => {
  it("reads the style sheets", () => {
    expect(sheets).toContain("tokens.css");
    expect(sheets).toContain("canvas.css");
  });

  it("turns a hue into a colour only in tokens.css", () => {
    const outside = sheets.filter((name) => name !== "tokens.css" && /\bhsla?\(/.test(code(name)));
    expect(outside).toEqual([]);
  });

  it("leaves colour formulas out of the components, which set only --hue", () => {
    const components = sources;
    expect(Object.keys(components)).toContain("../colour.ts");
    const formulas = Object.entries(components).filter(([, text]) =>
      /\bhsla?\(|--(tag|tile|board)-hue\b/.test(text),
    );
    expect(formulas.map(([path]) => path)).toEqual([]);
  });

  it("sets a colour only through --hue, never an older per-component name", () => {
    const old = sheets.filter((name) => /--(tag|tile|board)-hue\b/.test(code(name)));
    expect(old).toEqual([]);
  });

  it("derives every role it names in tokens.css", () => {
    const declared = new Set(
      [...code("tokens.css").matchAll(/(--hue-[a-z-]+)\s*:/g)].map((match) => match[1]),
    );
    const used = new Set(
      sheets.flatMap((name) =>
        [...code(name).matchAll(/var\((--hue-[a-z-]+)/g)].map((match) => match[1]),
      ),
    );
    const missing = [...used].filter(
      (role) => !declared.has(role) && role !== "--hue-saturation" && role !== "--hue-lightness",
    );
    expect(missing).toEqual([]);
  });
});
