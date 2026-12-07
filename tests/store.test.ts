import { beforeEach, expect, mock, test } from "bun:test";

const kill = mock(() => {});
mock.module("../src/mainview/rpc", () => ({ rpc: { send: { killSession: kill } } }));
const { useWorkspaceStore } = await import("../src/mainview/store");

beforeEach(() => {
  useWorkspaceStore.getState().hydrate(null);
  kill.mockClear();
});

test("invalid and empty saved workspaces recover to a usable terminal", () => {
  for (const snapshot of [{ projects: [] }, { projects: [{ id: "broken", sessions: [] }] }]) {
    useWorkspaceStore.getState().hydrate(snapshot);
    const state = useWorkspaceStore.getState();
    expect(state.projects[0].sessions).toHaveLength(1);
    expect(state.panes[0].sessionId).toBe(state.activeSessionId);
  }
});

test("selecting a visible split focuses it without duplicating panes", () => {
  useWorkspaceStore.getState().split("row");
  const split = useWorkspaceStore.getState();
  split.selectSession(split.panes[1].sessionId);
  expect(new Set(useWorkspaceStore.getState().panes.map((pane) => pane.sessionId)).size).toBe(2);
  useWorkspaceStore.getState().closeSession(split.activeSessionId);
  const closed = useWorkspaceStore.getState();
  expect(closed.panes).toHaveLength(1);
  expect(closed.activeSessionId).toBe(closed.panes[0].sessionId);
});

test("closing the last terminal creates a working replacement", () => {
  const id = useWorkspaceStore.getState().activeSessionId;
  useWorkspaceStore.getState().closeSession(id);
  const state = useWorkspaceStore.getState();
  expect(kill).toHaveBeenCalledWith({ sessionId: id, keepHistory: true });
  expect(state.activeSessionId).not.toBe(id);
  expect(state.projects[0].sessions).toHaveLength(1);
  expect(state.panes[0].sessionId).toBe(state.activeSessionId);
});

test("launching the app reopens the latest closed terminal once and focuses its pane", () => {
  const original = useWorkspaceStore.getState();
  original.addSession("test-shell", "/first");
  const first = useWorkspaceStore.getState();
  first.closeSession(first.activeSessionId);
  original.addSession("test-shell", "/latest");
  const latest = useWorkspaceStore.getState();
  const latestId = latest.activeSessionId;
  latest.closeSession(latestId);
  expect(kill).toHaveBeenLastCalledWith({ sessionId: first.activeSessionId });
  const snapshot = JSON.parse(JSON.stringify(useWorkspaceStore.getState()));
  original.hydrate(snapshot);
  const restored = useWorkspaceStore.getState();
  expect(restored.activeSessionId).toBe(latestId);
  expect(restored.panes[0].sessionId).toBe(latestId);
  expect(restored.projects[0].sessions).toEqual([
    expect.objectContaining({ id: original.activeSessionId }),
    expect.objectContaining({ id: latestId, cwd: "/latest", shell: "test-shell" }),
  ]);
  expect(restored.lastClosedSession).toBeUndefined();
  original.hydrate(JSON.parse(JSON.stringify(restored)));
  expect(useWorkspaceStore.getState().projects[0].sessions).toHaveLength(2);
});

test("title changes preserve unrelated projects and duplicate titles do not notify subscribers", () => {
  const store = useWorkspaceStore.getState();
  const original = store.projects[0];
  store.saveGroup(null, "Other", "#ffffff");
  const before = useWorkspaceStore.getState();
  const updates = mock(() => {});
  const unsubscribe = useWorkspaceStore.subscribe(updates);
  try {
    before.updateTitle(before.activeSessionId, "New title");
    const after = useWorkspaceStore.getState();
    expect(after.projects[0]).toBe(original);
    expect(after.projects[1]).not.toBe(before.projects[1]);
    expect(after.projects[1].sessions[0].title).toBe("New title");
    expect(updates).toHaveBeenCalledTimes(1);
    after.updateTitle(after.activeSessionId, "New title");
    after.updateTitle("closed-session", "Late title");
    expect(useWorkspaceStore.getState()).toBe(after);
    expect(updates).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
  }
});

test("new tabs, splits and replacement terminals do not inherit a project directory", () => {
  for (const action of ["tab", "split", "replace"] as const) {
    const store = useWorkspaceStore.getState();
    store.hydrate(null);
    store.setDefaultDirectory("/saved/default");
    store.createProject("test-shell", "/previous/project");
    const active = useWorkspaceStore.getState();
    if (action === "tab") active.addSession();
    else if (action === "split") active.split("row");
    else active.closeSession(active.activeSessionId);
    const state = useWorkspaceStore.getState();
    const session = state.projects
      .find((project) => project.id === state.activeProjectId)!
      .sessions.find((session) => session.id === state.activeSessionId)!;
    expect(session.cwd).toBeUndefined();
    expect(session.sourceSessionId).toBeUndefined();
  }
});

test("restoring a workspace keeps saved terminal directories and discards inheritance", () => {
  const store = useWorkspaceStore.getState();
  store.createProject("test-shell", "/saved/project");
  const snapshot = JSON.parse(JSON.stringify(useWorkspaceStore.getState()));
  const project = snapshot.projects.find(
    (project: { id: string }) => project.id === snapshot.activeProjectId,
  );
  project.sessions[0].sourceSessionId = "previous-terminal";
  store.hydrate(snapshot);
  const restored = useWorkspaceStore.getState().projects.find((p) => p.id === project.id)!;
  expect(restored.path).toBe("/saved/project");
  expect(restored.sessions[0].shell).toBe("test-shell");
  expect(restored.sessions[0].cwd).toBe("/saved/project");
  expect(restored.sessions[0].sourceSessionId).toBeUndefined();
});

test("sidebar visibility restores from saved workspaces and defaults open for older snapshots", () => {
  const store = useWorkspaceStore.getState();
  store.setSidebarCollapsed(true);
  const snapshot = JSON.parse(JSON.stringify(useWorkspaceStore.getState()));
  store.hydrate(null);
  expect(useWorkspaceStore.getState().sidebarCollapsed).toBe(false);
  store.hydrate(snapshot);
  expect(useWorkspaceStore.getState().sidebarCollapsed).toBe(true);
  for (const value of [false, undefined, "true"]) {
    store.hydrate({ ...snapshot, sidebarCollapsed: value });
    expect(useWorkspaceStore.getState().sidebarCollapsed).toBe(false);
  }
});
