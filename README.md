# Whiteboard

Whiteboard is a desktop app that shows a folder of Markdown notes as cards on a canvas, grouped into sections. `wb` is a command-line tool that reads and writes the same boards.

## Layout

| Path           | Holds                                                                                  |
| -------------- | -------------------------------------------------------------------------------------- |
| `crates/model` | `wb-model`: the shapes that are stored or sent to the window, and pure rules over them |
| `crates/core`  | `wb-core`: boards on disk                                                              |
| `crates/cli`   | `wb`: the command-line tool                                                            |
| `crates/shell` | `whiteboard`: the Tauri desktop shell                                                  |
| `crates/xtask` | the check command and the bindings generator                                           |
| `window`       | the TypeScript window: `bindings`, `domain`, `bridge`, `state` and `ui`                |
| `e2e`          | journeys that drive the real desktop app, and the driver they use                      |

The TypeScript types in `window/src/bindings` are generated from the Rust types. Change the Rust type, then run `cargo xtask bindings`.

## The layout engine

Where every card and section frame stands on the canvas is decided by one layout engine in `window/src/domain/layout`, a pure function of the board, and drawn by the canvas.

| Part             | Path                                                           | Holds                                                                                                                               |
| ---------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| The engine       | `window/src/domain/layout/engine.ts`                           | `layout` and `relayout`: given the board, the measured card heights and the board's layout settings, where each card and frame goes |
| Its helpers      | `window/src/domain/layout/index.ts`                            | placing a new card or section, moving a section into another, the free spot for a card                                              |
| Measured heights | `window/src/state/heights.ts`                                  | each card's height as drawn, and the estimate used until a card is drawn                                                            |
| When it runs     | `window/src/state/session.ts`                                  | every change to the board, and every change of a drawn card's height, lays the board out again                                      |
| The drawing      | `window/src/ui/Canvas.tsx`, `SectionFrame.tsx`, `CardView.tsx` | the canvas with its pan and zoom, section frames and cards at the places the engine gave them                                       |

Until every card shown has been drawn and laid out at its measured height, the canvas's `.world` element carries `data-layout="estimated"`; after that it carries `data-layout="settled"`. Programs that read boxes from the page, such as the journeys, wait for `settled` first.

## Build

You need Rust (the version in `rust-toolchain.toml` is installed on first use), Node (the version in `.node-version`) and pnpm (the version in `package.json`).

```sh
pnpm install
cargo build --workspace
WHITEBOARD_WORKSPACE=<folder> pnpm tauri dev
```

The app shows the boards of a workspace folder. Name the folder with `--workspace <folder>` or `WHITEBOARD_WORKSPACE`. The window opens the board it showed last, or the first board of the workspace, and makes a first board when the workspace has none. It watches the open board's folder and shows changes other programs make.

`pnpm tauri build --debug` builds the app bundle under `target/debug/bundle`.

## Check

```sh
cargo xtask check
```

This runs every check and prints one line per step. Continuous integration runs the same command. To run one step, name it: `cargo xtask check comments`. The steps are `comments`, `layers`, `bindings`, `commits`, `hygiene`, `rust`, `window`, `shell-default-clean` and `e2e`.

## Journeys in the real app

`cargo xtask check e2e` builds the window and the shell with the `automation` feature, then runs every journey in `e2e/journeys` against the real app in its own web view. Each launch gets a new temporary workspace and data folder, most of them planted with the garden board by the built `wb`. The shell built for the journeys stays at `target/debug/whiteboard-automation`. `WB_E2E_ONLY=<words>` runs only the journeys whose name holds those words.

Each journey acts through native input (clicks, drags, the wheel, keys and typing sent to the web view) or through `wb` and plain file writes, and checks both what the window shows and what the board's files on disk say. No journey sleeps for a fixed time: each waits, with a limit, for a state the page or the disk states.

| Journey                | Proves                                                                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `window-opens.ts`      | an empty workspace opens on a first board, the page renders, the top bar clears the traffic lights and drags the window            |
| `named-board.ts`       | the window opens the board named by `--board` or `WB_BOARD`, and the first board without one                                       |
| `channel-token.ts`     | the channel answers only the program holding the launch's token                                                                    |
| `cards-in-sections.ts` | sections and cards stand where `board.json` places them, each card in its section's frame                                          |
| `edit-in-place.ts`     | a double click edits a card on the canvas, and typing writes that note's file and no other                                         |
| `panel.ts`             | a click opens the note in the panel, where its title, text and tags are written to its file                                        |
| `drag.ts`              | a dragged card keeps its place after a restart, and a card dropped in a section belongs to it in its file                          |
| `adding.ts`            | a double click on the canvas adds a note, G adds a section, a removed card's file goes to `.trash` and undo brings it back         |
| `undo-redo.ts`         | undo and redo of an edit and of a move, on disk too                                                                                |
| `pan-zoom.ts`          | the wheel and the keys pan and zoom, and the view comes back at the next start                                                     |
| `selection.ts`         | selection by click, ⇧-click and a ⇧-drag box                                                                                       |
| `outline-palette.ts`   | the outline lists sections and cards and opens one, the palette opens with ⌘K and finds a note                                     |
| `outside-changes.ts`   | notes edited, added and removed and sections added by other programs appear, and text typed meanwhile stays in the note's versions |
| `board-folder.ts`      | changes through a hard link, with an old modification time, amid busy writes, and a board folder moved away and back or swapped    |
| `removed-note.ts`      | a note removed by another program while text is typed in it comes back with that text                                              |
| `quit.ts`              | typed text survives quit, close and terminate, and a quit that cannot save says so and stays open                                  |
| `save-failure.ts`      | a failed save says so and keeps the text, an open board that cannot be read says so until it can, an unreadable config is named    |

With the feature on, setting `WB_AUTOMATION_PORT` makes the shell listen on `127.0.0.1` at that port (`0` lets the system choose) and print `AUTOMATION_LISTENING 127.0.0.1:<port>` once the page has loaded. It answers only requests that carry the token in `WB_AUTOMATION_TOKEN` and refuses requests that carry an `Origin` header, so a web page cannot reach it.

| Route                                | Does                                                                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /evaluate`                     | runs the request body as the body of an async function in the web view and returns its value as JSON; status 422 with the error when it throws |
| `POST /type`                         | types the request body into the web view as text input from the system                                                                         |
| `POST /key`                          | presses one key named in the request body, with modifiers held                                                                                 |
| `POST /click`                        | clicks at `{"x": .., "y": .., "count": ..}` in page points, `count` 2 for a double click                                                       |
| `POST /pointer`                      | presses, moves or lets go of a mouse button at a point, with modifiers held                                                                    |
| `POST /wheel`                        | scrolls at a point, with modifiers held                                                                                                        |
| `POST /resize`                       | gives the window a new size in points                                                                                                          |
| `GET /snapshot`                      | returns a PNG of the web view                                                                                                                  |
| `GET /capture`                       | returns a PNG of the window as the window server shows it                                                                                      |
| `GET /window`                        | returns the title, size, scale, window number, level, whether the window is visible, ignores the cursor, and whether background mode is on     |
| `GET /applied`                       | returns how many operations and writing calls (such as `saveBoard`) the shell has answered, by kind, note and outcome                          |
| `POST /quit`, `/close`, `/terminate` | asks the app to end the way a person or the system does                                                                                        |

`WB_AUTOMATION_BACKGROUND=1` keeps the app from ever becoming the frontmost app and keeps the page rendering while the window is hidden behind others (macOS only). It needs `WB_AUTOMATION_PORT` too; without it the app refuses to start rather than start in the foreground. When the system's web view cannot keep a hidden window rendering, the app says why and exits instead of announcing the channel. With the channel on, the app exits by itself when the program whose process id is in `WB_AUTOMATION_RUNNER` ends, or, without that variable, the program that started it; the journey runner passes its own, so an app started through a wrapper still ends with the run. Journeys run in background mode; `WB_E2E_FOREGROUND=1` turns it off, as continuous integration does. `shell-default-clean` fails when the default shell binary contains any part of the channel.

## Run the app on a scratch workspace

After `cargo xtask check e2e` has built `target/debug/whiteboard-automation` and `target/debug/wb`, `node e2e/scratch-app.ts --garden` starts the app in background mode on a new temporary workspace holding the garden board, and prints one JSON line with the channel's address, the process ids, the workspace and the ids of the garden's sections and notes. It keeps running until the app quits or it receives SIGINT or SIGTERM, then stops the app and removes the workspace. `--session <file>` also writes that line to a file.

`node e2e/poke.ts <address> <command>` acts on the running app, with the token in `WB_AUTOMATION_TOKEN`: `window`, `doctor`, `eval <body>`, `type <text>`, `key <key>`, `click <selector> [count]`, `drag`, `hover`, `wheel`, `applied`, `snapshot <file>`, `capture <file>` and `quit`. `doctor` reads the board's name, its cards and sections, the layout mark, the editor, the panel, the zoom and the save state. Run it without arguments for the details.

Code carries no comments. Say it in code: a name, a type, a test.
