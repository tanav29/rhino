import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SessionRecovery } from "../shared/rpc-schema";
import { sessionStorageDirectory } from "./workspace-store";

export const MAX_OUTPUT_BUFFER = 200_000;
export const MAX_COMMAND_LENGTH = 4096;
const MAX_HISTORY = 100;

export interface SavedSession extends SessionRecovery {
  cwd?: string;
  output: string;
}

const pending = new Map<string, SavedSession>();
let timer: ReturnType<typeof setTimeout> | undefined;

function storageFile(id: string) {
  const name = createHash("sha256").update(id).digest("hex");
  return join(sessionStorageDirectory(), name + ".json");
}

export function loadSession(id: string): SavedSession {
  const file = storageFile(id);
  const queued = pending.get(file);
  if (queued) return queued;
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<SavedSession>;
    return {
      cwd: typeof saved.cwd === "string" ? saved.cwd : undefined,
      output: typeof saved.output === "string" ? saved.output.slice(-MAX_OUTPUT_BUFFER) : "",
      history: Array.isArray(saved.history)
        ? saved.history.filter((command) => typeof command === "string").slice(-MAX_HISTORY)
        : [],
      launch:
        typeof saved.launch?.command === "string" &&
        typeof saved.launch.restart === "boolean" &&
        typeof saved.launch.cwd === "string" &&
        typeof saved.launch.shell === "string"
          ? saved.launch
          : null,
    };
  } catch {
    return { output: "", history: [], launch: null };
  }
}

export function recordCommand(saved: SavedSession, command: string) {
  if (!command.trim() || command.length > MAX_COMMAND_LENGTH || saved.history.at(-1) === command)
    return;
  saved.history.push(command);
  if (saved.history.length > MAX_HISTORY) saved.history.shift();
}

export function saveSession(id: string, saved: SavedSession) {
  pending.set(storageFile(id), saved);
  timer ??= setTimeout(flushSessions, 1000);
}

export function flushSession(id: string) {
  flushFile(storageFile(id));
}

function flushFile(file: string) {
  const saved = pending.get(file);
  if (!saved) return;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file + ".tmp", JSON.stringify(saved), { mode: 0o600 });
  renameSync(file + ".tmp", file);
  pending.delete(file);
}

export function flushSessions() {
  clearTimeout(timer);
  timer = undefined;
  for (const file of pending.keys()) {
    try {
      flushFile(file);
    } catch (error) {
      console.error("Unable to save terminal session", error);
    }
  }
}

export function removeSavedSession(id: string) {
  const file = storageFile(id);
  pending.delete(file);
  try {
    rmSync(file, { force: true });
    rmSync(file + ".tmp", { force: true });
  } catch (error) {
    console.error("Unable to remove terminal session", error);
  }
}
