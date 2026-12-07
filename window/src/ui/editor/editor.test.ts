import { TextSelection } from "@milkdown/kit/prose/state";
import { describe, expect, it, vi } from "vitest";
import { markdownFixtures } from "../../domain/fixtures/markdown";
import { createNoteEditor, opensOnClick } from "./editor";

globalThis.IntersectionObserver ??= class implements IntersectionObserver {
  readonly root = null;
  readonly rootMargin = "";
  readonly scrollMargin = "";
  readonly thresholds: readonly number[] = [];
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
};

const fixtures = markdownFixtures;

async function open(text: string, leaveStart?: () => boolean) {
  const writes: string[] = [];
  const place = document.createElement("div");
  document.body.append(place);
  const editor = await createNoteEditor(place, text, {
    write: (t) => writes.push(t),
    changed() {},
    focused() {},
    offerKey: () => false,
    left() {},
    ...(leaveStart ? { leaveStart } : {}),
  });
  return {
    editor,
    writes,
    close: () => {
      editor.destroy();
      place.remove();
    },
  };
}

function press(
  view: import("@milkdown/kit/prose/view").EditorView,
  key: string,
  options: KeyboardEventInit = {},
): boolean {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
  return !!view.someProp("handleKeyDown", (handle) => handle(view, event));
}

function findText(doc: import("@milkdown/kit/prose/model").Node, words: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(words)) at = pos + node.text?.indexOf(words);
    return at < 0;
  });
  return at;
}

describe("the editor and the note’s Markdown", () => {
  for (const [name, text] of Object.entries(fixtures)) {
    it(`writes nothing for ${name} opened, clicked into and closed`, async () => {
      const { editor, writes, close } = await open(text);
      const { view } = editor;
      view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
      view.dispatch(view.state.tr.setSelection(TextSelection.atStart(view.state.doc)));
      expect(writes).toEqual([]);
      close();
    });
  }

  it("writes only the block that was typed into", async () => {
    const text =
      "* star list\n* second\n\nA paragraph with __strong__ words.\n\n\n|a|b|\n|-|-|\n|1|2|";
    const { editor, writes, close } = await open(text);
    const { view } = editor;
    const at = findText(view.state.doc, "paragraph");
    view.dispatch(view.state.tr.insertText("sentence", at, at + "paragraph".length));
    expect(writes[writes.length - 1]).toBe(
      text.replace("A paragraph with __strong__", "A sentence with __strong__"),
    );
    close();
  });

  it("writes a tick as [x] in that item only, and keeps note links as written", async () => {
    const text = "* [ ] one [[n1|First]]\n* [ ] two";
    const { editor, writes, close } = await open(text);
    const { view } = editor;
    let item = -1;
    view.state.doc.descendants((node, pos) => {
      if (item < 0 && node.type.name === "list_item") item = pos;
      return item < 0;
    });
    view.dispatch(view.state.tr.setNodeAttribute(item, "checked", true));
    expect(writes[writes.length - 1]).toBe("* [x] one [[n1|First]]\n* [ ] two");
    close();
  });

  const constructs = [
    "## A heading",
    "Setext heading\n==============",
    "Some **bold**, *italic*, ~~struck~~ and `code`.",
    "Underscores: __strong__ and _em_, snake_case and a #tag, 2 * 3.",
    "A line\nbreak, two spaces  \nand a backslash\\\nbreak.",
    'A [link](https://example.com "title"), a bare https://example.org, an <https://example.net> and a [file](files/n1/a.html).',
    "- one\n- two\n  - nested\n- three",
    "* star\n* bullets",
    "+ plus\n+ bullets",
    "1) parens\n2) too",
    "7. from seven\n8. on",
    "-   wide\n-   indent",
    "- top\n    - four spaces in\n        - deeper",
    "- [ ] open\n- [x] done",
    "- item\n\n  second paragraph\n\n- loose",
    "> A quote\n> over two lines.",
    "> - quoted list\n>\n> > nested quote",
    "```ts\nconst x = 1;\n```",
    '~~~python\nprint("x")\n~~~',
    "    indented code",
    "| Name | Value |\n| --- | ---: |\n| a | 1 |",
    "|a|b|\n|-|:-:|\n|1|2|",
    "***",
    "![a picture](assets/p.png)",
    "Inline maths $x^2$.",
    "$$\n\\int_0^1 x\\,dx\n$$",
    "A footnote[^1] and <kbd>Cmd</kbd>.\n\n[^1]: The footnote text.",
    "Not a footnote: [^2].",
    "<details>\n<summary>More</summary>\n\nHidden *text*.\n\n</details>",
    "<!-- a comment -->",
    "Read [the docs][ref].\n\n[ref]: https://example.com",
    "Links: [[n2]], [[n3|a label]], [[other-board#k81x2a]] and [[ spaced ]].",
    "Files: [the exam](<files/n1/G1 (AE).pdf>) and [notes](files/n1/notes%20v2.md).",
  ];
  for (const construct of constructs) {
    it(`keeps ${JSON.stringify(construct.slice(0, 40))} as written while another block is edited`, async () => {
      const text = `Typed here.\n\n${construct}`;
      const { editor, writes, close } = await open(text);
      expect(writes).toEqual([]);
      const { view } = editor;
      view.dispatch(
        view.state.tr.insertText(
          " More",
          findText(view.state.doc, "Typed here") + "Typed here".length,
        ),
      );
      expect(writes[writes.length - 1]).toBe(`Typed here More.\n\n${construct}`);
      close();
    });
  }

  it("shows a change from outside without writing it back", async () => {
    const { editor, writes, close } = await open("First words.\n\nSecond.");
    editor.follow("First words.\n\nChanged outside.");
    expect(editor.view.state.doc.textContent).toContain("Changed outside.");
    expect(writes).toEqual([]);
    close();
  });

  it("draws one caret, the browser’s own", async () => {
    const { editor, close } = await open("Some words.");
    editor.view.focus();
    editor.view.dispatch(
      editor.view.state.tr.setSelection(TextSelection.atEnd(editor.view.state.doc)),
    );
    expect(editor.view.dom.classList.contains("virtual-cursor-enabled")).toBe(false);
    expect(editor.view.dom.querySelector(".prosemirror-virtual-cursor")).toBeNull();
    close();
  });

  it("writes an empty item in the middle of a list as its bare marker", async () => {
    const { editor, writes, close } = await open("- one\n- three");
    const { view } = editor;
    const at = findText(view.state.doc, "one") + 3;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    expect(press(view, "Enter")).toBe(true);
    expect(writes[writes.length - 1]).toBe("- one\n-\n- three");
    close();
  });
});

function caretAt(view: import("@milkdown/kit/prose/view").EditorView, words: string, end = false) {
  const at = findText(view.state.doc, words) + (end ? words.length : 0);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
}

const caretLine = (view: import("@milkdown/kit/prose/view").EditorView) => [
  view.state.selection.$head.parent.textContent,
  view.state.selection.$head.parentOffset,
];

describe("links to attached files", () => {
  it("are drawn as attachments, naming the file on hover", async () => {
    const { editor, close } = await open(
      "See [the exam](<files/n1/G1 (AE).pdf>) and [a site](https://example.com).",
    );
    const [file, site] = [...editor.view.dom.querySelectorAll("a")];
    if (!file || !site) throw new Error("links missing");
    expect(file.classList.contains("attachment")).toBe(true);
    expect(file.getAttribute("title")).toBe("G1 (AE).pdf");
    expect(file.getAttribute("href")).toBe("files/n1/G1 (AE).pdf");
    expect(site.classList.contains("attachment")).toBe(false);
    close();
  });

  it("open with a plain click; web addresses with Cmd-click; Option-click places the caret", () => {
    const click = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(opensOnClick("files/n1/G1 (AE).pdf", click)).toBe(true);
    expect(opensOnClick("files/n1/a.pdf", { ...click, altKey: true })).toBe(false);
    expect(opensOnClick("https://example.com", click)).toBe(false);
    expect(opensOnClick("https://example.com", { ...click, metaKey: true })).toBe(true);
  });
});

describe("blocks under the keys", () => {
  it("Backspace at the start of an item makes it a plain line, and again joins it to the line above", async () => {
    const { editor, writes, close } = await open("- one\n- two\n- three");
    const { view } = editor;
    caretAt(view, "two");
    expect(press(view, "Backspace")).toBe(true);
    expect(writes[writes.length - 1]).toBe("- one\n\ntwo\n\n- three");
    expect(caretLine(view)).toEqual(["two", 0]);
    expect(press(view, "Backspace")).toBe(true);
    expect(writes[writes.length - 1]).toBe("- onetwo\n- three");
    expect(caretLine(view)).toEqual(["onetwo", 3]);
    close();
  });

  it("Enter then Backspace twice in a list goes back to the end of the item above", async () => {
    const { editor, writes, close } = await open("- one\n- three");
    const { view } = editor;
    caretAt(view, "one", true);
    press(view, "Enter");
    expect(writes[writes.length - 1]).toBe("- one\n-\n- three");
    press(view, "Backspace");
    expect(caretLine(view)).toEqual(["", 0]);
    expect(view.state.selection.$head.node(-1).type.name).toBe("doc");
    press(view, "Backspace");
    expect(caretLine(view)).toEqual(["one", 3]);
    expect(writes[writes.length - 1]).toBe("- one\n- three");
    expect(view.state.doc.firstChild?.childCount).toBe(2);
    close();
  });

  it("Backspace at the start of a line after a list joins it to the last item", async () => {
    const { editor, writes, close } = await open("- a\n- b\n\nwords");
    const { view } = editor;
    caretAt(view, "words");
    press(view, "Backspace");
    expect(writes[writes.length - 1]).toBe("- a\n- bwords");
    close();
  });

  it("Backspace at the start of a nested item moves it out one level", async () => {
    const { editor, writes, close } = await open("- a\n  - b\n- c");
    const { view } = editor;
    caretAt(view, "b");
    press(view, "Backspace");
    expect(writes[writes.length - 1]).toBe("- a\n- b\n- c");
    close();
  });

  it("reads two lists of a kind that touch as one, and writes them as one when edited", async () => {
    const { editor, writes, close } = await open("- a\n\n* b\n\nText.");
    const { view } = editor;
    expect(view.state.doc.firstChild?.childCount).toBe(2);
    expect(writes).toEqual([]);
    caretAt(view, "b", true);
    view.dispatch(view.state.tr.insertText("c"));
    expect(writes[writes.length - 1]).toBe("- a\n- bc\n\nText.");
    close();
  });

  it("joins a list made next to another, and keeps tasks apart from bullets", async () => {
    const { editor, writes, close } = await open("- a\n\nb\n\n* c\n\n- [ ] task");
    const { view } = editor;
    caretAt(view, "b");
    press(view, "Backspace");
    press(view, "Enter");
    expect(writes[writes.length - 1]).toBe("- a\n- b\n- c\n\n* [ ] task");
    close();
  });

  it("ArrowUp and Backspace at the very start leave the note at its top, to the title", async () => {
    let left = 0;
    const { editor, writes, close } = await open("- a\n\nWords.", () => {
      left++;
      return true;
    });
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(TextSelection.atStart(view.state.doc)));
    press(view, "Backspace");
    expect(left).toBe(0);
    expect(writes[writes.length - 1]).toBe("a\n\nWords.");
    press(view, "Backspace");
    expect(left).toBe(1);
    view.endOfTextblock = () => true;
    press(view, "ArrowUp");
    expect(left).toBe(2);
    caretAt(view, "Words");
    press(view, "Backspace");
    expect(left).toBe(2);
    expect(writes[writes.length - 1]).toBe("aWords.");
    close();
  });

  it("Tab nests an item, and does nothing in a line of words", async () => {
    const { editor, writes, close } = await open("Words.\n\n- a\n- b");
    const { view } = editor;
    caretAt(view, "Words");
    expect(press(view, "Tab")).toBe(true);
    expect(writes).toEqual([]);
    caretAt(view, "b");
    press(view, "Tab");
    expect(writes[writes.length - 1]).toBe("Words.\n\n- a\n  - b");
    close();
  });
});

function random(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

describe("every document reachable by Enter, Backspace and Tab", () => {
  const texts = {
    ...fixtures,
    lists:
      "- one\n- two\n  - nested\n- three\n\n1. first\n2. second\n\n- [ ] task\n- [x] done\n\nA paragraph.",
  };
  const steps: [string, (view: import("@milkdown/kit/prose/view").EditorView) => void][] = [
    ["Enter", (view) => void press(view, "Enter")],
    ["Backspace", (view) => void press(view, "Backspace")],
    ["Tab", (view) => void press(view, "Tab")],
    ["Shift-Tab", (view) => void press(view, "Tab", { shiftKey: true })],
    ["type", (view) => view.dispatch(view.state.tr.insertText("x"))],
  ];
  for (const [name, text] of Object.entries(texts)) {
    it(`is written, and read back the same, from ${name}`, async () => {
      const failed = vi.spyOn(console, "error");
      for (let seed = 1; seed <= 6; seed++) {
        const next = random(seed);
        const { editor, close } = await open(text);
        const { view } = editor;
        const done: string[] = [];
        for (let step = 0; step < 25; step++) {
          if (step % 5 === 0) {
            const at = Math.floor(next() * (view.state.doc.content.size + 1));
            view.dispatch(
              view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at))),
            );
            done.push(`caret ${view.state.selection.head}`);
          }
          const picked = steps[Math.floor(next() * steps.length)];
          if (!picked) continue;
          const [key, act] = picked;
          act(view);
          done.push(key);
          expect(() => editor.markdown(), `seed ${seed}: ${done.join(", ")}`).not.toThrow();
        }
        const written = editor.markdown();
        const again = await open(written);
        const reread = again.editor.markdown();
        const words = (text: string) =>
          text
            .replace(/^[> ]+$/gm, "")
            .replace(/\s+/g, " ")
            .trim();
        expect(words(reread), `seed ${seed}: ${done.join(", ")}`).toBe(words(written));
        const third = await open(reread);
        expect(third.editor.markdown(), `seed ${seed}: ${done.join(", ")}`).toBe(reread);
        third.close();
        again.close();
        close();
      }
      expect(
        failed.mock.calls.filter(([message]) => String(message).includes("could not be written")),
      ).toEqual([]);
      failed.mockRestore();
    });
  }
});
