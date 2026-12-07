import type { Backend } from "./Backend";
import { desktopBackend } from "./desktopBackend";
import { memoryBackend } from "./memoryBackend";

export const inApp = "__TAURI_INTERNALS__" in window;

export const backend: Backend = inApp ? desktopBackend() : memoryBackend();

export type { Backend } from "./Backend";
