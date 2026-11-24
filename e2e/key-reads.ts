import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, "..");

const KEY_NAMES: ReadonlySet<string> = new Set(["key", "code", "keyCode", "which", "charCode"]);

const MAY_READ_KEYS: readonly string[] = [
  "window/src/domain/commands.ts",
  "*.test.ts",
  "*.fixture.ts",
];

const mayReadKeys = (path: string): boolean =>
  MAY_READ_KEYS.some((place) =>
    place.startsWith("*") ? path.endsWith(place.slice(1)) : path === place,
  );

export function listedSources(): readonly string[] {
  const listed = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "--", "window/src"],
    { cwd: ROOT, encoding: "utf8" },
  );
  return listed
    .split("\n")
    .filter((path) => /\.tsx?$/.test(path) && ts.sys.fileExists(`${ROOT}/${path}`));
}

function compilerOptions(): ts.CompilerOptions {
  const read = ts.readConfigFile(`${ROOT}/tsconfig.json`, ts.sys.readFile);
  return ts.parseJsonConfigFileContent(read.config, ts.sys, ROOT).options;
}

type Changed = Readonly<Record<string, string>>;

export function programOf(changed: Changed, before?: ts.Program): ts.Program {
  const options = compilerOptions();
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  host.readFile = (path) => {
    const relative = path.startsWith(`${ROOT}/`) ? path.slice(ROOT.length + 1) : path;
    return changed[relative] ?? readFile(path);
  };
  host.fileExists = (path) =>
    (path.startsWith(`${ROOT}/`) && path.slice(ROOT.length + 1) in changed) ||
    ts.sys.fileExists(path);
  const roots = [...new Set([...listedSources(), ...Object.keys(changed)])];
  return ts.createProgram(
    roots.map((path) => `${ROOT}/${path}`),
    options,
    host,
    before,
  );
}

function readsKeys(type: ts.Type, checker: ts.TypeChecker): boolean {
  if (type.isUnion() || type.isIntersection()) {
    return type.types.some((member) => readsKeys(member, checker));
  }
  return checker.getPropertiesOfType(type).some((property) => KEY_NAMES.has(property.name));
}

const literalName = (node: ts.Node): string | null =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : null;

function nameRead(node: ts.Node): string | null {
  if (ts.isPropertyAccessExpression(node) && KEY_NAMES.has(node.name.text)) {
    return `reads .${node.name.text}`;
  }
  if (ts.isElementAccessExpression(node)) {
    const name = literalName(node.argumentExpression);
    return name !== null && KEY_NAMES.has(name) ? `reads ["${name}"]` : null;
  }
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
    const name = node.propertyName ?? node.name;
    return ts.isIdentifier(name) && KEY_NAMES.has(name.text)
      ? `takes ${name.text} apart from an object`
      : null;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword) {
    const name = literalName(node.left);
    return name !== null && KEY_NAMES.has(name) ? `asks whether "${name}" is in an object` : null;
  }
  if (ts.isCallExpression(node)) {
    const name = node.arguments
      .map(literalName)
      .find((text) => text !== null && KEY_NAMES.has(text));
    return name === undefined ? null : `names "${name}" in a call`;
  }
  return null;
}

function declaredParameter(node: ts.Expression, checker: ts.TypeChecker): ts.Type | null {
  const call = node.parent;
  if (!ts.isCallExpression(call) && !ts.isNewExpression(call)) {
    return null;
  }
  const index = call.arguments?.indexOf(node) ?? -1;
  const parameter = checker.getResolvedSignature(call)?.getDeclaration()?.parameters[index];
  if (index < 0 || parameter === undefined) {
    return null;
  }
  const type = checker.getTypeAtLocation(parameter);
  return type.flags & ts.TypeFlags.TypeParameter
    ? (checker.getBaseConstraintOfType(type) ?? checker.getUnknownType())
    : type;
}

function hiddenRead(node: ts.Node, checker: ts.TypeChecker): string | null {
  const keyish = (expression: ts.Expression) =>
    readsKeys(checker.getTypeAtLocation(expression), checker);
  if (ts.isElementAccessExpression(node) && keyish(node.expression)) {
    return literalName(node.argumentExpression) === null
      ? "reads a key event's property by a computed name"
      : null;
  }
  if ((ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) && keyish(node.expression)) {
    return "spreads a key event";
  }
  if (
    (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
    keyish(node.expression) &&
    !readsKeys(checker.getTypeFromTypeNode(node.type), checker)
  ) {
    return "casts a key event to a type without its keys";
  }
  if (ts.isExpression(node) && !ts.isAsExpression(node.parent) && keyish(node)) {
    const context = declaredParameter(node, checker) ?? checker.getContextualType(node);
    if (context !== undefined && !readsKeys(context, checker)) {
      return "hands a key event to something that does not say it reads keys";
    }
  }
  return null;
}

export function keyReads(program: ts.Program): string[] {
  const checker = program.getTypeChecker();
  return program
    .getSourceFiles()
    .filter((file) => file.fileName.startsWith(`${ROOT}/window/src/`))
    .flatMap((file) => {
      const path = file.fileName.slice(ROOT.length + 1);
      if (mayReadKeys(path)) {
        return [];
      }
      const found: string[] = [];
      const visit = (node: ts.Node) => {
        const reason = nameRead(node) ?? hiddenRead(node, checker);
        if (reason !== null) {
          const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
          found.push(`${path}:${line + 1}: ${reason}: ${node.getText(file).split("\n")[0]}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
      return found;
    });
}

export type Seed = {
  readonly name: string;
  readonly path: string;
  readonly change: (source: string) => string;
};

function inserted(anchor: string, text: string): (source: string) => string {
  return (source) => {
    if (!source.includes(anchor)) {
      throw new Error(`the seed's anchor is gone: ${anchor}`);
    }
    return source.replace(anchor, text + anchor);
  };
}

const appended =
  (text: string) =>
  (source: string): string =>
    source + text;

export const SEEDS: readonly Seed[] = [
  {
    name: "the editor compares event.key",
    path: "window/src/ui/CardEditor.tsx",
    change: inserted(
      "        onBlur={onBlur}\n",
      '        onKeyDown={(event) => {\n          if (event.key === "Tab") {\n            event.preventDefault();\n          }\n        }}\n',
    ),
  },
  {
    name: "the editor reads event.key into a variable and asks includes()",
    path: "window/src/ui/CardEditor.tsx",
    change: inserted(
      "        onBlur={onBlur}\n",
      '        onKeyDown={(event) => {\n          const pressed = event.key;\n          if ("tT".includes(pressed)) {\n            event.preventDefault();\n          }\n        }}\n',
    ),
  },
  {
    name: "the list compares event.key in its own handler",
    path: "window/src/ui/ShortcutList.tsx",
    change: inserted(
      "        data-shortcut-list\n",
      '        onKeyDown={(event) => {\n          if (event.key === "Enter") {\n            close();\n          }\n        }}\n',
    ),
  },
  {
    name: "a window listener looks the key up in a table of its own",
    path: "window/src/ui/App.tsx",
    change: appended(
      '\nconst EXTRA: Record<string, () => void> = {\n  t: () => input({ type: "command", command: "fitAll" }),\n};\nwindow.addEventListener("keydown", (event) => EXTRA[event.key]?.());\n',
    ),
  },
  {
    name: "the reducer compares the pressed code",
    path: "window/src/domain/interaction.ts",
    change: inserted(
      "  const command = commandFor(event.pressed, situation)",
      '  if (event.pressed.code === "KeyT") {\n    return run(input, "fitAll", context, "canvas");\n  }\n',
    ),
  },
  {
    name: "the reducer asks endsWith() of the pressed code",
    path: "window/src/domain/interaction.ts",
    change: inserted(
      "  const command = commandFor(event.pressed, situation)",
      '  if (event.pressed.code.endsWith("yT")) {\n    return run(input, "fitAll", context, "canvas");\n  }\n',
    ),
  },
  {
    name: "a new file compares event.code",
    path: "window/src/ui/Hotkeys.ts",
    change: () =>
      'export function extraKey(event: KeyboardEvent): boolean {\n  return event.code === "KeyT";\n}\n',
  },
  {
    name: "a new file listens on the window and asks includes()",
    path: "window/src/ui/Hotkeys.ts",
    change: () =>
      'import { input } from "../state/store";\n\nwindow.addEventListener("keydown", (event) => {\n  if (event.metaKey && "jJ".includes(event.key)) {\n    input({ type: "command", command: "selectAll" });\n  }\n});\n',
  },
  {
    name: "the store compares keyCode by number",
    path: "window/src/state/store.ts",
    change: appended(
      '\nexport function hotkey(event: KeyboardEvent): void {\n  if ([84].includes(event.keyCode)) {\n    input({ type: "command", command: "fitAll" });\n  }\n}\n',
    ),
  },
  {
    name: "a new file takes the key apart from the event",
    path: "window/src/ui/Hotkeys.ts",
    change: () =>
      'window.addEventListener("keydown", ({ key }) => {\n  if (key === "t") {\n    window.close();\n  }\n});\n',
  },
  {
    name: "a new file reads the code through Reflect.get",
    path: "window/src/ui/Hotkeys.ts",
    change: () =>
      'window.addEventListener("keydown", (event) => {\n  if (Reflect.get(event, "code") === "KeyT") {\n    window.close();\n  }\n});\n',
  },
  {
    name: "a new file reads the key by a name made at run time",
    path: "window/src/ui/Hotkeys.ts",
    change: () =>
      'const NAME = ["k", "e", "y"].join("") as "key";\n\nwindow.addEventListener("keydown", (event) => {\n  if (event[NAME] === "t") {\n    window.close();\n  }\n});\n',
  },
];

export function seedSource(seed: Seed): string {
  return seed.change(ts.sys.readFile(`${ROOT}/${seed.path}`) ?? "");
}
