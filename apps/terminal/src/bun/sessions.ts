import { statSync } from "node:fs";
import { resolve } from "node:path";
import type { AgentInfo, AppRPC, AttachSessionResult, SessionRecovery } from "../shared/rpc-schema";
import { getAvailableShells } from "./shells";
import { TerminalMetadata } from "./terminal-metadata";
import { resolveTerminalLink } from "./terminal-links";
import {
  flushSession,
  loadSession,
  MAX_COMMAND_LENGTH,
  MAX_OUTPUT_BUFFER,
  recordCommand,
  removeSavedSession,
  saveSession,
  type SavedSession,
} from "./session-store";

interface ShellProcess {
  pid: number;
  kill(): unknown;
  exited: Promise<unknown>;
}

interface PtySession {
  terminal: Bun.Terminal;
  proc: ShellProcess;
  decoder: TextDecoder;
  title: string;
  metadata: TerminalMetadata;
  shell: string;
  cwd: string;
  remote: boolean;
  saved: SavedSession;
  outputOffset: number;
  pendingOutput: string[];
  flushTimer: ReturnType<typeof setTimeout> | null;
  finished: boolean;
}

const sessions = new Map<string, PtySession>();
const startedSessions = new Set<string>();
const FLUSH_INTERVAL_MS = 8;
const ESC = String.fromCharCode(27);

export type SessionEvent =
  | { kind: "output"; sessionId: string; data: string; offset?: number }
  | { kind: "title"; sessionId: string; title: string }
  | { kind: "cwd"; sessionId: string; cwd: string | null }
  | { kind: "commandFinished"; sessionId: string; durationMs: number; exitCode: number | null }
  | { kind: "exit"; sessionId: string };

let eventSink: ((event: SessionEvent) => void) | null = null;
const subscribers = new Set<(event: SessionEvent) => void>();

export function subscribeSessionEvents(sink: (event: SessionEvent) => void) {
  subscribers.add(sink);
  return () => subscribers.delete(sink);
}

/** Registers the bridge that forwards PTY events to the webview. */
export function setSessionEventSink(sink: (event: SessionEvent) => void) {
  eventSink = sink;
}

function emit(event: SessionEvent) {
  eventSink?.(event);
  for (const sink of subscribers) sink(event);
}

type AttachParams = AppRPC["bun"]["requests"]["attachSession"]["params"];

function stripTerminalResponses(value: string) {
  return value.replace(new RegExp(`${ESC}\\[\\?[0-9;]*c|${ESC}\\[[0-9;]+R`, "g"), "");
}

function stripReplayControlSequences(value: string) {
  return stripTerminalResponses(value)
    .replace(/\^\[\[\?[0-9;]*c/g, "")
    .replace(new RegExp(`${ESC}\\[(?:[0-9]+;)?[356]n|${ESC}\\[(?:>|=)?c`, "g"), "");
}

function getShell(shellValue?: string): { shell: string; args: string[] } {
  if (shellValue?.startsWith("ssh:")) {
    const target = shellValue.slice(4).trim();
    const pm = target.match(/^(.*):(\d+)$/);
    return {
      shell: process.platform === "win32" ? "ssh.exe" : "ssh",
      args: pm ? ["-p", pm[2], pm[1]] : [target],
    };
  }
  if (shellValue) {
    const s = getAvailableShells().find((sh) => sh.value === shellValue);
    if (s) return { shell: s.value, args: s.args };
  }
  if (process.platform === "win32")
    return { shell: process.env.ComSpec || "C:\\Windows\\System32\\cmd.exe", args: [] };
  return { shell: process.env.SHELL || "/bin/zsh", args: ["-l"] };
}

function getWorkingDirectory(cwd?: string): string | undefined {
  const fallback =
    process.platform === "win32"
      ? process.env.USERPROFILE || process.cwd()
      : process.env.HOME || process.cwd();
  const candidate =
    cwd && /^~(?:[\\/]|$)/.test(cwd) ? resolveTerminalLink(cwd, fallback).value : cwd || fallback;
  try {
    if (statSync(candidate).isDirectory()) return resolve(candidate);
  } catch {
    /* fall back for stale or inaccessible workspace paths */
  }
  return fallback;
}

function sessionDirectory(session: PtySession): string | null {
  if (session.remote) return null;
  if (!session.metadata.workingDirectory) return session.cwd;
  try {
    const directory = resolveTerminalLink(session.metadata.workingDirectory, session.cwd);
    return directory.kind === "path" ? directory.value : null;
  } catch {
    return null;
  }
}

function shellName(shell: string) {
  return shell
    .split(/[\\/]/)
    .pop()
    ?.toLowerCase()
    .replace(/\.exe$/, "");
}

function supportsLaunch(shell: string) {
  return ["cmd", "powershell", "pwsh", "bash", "zsh"].includes(shellName(shell) ?? "");
}

function spawnOptions(shell: string, args: string[], command?: string) {
  const name = shellName(shell);
  const env = { ...process.env };
  if (name === "cmd") {
    env.PROMPT = "$E]777;rhino;cwd;$P$E\\" + (env.PROMPT || "$P$G");
    if (command) args = ["/k", command];
  } else if (command && (name === "powershell" || name === "pwsh")) {
    args = [
      ...args,
      "-NoExit",
      "-EncodedCommand",
      Buffer.from(command, "utf16le").toString("base64"),
    ];
  } else if (command) {
    env.RHINO_RESTORE_COMMAND = command;
    args = [
      ...args,
      "-ic",
      'command_to_restore=$RHINO_RESTORE_COMMAND; unset RHINO_RESTORE_COMMAND; eval "$command_to_restore"; exec "$0" "$@"',
      shell,
      ...args,
    ];
  }
  return { argv: [shell, ...args], env };
}

function flushPending(id: string, session: PtySession) {
  session.flushTimer = null;
  if (!session.pendingOutput.length) return;
  const data = session.pendingOutput.join("");
  session.pendingOutput.length = 0;
  session.saved.output = (session.saved.output + data).slice(-MAX_OUTPUT_BUFFER);
  saveSession(id, session.saved);
  // Coalesced chunks keep the RPC bridge comfortable at high output rates.
  emit({ kind: "output", sessionId: id, data, offset: session.outputOffset });
}

function scheduleFlush(id: string, session: PtySession) {
  if (session.flushTimer) return;
  session.flushTimer = setTimeout(() => flushPending(id, session), FLUSH_INTERVAL_MS);
}

function finishSession(id: string, session: PtySession) {
  if (session.finished) return;
  session.finished = true;
  if (session.flushTimer) {
    clearTimeout(session.flushTimer);
    session.flushTimer = null;
  }
  const tail = session.decoder.decode();
  if (tail) {
    session.pendingOutput.push(tail);
    session.outputOffset += tail.length;
  }
  flushPending(id, session);
  try {
    session.terminal.close();
  } catch {
    /* already closed */
  }
  if (sessions.get(id) === session) sessions.delete(id);
  emit({ kind: "exit", sessionId: id });
}

export function attachSession({
  sessionId,
  sourceSessionId,
  shell: shellValue,
  cwd,
  cols,
  rows,
}: AttachParams): AttachSessionResult {
  const existing = sessions.get(sessionId);
  if (existing) {
    return {
      title: existing.title,
      cwd: sessionDirectory(existing),
      replay: stripReplayControlSequences(
        (existing.saved.output + existing.pendingOutput.join("")).slice(-MAX_OUTPUT_BUFFER),
      ),
      outputOffset: existing.outputOffset,
    };
  }

  const { shell, args } = getShell(shellValue);
  const saved = loadSession(sessionId);
  const remote = Boolean(shellValue?.startsWith("ssh:") || shellName(shell) === "wsl");
  const source =
    sourceSessionId && sessions.has(sourceSessionId)
      ? getSessionDirectory(sourceSessionId)
      : undefined;
  const sourcePath = source?.uri ? resolveTerminalLink(source.uri, source.cwd) : undefined;
  const inheritedCwd = sourcePath?.kind === "path" ? sourcePath.value : source?.cwd;
  let safeCwd = shellValue?.startsWith("ssh:")
    ? undefined
    : getWorkingDirectory(saved.cwd || inheritedCwd || cwd);
  let command: string | undefined;
  let notice = "";
  const launch = saved.launch;
  if (!startedSessions.has(sessionId) && launch?.restart) {
    const launchCwd = getWorkingDirectory(launch.cwd);
    if (!remote && supportsLaunch(shell) && shell === launch.shell && launchCwd === launch.cwd) {
      safeCwd = launchCwd;
      command = launch.command;
    } else {
      notice = "Saved launch skipped because its shell or working directory is unavailable.";
    }
  }

  let terminal: Bun.Terminal | undefined;
  let proc: ShellProcess;
  try {
    // The PTY exists independently of the shell; the shell attaches to it.
    terminal = new Bun.Terminal({
      cols,
      rows,
      name: "xterm-256color",
      data(term, chunk) {
        const session = sessions.get(sessionId);
        if (!session || session.terminal !== term || session.finished) return;
        // Streaming decode handles multibyte sequences split across chunks.
        const text = session.decoder.decode(chunk, { stream: true });
        if (!text) return;
        session.outputOffset += text.length;
        session.pendingOutput.push(text);
        scheduleFlush(sessionId, session);
        const previousDirectory = session.metadata.workingDirectory;
        for (const event of session.metadata.write(text)) {
          if (event.kind === "command") {
            recordCommand(session.saved, event.command);
            continue;
          }
          if (event.kind === "title") {
            if (!event.title || event.title === session.title) continue;
            session.title = event.title;
          }
          emit({ ...event, sessionId });
        }
        if (session.metadata.workingDirectory !== previousDirectory) {
          const directory = sessionDirectory(session);
          if (directory) session.saved.cwd = directory;
          emit({ kind: "cwd", sessionId, cwd: directory });
        }
      },
      exit(term) {
        const session = sessions.get(sessionId);
        if (session?.terminal === term) finishSession(sessionId, session);
      },
    });

    const { argv, env } = spawnOptions(shell, args, command);
    proc = Bun.spawn(argv, {
      terminal,
      cwd: safeCwd,
      env,
      stdin: "ignore",
    }) as unknown as ShellProcess;
  } catch (error) {
    terminal?.close();
    if (command) startedSessions.add(sessionId);
    throw new Error(
      `Unable to spawn ${shell}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (saved.output || command || notice) {
    saved.output = (
      saved.output +
      "\x1b[?1049l\x1b[!p\r\n" +
      (notice || (command ? `Restarted command: ${command}` : "Restored session")) +
      "\r\n"
    ).slice(-MAX_OUTPUT_BUFFER);
  }
  if (command) recordCommand(saved, command);
  if (safeCwd && !remote) saved.cwd = safeCwd;
  saveSession(sessionId, saved);
  startedSessions.add(sessionId);
  const session: PtySession = {
    terminal,
    proc,
    decoder: new TextDecoder("utf-8"),
    title: shell.split(/[\\/]/).pop() || shell,
    metadata: new TerminalMetadata(),
    shell,
    cwd: safeCwd ?? process.cwd(),
    remote,
    saved,
    outputOffset: 0,
    pendingOutput: [],
    flushTimer: null,
    finished: false,
  };
  sessions.set(sessionId, session);

  // Let the PTY drain its final data before closing it on process exit.
  void proc.exited.then(() => {
    setTimeout(() => {
      if (sessions.get(sessionId) === session) finishSession(sessionId, session);
    }, FLUSH_INTERVAL_MS * 4);
  });

  return {
    title: session.title,
    cwd: sessionDirectory(session),
    replay: stripReplayControlSequences(saved.output),
    outputOffset: 0,
  };
}

export function getSessionRecovery({ sessionId }: { sessionId: string }): SessionRecovery {
  const { history, launch } = sessions.get(sessionId)?.saved ?? loadSession(sessionId);
  return { history, launch };
}

export function setSessionLaunch({
  sessionId,
  command,
  restart,
}: AppRPC["bun"]["requests"]["setSessionLaunch"]["params"]): SessionRecovery {
  if (
    typeof command !== "string" ||
    command.length > MAX_COMMAND_LENGTH ||
    [...command].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    typeof restart !== "boolean"
  ) {
    throw new Error("Enter a single-line launch command");
  }
  command = command.trim();
  const session = sessions.get(sessionId);
  const saved = session?.saved ?? loadSession(sessionId);
  const cwd = session && sessionDirectory(session);
  const previous = saved.launch;
  if (command && command === previous?.command) {
    saved.launch = { ...previous, restart };
  } else if (command) {
    if (!session || !cwd || !supportsLaunch(session.shell))
      throw new Error(
        "Launch commands require a running local Command Prompt, PowerShell, Bash or Zsh terminal",
      );
    saved.launch = { command, restart, cwd, shell: session.shell };
  } else {
    saved.launch = null;
  }
  saveSession(sessionId, saved);
  try {
    flushSession(sessionId);
  } catch (error) {
    saved.launch = previous;
    throw error;
  }
  return { history: saved.history, launch: saved.launch };
}

export function writePtyInput(sessionId: string, data: string) {
  const session = sessions.get(sessionId);
  if (!session || session.finished) return;
  if (data && !data.startsWith("\x1b[")) session.metadata.input();
  session.terminal.write(data);
}

export function resizePty(sessionId: string, cols: number, rows: number) {
  const session = sessions.get(sessionId);
  if (!session || session.finished) return;
  try {
    session.terminal.resize(cols, rows);
  } catch {
    /* the terminal can close between the check and the resize */
  }
}

function stopSession(sessionId: string) {
  const session = sessions.get(sessionId);
  if (!session) return;
  try {
    session.proc.kill();
  } catch {
    /* already exited */
  }
  finishSession(sessionId, session);
}

export function killSession(sessionId: string, keepHistory = false) {
  stopSession(sessionId);
  if (keepHistory) return;
  removeSavedSession(sessionId);
  startedSessions.delete(sessionId);
}

export function killAllSessions() {
  for (const id of sessions.keys()) stopSession(id);
  startedSessions.clear();
}

const agentExecutable =
  /(?:^|[\s/\\"'])(claude|codex|gemini|opencode|aider|copilot)(?:\.exe|\.cmd|\.js)?(?=$|[\s"'])/i;
const piExecutable =
  /^(?:"[^"]*[/\\]|'[^']*[/\\]|[^\s"']*[/\\]|["']?)pi(?:\.exe|\.cmd)?(?=$|[\s"'])/i;
// npm shims invoke Node with Pi's CLI path in the process command line.
const piCli =
  /(?:^|[/\\])@(?:earendil-works|mariozechner)[/\\]pi-coding-agent[/\\]dist[/\\](?:bundle[/\\])?cli\.js(?=$|[\s"'])/i;

/** Find known local coding agents among descendants of each terminal shell. */
export async function listAgents(): Promise<AgentInfo[]> {
  if (!sessions.size) return [];
  const result: AgentInfo[] = [];
  for (const [id, session] of sessions) {
    const name = session.metadata.agentName;
    if (name) result.push(session.metadata.agent(id, name));
  }
  try {
    const command =
      process.platform === "win32"
        ? [
            "powershell.exe",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress",
          ]
        : ["ps", "-axo", "pid=,ppid=,command="];
    const proc = Bun.spawn(command, { stdout: "pipe", stderr: "ignore" });
    const output = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) return result;
    let processes: { pid: number; parent: number; command: string }[];
    if (process.platform === "win32") {
      const data = JSON.parse(output || "[]");
      processes = (Array.isArray(data) ? data : [data]).map(
        (p: { ProcessId: number; ParentProcessId: number; CommandLine?: string }) => ({
          pid: p.ProcessId,
          parent: p.ParentProcessId,
          command: p.CommandLine || "",
        }),
      );
    } else {
      processes = output.split("\n").flatMap((line) => {
        const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.+)$/);
        return match
          ? [{ pid: Number(match[1]), parent: Number(match[2]), command: match[3] }]
          : [];
      });
    }
    const byPid = new Map(processes.map((p) => [p.pid, p]));
    const roots = new Map([...sessions].map(([id, session]) => [session.proc.pid, id]));
    for (const process of processes) {
      const name =
        piExecutable.test(process.command) || piCli.test(process.command)
          ? "pi"
          : process.command.match(agentExecutable)?.[1]?.toLowerCase();
      if (!name) continue;
      let parent = process.parent;
      const visited = new Set<number>();
      while (parent && !visited.has(parent)) {
        visited.add(parent);
        const sessionId = roots.get(parent);
        if (sessionId) {
          if (!result.some((item) => item.sessionId === sessionId && item.name === name))
            result.push(sessions.get(sessionId)!.metadata.agent(sessionId, name));
          break;
        }
        parent = byPid.get(parent)?.parent ?? 0;
      }
    }
    return result;
  } catch {
    return result;
  }
}

/** OSC 7 is metadata only; the native opener still checks that the path exists. */
export function getSessionDirectory(sessionId: string) {
  const session = sessions.get(sessionId);
  if (!session) throw new Error("Terminal session no longer exists");
  if (session.remote) throw new Error("File links are unavailable for remote shells");
  return { cwd: session.cwd, uri: session.metadata.workingDirectory };
}

export function getSessionTitle(sessionId: string) {
  return sessions.get(sessionId)?.title ?? "Terminal";
}
