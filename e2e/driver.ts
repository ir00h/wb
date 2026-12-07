export type Files = Readonly<Record<string, string>>;

export type LaunchOptions = {
  readonly workspace?: Files;
  readonly prepare?: (workspace: string) => Promise<void>;
  readonly env?: Readonly<Record<string, string>>;
};

export type Key =
  | "Escape"
  | "Enter"
  | "Tab"
  | "Backspace"
  | "Space"
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Equal"
  | "Minus"
  | "Digit0"
  | "Digit1"
  | "Digit2"
  | "KeyA"
  | "Slash"
  | "BracketRight"
  | "KeyQ"
  | "KeyZ"
  | "KeyK"
  | "KeyG"
  | "KeyN"
  | "Backslash";

export type Modifier = "Meta" | "Control" | "Alt" | "Shift";

export type KeyOptions = {
  readonly modifiers?: readonly Modifier[];
  readonly phase?: "press" | "down" | "up";
  readonly characters?: string;
  readonly unmodified?: string;
};

export type PointerPhase = "down" | "drag" | "up" | "move";

export type PointerOptions = {
  readonly button?: "left" | "right";
  readonly modifiers?: readonly Modifier[];
};

export type Scroll = {
  readonly dx?: number;
  readonly dy?: number;
  readonly modifiers?: readonly Modifier[];
};

export type WayOut = "quit" | "close" | "terminate";

export type Point = { readonly x: number; readonly y: number };

export type OperationCount = {
  readonly kind:
    | "addSection"
    | "addNote"
    | "editNote"
    | "setKeys"
    | "moveNote"
    | "removeNote"
    | "restoreNote"
    | "setHead"
    | "placeCards"
    | "saveView"
    | "changeSection"
    | "setBoard"
    | "saveBoard"
    | "updateConfig"
    | "createBoard"
    | "deleteBoard"
    | "duplicateBoard"
    | "renameBoard"
    | "sealNote"
    | "moveHead"
    | "mergeVersions"
    | "saveImage"
    | "copyNotes";
  readonly note: string | null;
  readonly outcome: "applied" | "conflict" | "failed";
  readonly count: number;
};

export type WaitOptions = {
  readonly timeout?: number;
};

export type WindowFacts = {
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly visible: boolean;
  readonly windowNumber: number | null;
  readonly level: number | null;
  readonly ignoresCursor: boolean | null;
  readonly screen: string | null;
  readonly background: boolean;
};

export type PageFunction<Args extends readonly unknown[], Result> = (
  ...args: Args
) => Result | Promise<Result>;

export interface RunningApp {
  readonly workspace: string;
  readonly address: string;
  readonly pid: number | null;
  readonly token: string;
  evaluate<Args extends readonly unknown[], Result>(
    fn: PageFunction<Args, Result>,
    ...args: Args
  ): Promise<Result>;
  waitFor<Args extends readonly unknown[], Result>(
    fn: PageFunction<Args, Result>,
    options: WaitOptions,
    ...args: Args
  ): Promise<Result>;
  typeText(text: string): Promise<void>;
  press(key: Key, options?: KeyOptions): Promise<void>;
  click(at: Point, count?: number): Promise<void>;
  pointer(at: Point, phase: PointerPhase, options?: PointerOptions): Promise<void>;
  wheel(at: Point, scroll: Scroll): Promise<void>;
  resize(width: number, height: number): Promise<void>;
  operations(): Promise<readonly OperationCount[]>;
  snapshot(path: string): Promise<void>;
  capture(path: string): Promise<void>;
  window(): Promise<WindowFacts>;
  askToQuit(way: WayOut): Promise<void>;
  exited(timeout: number): Promise<boolean>;
  quit(): Promise<void>;
  isRunning(): boolean;
}

export interface Driver {
  launch(options?: LaunchOptions): Promise<RunningApp>;
  dispose(): Promise<void>;
}

export type Journey = {
  readonly name: string;
  run(driver: Driver, scratch: string): Promise<void>;
};
