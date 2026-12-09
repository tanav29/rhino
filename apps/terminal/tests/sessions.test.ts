import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  attachSession,
  getSessionDirectory,
  getSessionRecovery,
  killAllSessions,
  killSession,
  resizePty,
  setSessionLaunch,
  setSessionEventSink,
  writePtyInput,
  type SessionEvent,
} from "../src/bun/sessions";
import { flushSessions } from "../src/bun/session-store";
import { setWorkspaceDirectory } from "../src/bun/workspace-store";

const workspace = mkdtempSync(join(tmpdir(), "term-session-test-"));
setWorkspaceDirectory(workspace);
const bash = process.platform === "win32" ? undefined : Bun.which("bash") || "/bin/bash";

afterEach(killAllSessions);
afterAll(() => {
  flushSessions();
  rmSync(workspace, { recursive: true, force: true });
});

async function waitFor(predicate: () => boolean, timeout = 4000) {
  const deadline = Date.now() + timeout;
  while (!predicate() && Date.now() < deadline) await Bun.sleep(20);
  expect(predicate()).toBe(true);
}

test("real PTY executes input, replays output and resizes", async () => {
  let output = "";
  setSessionEventSink((event) => {
    if (event.kind === "output") output += event.data;
  });
  const params = { sessionId: "interactive", cols: 80, rows: 24, cwd: process.cwd() };
  attachSession(params);
  resizePty(params.sessionId, 100, 30);
  const marker = process.platform === "win32" ? "TERM_SMOKE_Windows_NT" : "TERM_SMOKE_OK";
  writePtyInput(
    params.sessionId,
    process.platform === "win32" ? "echo TERM_SMOKE_%OS%\r" : "printf 'TERM_SMOKE_%s\\n' OK\n",
  );
  await waitFor(() => output.includes(marker));
  const windows = process.platform === "win32";
  writePtyInput(
    params.sessionId,
    windows ? "set RHINO_REATTACH=ALIVE\r" : "RHINO_REATTACH=ALIVE\r",
  );
  expect(attachSession(params).replay).toContain(marker);
  writePtyInput(
    params.sessionId,
    windows ? "echo SHELL_%RHINO_REATTACH%\r" : "printf 'SHELL_%s\\n' \"$RHINO_REATTACH\"\r",
  );
  await waitFor(() => output.includes("SHELL_ALIVE"));
});

test("output positions cover coalesced data and replay retains only bounded, filtered history", async () => {
  let offset = 0;
  let output = "";
  setSessionEventSink((event) => {
    if (event.kind !== "output") return;
    offset += event.data.length;
    expect(event.offset).toBe(offset);
    output += event.data;
  });
  const params = { sessionId: "bounded-replay", cols: 80, rows: 24 };
  expect(attachSession(params).outputOffset).toBe(0);
  const executable = process.execPath.replaceAll("'", "'\\''");
  const command = process.platform === "win32" ? `"${process.execPath}"` : `'${executable}'`;
  writePtyInput(
    params.sessionId,
    `${command} -e "process.stdout.write('x'.repeat(220000)+String.fromCharCode(27)+'[6n'+String.fromCharCode(82,69,80,76,65,89,95,69,78,68))"\r`,
  );
  await waitFor(() => output.includes("REPLAY_END"), 10_000);
  const attached = attachSession(params);
  expect(attached.outputOffset).toBeGreaterThanOrEqual(220000);
  expect(attached.outputOffset).toBeGreaterThanOrEqual(offset);
  expect(attached.replay.length).toBeLessThanOrEqual(200000);
  expect(attached.replay).toContain("REPLAY_END");
  expect(attached.replay).not.toContain("\x1b[6n");
}, 15_000);

test("rapid kill and reattach keeps the replacement alive", async () => {
  const events: SessionEvent[] = [];
  setSessionEventSink((event) => events.push(event));
  const params = { sessionId: "restart", cols: 80, rows: 24 };
  attachSession(params);
  killSession(params.sessionId);
  attachSession(params);
  await Bun.sleep(150);
  events.length = 0;
  writePtyInput(params.sessionId, "echo RESTART_OK\r");
  await waitFor(() =>
    events.some((event) => event.kind === "output" && event.data.includes("RESTART_OK")),
  );
});

test("shell exit delivers final output before the exit event", async () => {
  const events: SessionEvent[] = [];
  setSessionEventSink((event) => events.push(event));
  attachSession({ sessionId: "exit", cols: 80, rows: 24 });
  writePtyInput("exit", "echo FINAL_OUTPUT\r\nexit\r\n");
  await waitFor(() => events.some((event) => event.kind === "exit"));
  const exitIndex = events.findIndex((event) => event.kind === "exit");
  expect(
    events
      .slice(0, exitIndex)
      .some((event) => event.kind === "output" && event.data.includes("FINAL_OUTPUT")),
  ).toBe(true);
  expect(events.filter((event) => event.kind === "exit")).toHaveLength(1);
});

test("new sessions resolve the home directory", () => {
  const attached = attachSession({ sessionId: "home", cols: 80, rows: 24, cwd: "~" });
  const home = process.platform === "win32" ? process.env.USERPROFILE : process.env.HOME;
  expect(getSessionDirectory("home")?.cwd).toBe(home || process.cwd());
  expect(attached.cwd).toBe(home || process.cwd());
});

test("directory updates and reattaches follow the shell without changing other terminals", async () => {
  const events: SessionEvent[] = [];
  setSessionEventSink((event) => events.push(event));
  const windows = process.platform === "win32";
  const params = {
    sessionId: "directory",
    cols: 120,
    rows: 30,
    cwd: process.cwd(),
    shell: windows ? "powershell.exe" : bash,
  };
  expect(attachSession(params).cwd).toBe(process.cwd());
  const other = { ...params, sessionId: "other-directory", cwd: resolve("src") };
  expect(attachSession(other).cwd).toBe(other.cwd);
  const script = resolve(
    import.meta.dir,
    `../../../scripts/shell-integration.${windows ? "ps1" : "bash"}`,
  );
  const setup = windows
    ? `. '${script.replaceAll("'", "''")}'`
    : `source '${script.replaceAll("'", "'\\''")}'`;
  writePtyInput(params.sessionId, setup + "\r");
  await waitFor(() => events.some((event) => event.kind === "cwd" && event.cwd === params.cwd));
  events.length = 0;
  writePtyInput(params.sessionId, windows ? "Set-Location tests\r" : "cd tests\r");
  await waitFor(() =>
    events.some((event) => event.kind === "cwd" && event.cwd === resolve("tests")),
  );
  expect(attachSession(params).cwd).toBe(resolve("tests"));
  expect(attachSession(other).cwd).toBe(other.cwd);
  expect(getSessionRecovery(params).history).toContain(windows ? "Set-Location tests" : "cd tests");
}, 15_000);

test("a fresh backend restores scrollback and cwd and runs only opted-in launch commands", async () => {
  const windows = process.platform === "win32";
  const shell = windows ? "cmd.exe" : bash;
  const params = { sessionId: "cold", cols: 100, rows: 24, shell, cwd: process.cwd() };
  const manual = { ...params, sessionId: "manual" };
  let output = "";
  setSessionEventSink((event) => {
    if (event.kind === "output" && event.sessionId === params.sessionId) output += event.data;
  });
  attachSession(params);
  attachSession(manual);
  if (!windows) {
    const script = resolve(import.meta.dir, "../../../scripts/shell-integration.bash").replaceAll(
      "'",
      "'\\''",
    );
    writePtyInput(params.sessionId, `source '${script}'\r`);
  }
  writePtyInput(params.sessionId, "cd tests\r");
  writePtyInput(params.sessionId, windows ? "echo SAVED_%OS%\r" : "printf 'SAVED_%s\\n' OUTPUT\r");
  const marker = windows ? "SAVED_Windows_NT" : "SAVED_OUTPUT";
  await waitFor(() => output.includes(marker) && attachSession(params).cwd === resolve("tests"));
  const launch = windows
    ? "echo LAUNCH_%OS% && echo launch complete"
    : "printf 'LAUNCH_%s\\n' OUTPUT";
  setSessionLaunch({ sessionId: params.sessionId, command: launch, restart: true });
  setSessionLaunch({ sessionId: manual.sessionId, command: launch, restart: false });
  expect(output).not.toContain("launch complete");
  expect(attachSession(params).replay).toContain(marker);
  expect(attachSession(params).replay).not.toContain(launch);
  killSession(params.sessionId, true);
  killAllSessions();
  flushSessions();

  const proc = Bun.spawn(
    [
      process.execPath,
      "-e",
      `
    import { setWorkspaceDirectory } from "./src/bun/workspace-store";
    import { attachSession, getSessionRecovery, killSession, setSessionEventSink, writePtyInput } from "./src/bun/sessions";
    setWorkspaceDirectory(${JSON.stringify(workspace)});
    const params = ${JSON.stringify({ ...params, cwd: "~" })};
    const manual = ${JSON.stringify(manual)};
    let output = "";
    let manualOutput = "";
    setSessionEventSink((event) => {
      if (event.kind !== "output") return;
      if (event.sessionId === params.sessionId) output += event.data;
      if (event.sessionId === manual.sessionId) manualOutput += event.data;
    });
    const attached = attachSession(params);
    const manualAttach = attachSession(manual);
    const marker = ${JSON.stringify(windows ? "LAUNCH_Windows_NT" : "LAUNCH_OUTPUT")};
    writePtyInput(manual.sessionId, "echo MANUAL_READY\\r");
    const deadline = Date.now() + 4000;
    while ((!output.includes(marker) || !manualOutput.includes("MANUAL_READY")) && Date.now() < deadline)
      await Bun.sleep(20);
    console.log(JSON.stringify({
      attached,
      manualAttach,
      recovery: getSessionRecovery(params),
      launched: output.includes(marker),
      manualLaunched: manualOutput.includes(marker),
    }));
    killSession(params.sessionId);
    killSession(manual.sessionId);
  `,
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  const result = await new Response(proc.stdout).json();
  expect(await proc.exited).toBe(0);
  expect(result.attached.cwd).toBe(resolve("tests"));
  expect(result.attached.replay).toContain(marker);
  expect(result.launched).toBe(true);
  expect(result.manualLaunched).toBe(false);
  expect(result.manualAttach.replay).not.toContain(launch);
  expect(result.recovery.launch.command).toBe(launch);
  if (!windows) expect(result.recovery.history).toContain("cd tests");
}, 15_000);
