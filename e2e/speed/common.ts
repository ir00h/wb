import { execFile } from "node:child_process";
import { cp, mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { addNote, plantGarden } from "../garden.ts";

export const NOTES = 500;
const SECTIONS: readonly string[] = ["Beds", "Beds / Raised beds", "Harvest", "none"];
const AUTOMATION_FEATURES = "automation,tauri/custom-protocol";
const OUTPUT_LIMIT = 256 * 1024 * 1024;

const run = promisify(execFile);
export const root = resolve(import.meta.dirname, "../..");
export const speedFolder = join(root, "target", "speed");

export type Build = { readonly name: string; readonly commit: string; readonly shell: string };

export async function command(
  cwd: string,
  argv: readonly string[],
  env: Readonly<Record<string, string>> = {},
): Promise<string> {
  const [file, ...args] = argv;
  if (file === undefined) {
    throw new Error("an empty command");
  }
  try {
    const { stdout } = await run(file, args, {
      cwd,
      env: { ...process.env, ...env },
      maxBuffer: OUTPUT_LIMIT,
    });
    return stdout;
  } catch (error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    const tail =
      typeof stderr === "string" ? stderr.trimEnd().split("\n").slice(-20).join("\n") : "";
    throw new Error(`\`${argv.join(" ")}\` failed in ${cwd}\n${tail}`);
  }
}

type CargoMessage = {
  readonly reason?: string;
  readonly target?: { readonly name?: string };
  readonly executable?: string | null;
};

function cargoMessage(line: string): CargoMessage | null {
  try {
    return JSON.parse(line) as CargoMessage;
  } catch {
    return null;
  }
}

function executableIn(messages: string, target: string): string {
  const executable = messages
    .split("\n")
    .map(cargoMessage)
    .find(
      (message) =>
        message?.reason === "compiler-artifact" &&
        message.target?.name === target &&
        typeof message.executable === "string",
    )?.executable;
  if (typeof executable !== "string") {
    throw new Error(`cargo reported no ${target} executable`);
  }
  return executable;
}

export async function cargoBuild(
  folder: string,
  targetDir: string,
  pkg: string,
  features: string | null,
): Promise<string> {
  const argv = [
    "cargo",
    "build",
    "--locked",
    "--package",
    pkg,
    "--message-format",
    "json-render-diagnostics",
  ];
  const messages = await command(
    folder,
    features === null ? argv : [...argv, "--features", features],
    { CARGO_TARGET_DIR: targetDir },
  );
  return executableIn(messages, pkg);
}

export async function buildApp(
  name: string,
  folder: string,
  commit: string,
  targetDir: string,
): Promise<Build> {
  console.log(`build  ${name} at ${commit.slice(0, 7)}`);
  await command(folder, ["pnpm", "install", "--frozen-lockfile", "--prefer-offline"]);
  await command(folder, ["pnpm", "exec", "vite", "build"]);
  const shell = await cargoBuild(folder, targetDir, "whiteboard", AUTOMATION_FEATURES);
  const kept = join(speedFolder, "apps", `${name}-${commit}`);
  await mkdir(join(speedFolder, "apps"), { recursive: true });
  await rm(kept, { force: true });
  await cp(shell, kept);
  return { name, commit, shell: kept };
}

export async function plantBoard(workspace: string): Promise<void> {
  await mkdir(workspace, { recursive: true });
  const garden = await plantGarden(workspace);
  const planted = Object.keys(garden.notes).length;
  for (let index = planted; index < NOTES; index += 1) {
    const section = SECTIONS[index % SECTIONS.length] ?? "none";
    await addNote(
      workspace,
      `Bed ${index} plan`,
      section,
      index % 3 === 0 ? ["vegetable"] : [],
      `Row ${index}: beans, peas and **basil**.\n\n- [ ] Water\n- [ ] Weed`,
    );
  }
}
