import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const DEV_SERVER_PORT = 1520;
const HOT_RELOAD_PORT = 1521;
const WINDOW_TESTS = [
  "src/ui/commands.test.ts",
  "src/ui/Panel.test.tsx",
  "src/ui/NoteFields.test.tsx",
  "src/ui/editor/editor.test.ts",
  "src/state/versions.test.ts",
  "src/state/start.test.ts",
];

export default defineConfig({
  root: fileURLToPath(new URL("./window", import.meta.url)),
  plugins: [react()],
  clearScreen: false,
  server: {
    port: DEV_SERVER_PORT,
    strictPort: true,
    hmr: { port: HOT_RELOAD_PORT },
    watch: { ignored: ["**/crates/**", "**/target/**"] },
  },
  build: {
    outDir: fileURLToPath(new URL("./dist", import.meta.url)),
    emptyOutDir: true,
    target: "safari16",
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: WINDOW_TESTS,
        },
      },
      { extends: true, test: { name: "dom", environment: "jsdom", include: WINDOW_TESTS } },
    ],
  },
});
