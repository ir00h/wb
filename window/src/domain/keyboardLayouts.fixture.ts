export const POSITIONS = [
  "Backquote",
  "Digit1",
  "Digit2",
  "Digit3",
  "Digit4",
  "Digit5",
  "Digit6",
  "Digit7",
  "Digit8",
  "Digit9",
  "Digit0",
  "Minus",
  "Equal",
  "KeyQ",
  "KeyW",
  "KeyE",
  "KeyR",
  "KeyT",
  "KeyY",
  "KeyU",
  "KeyI",
  "KeyO",
  "KeyP",
  "BracketLeft",
  "BracketRight",
  "Backslash",
  "KeyA",
  "KeyS",
  "KeyD",
  "KeyF",
  "KeyG",
  "KeyH",
  "KeyJ",
  "KeyK",
  "KeyL",
  "Semicolon",
  "Quote",
  "IntlBackslash",
  "KeyZ",
  "KeyX",
  "KeyC",
  "KeyV",
  "KeyB",
  "KeyN",
  "KeyM",
  "Comma",
  "Period",
  "Slash",
] as const;

export const LAYERS = [
  "plain",
  "option",
  "optionShift",
  "shift",
  "command",
  "commandShift",
  "control",
  "controlShift",
] as const;

export type Layer = (typeof LAYERS)[number];

export type Layout = {
  readonly name: string;
  readonly layers: Readonly<Record<Layer, string>>;
};

export const LAYOUTS: readonly Layout[] = [
  {
    name: "US",
    layers: {
      plain: "`1234567890-=qwertyuiop[]\\asdfghjkl;'§zxcvbnm,./",
      option: "`¡™£¢∞§¶•ªº–≠œ∑´®†¥¨ˆøπ“‘«åß∂ƒ©˙∆˚¬…æ§Ω≈ç√∫˜µ≤≥÷",
      optionShift: "`⁄€‹›ﬁﬂ‡°·‚—±Œ„´‰ˇÁ¨ˆØ∏”’»ÅÍÎÏ˝ÓÔÒÚÆ±¸˛Ç◊ı˜Â¯˘¿",
      shift: '~!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:"±ZXCVBNM<>?',
      command: "`1234567890-=qwertyuiop[]\\asdfghjkl;'§zxcvbnm,./",
      commandShift: '~!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:"±ZXCVBNM<>?',
      control: "`1234567890-=qwertyuiop[]\\asdfghjkl;'§zxcvbnm,./",
      controlShift: '~!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:"±ZXCVBNM<>?',
    },
  },
  {
    name: "German",
    layers: {
      plain: "<1234567890ß´qwertzuiopü+#asdfghjklöä^yxcvbnm,.-",
      option: "≤¡“¶¢[]|{}≠¿'«∑€®†Ω¨⁄øπ•±‘å‚∂ƒ©ªº∆@œæ„¥≈ç√∫~µ∞…–",
      optionShift: "≥¬”#£ﬁ^\\˜·¯˙˚»„‰¸˝ˇÁÛØ∏°’ÅÍ™ÏÌÓıˆﬂŒÆ“‡ÙÇ◊‹›˘˛÷—",
      shift: ">!\"§$%&/()=?`QWERTZUIOPÜ*'ASDFGHJKLÖÄ°YXCVBNM;:_",
      command: "<1234567890ß´qwertzuiopü+#asdfghjklöä^yxcvbnm,.-",
      commandShift: ">1234567890/`qwertzuiopü*^asdfghjklöä°yxcvbnm;:_",
      control: "<1234567890ß´qwertzuiopü+#asdfghjklöä^yxcvbnm,.-",
      controlShift: ">!\"§$%&/()=?`QWERTZUIOPÜ*'ASDFGHJKLÖÄ°YXCVBNM;:_",
    },
  },
  {
    name: "French",
    layers: {
      plain: "<&é\"'(§è!çà)-azertyuiop^$`qsdfghjklmù@wxcvbn,;:=",
      option: "≤ë“‘{¶«¡Çø}—æÂê®†Úºîœπô€@‡Ò∂ƒﬁÌÏÈ¬µÙ•‹≈©◊ß~∞…÷≠",
      optionShift: "≥´„”’[å»ÛÁØ]–ÆÅÊ‚™ŸªïŒ∏Ô¥#Ω∑∆·ﬂÎÍË|Ó‰Ÿ›⁄¢√∫ı¿•\\±",
      shift: ">1234567890°_AZERTYUIOP¨*£QSDFGHJKLM%#WXCVBN?./+",
      command: "<&é\"'(§è!çà)-azertyuiop^$`qsdfghjklmù@wxcvbn,;:=",
      commandShift: ">1234567890°_AZERTYUIOP¨*£QSDFGHJKLM%#WXCVBN?./+",
      control: "<&é\"'(§è!çà)-azertyuiop^$`qsdfghjklmù@wxcvbn,;:=",
      controlShift: ">1234567890°_AZERTYUIOP¨*£QSDFGHJKLM%#WXCVBN?./+",
    },
  },
  {
    name: "Spanish",
    layers: {
      plain: "<1234567890-=qwertyuiop´`'asdfghjklñ;[zxcvbnm,.ç",
      option: "[‘“«¢∞\\|°£≠–±œ∑æ®†¥€^øπª|]åß∂ƒ@™∆§¬~¶{Ω≈©√∫>µŸ…•",
      optionShift: "{’”»ÎÌÏÍÔÒ—ÓŒÊÆÁÈËÛıØ∏ÙÚ}Åﬁﬂ‡‚·˜˘ˆ˙¯}„‰Â◊<>≤≥÷¸",
      shift: '>¡!#$%/&*()_+QWERTYUIOPº¨"ASDFGHJKLÑ:]ZXCVBNM¿?Ç',
      command: "<1234567890-=qwertyuiop´`'asdfghjklñ;[zxcvbnm,.ç",
      commandShift: '>¡!#$%/&*()_+QWERTYUIOPº¨"ASDFGHJKLÑ:]ZXCVBNM¿?Ç',
      control: "<1234567890-=qwertyuiop´`'asdfghjklñ;[zxcvbnm,.ç",
      controlShift: '>¡!#$%/&*()_+QWERTYUIOPº¨"ASDFGHJKLÑ:]ZXCVBNM¿?Ç',
    },
  },
  {
    name: "Swedish",
    layers: {
      plain: "<1234567890+´qwertyuiopå¨'asdfghjklöä§zxcvbnm,.-",
      option: "≤©™£$∞§|[]≈±´•Ωé®†µüıœπ˙~@ß∂ƒ¸˛√ªﬁøæ¶÷≈ç‹›‘’‚…–",
      optionShift: "≥¡”¥¢‰¶\\{}≠¿`°˝É√‡˜ÜˆŒ∏˚^’◊∑∆∫¯˘¬ºﬂØÆ•⁄ˇÇ«»“”„·—",
      shift: '>!"#€%&/()=?`QWERTYUIOPÅ^*ASDFGHJKLÖÄ°ZXCVBNM;:_',
      command: "<1234567890+´qwertyuiopå¨'asdfghjklöä§zxcvbnm,.-",
      commandShift: '>!"#€%&/()=?`QWERTYUIOPÅ^*ASDFGHJKLÖÄ°ZXCVBNM;:_',
      control: "<1234567890+´qwertyuiopå¨'asdfghjklöä§zxcvbnm,.-",
      controlShift: '>!"#€%&/()=?`QWERTYUIOPÅ^*ASDFGHJKLÖÄ°ZXCVBNM;:_',
    },
  },
];

export type Mods = {
  readonly meta: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
};

export type KeyEvent = { readonly key: string; readonly code: string; readonly mods: Mods };

export const NAMED_KEYS: Readonly<Record<string, string>> = {
  Escape: "Escape",
  Space: " ",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  F1: "F1",
  Numpad0: "0",
  Numpad1: "1",
  Numpad2: "2",
  NumpadAdd: "+",
  NumpadSubtract: "-",
  NumpadEnter: "Enter",
};

function layerOf(mods: Mods): Layer {
  const shifted = mods.shift ? "Shift" : "";
  if (mods.alt) {
    return mods.shift ? "optionShift" : "option";
  }
  if (mods.ctrl) {
    return `control${shifted}` as Layer;
  }
  if (mods.meta) {
    return `command${shifted}` as Layer;
  }
  return mods.shift ? "shift" : "plain";
}

export function keyEvent(layout: Layout, code: string, mods: Mods): KeyEvent {
  const named = NAMED_KEYS[code];
  if (named !== undefined) {
    return { key: named, code, mods };
  }
  const index = POSITIONS.indexOf(code as (typeof POSITIONS)[number]);
  const key = Array.from(layout.layers[layerOf(mods)])[index];
  if (index < 0 || key === undefined) {
    throw new Error(`the ${layout.name} layout has no key ${code}`);
  }
  return { key, code, mods };
}

export const ALL_MODS: readonly Mods[] = Array.from({ length: 16 }, (_, bits) => ({
  meta: (bits & 1) !== 0,
  ctrl: (bits & 2) !== 0,
  alt: (bits & 4) !== 0,
  shift: (bits & 8) !== 0,
}));

export function everyKeyEvent(layout: Layout): readonly KeyEvent[] {
  return [...POSITIONS, ...Object.keys(NAMED_KEYS)].flatMap((code) =>
    ALL_MODS.map((mods) => keyEvent(layout, code, mods)),
  );
}

export function layoutNamed(name: string): Layout {
  const layout = LAYOUTS.find((candidate) => candidate.name === name);
  if (layout === undefined) {
    throw new Error(`no layout ${name}`);
  }
  return layout;
}

export const US = layoutNamed("US");
