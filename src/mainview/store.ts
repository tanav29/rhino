import type { ClosedSession, SessionTab, TerminalTheme } from "../shared/rpc-schema";
import { create } from "zustand";
import { rpc } from "./rpc";

export interface Project {
  id: string;
  name: string;
  path: string;
  color?: string;
  sessions: SessionTab[];
}

export interface Pane {
  id: string;
  sessionId: string;
  direction?: "row" | "column";
}

type Panel = "files" | "git" | null;

export const FONT_SIZE_MIN = 10;
export const FONT_SIZE_MAX = 24;
export const FONT_SIZE_DEFAULT = 13;
export const LINE_HEIGHT_MIN = 1.0;
export const LINE_HEIGHT_MAX = 2.0;
export const LINE_HEIGHT_DEFAULT = 1.38;

const clampFontSize = (value: number) =>
  Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(value)));
const clampLineHeight = (value: number) =>
  Math.min(LINE_HEIGHT_MAX, Math.max(LINE_HEIGHT_MIN, Math.round(value * 100) / 100));

const uuid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `s-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const newSession = (cwd?: string, shell?: string): SessionTab => ({
  id: uuid(),
  title: "Terminal",
  cwd,
  shell,
});
const newProject = (): Project => ({
  id: uuid(),
  name: "Workspace",
  path: ".",
  sessions: [newSession()],
});

interface WorkspaceState {
  projects: Project[];
  lastClosedSession?: ClosedSession;
  activeProjectId: string;
  activeSessionId: string;
  panes: Pane[];
  panel: Panel;
  sidebarCollapsed: boolean;
  hydrated: boolean;
  defaultShell?: string;
  defaultDirectory?: string;
  termFontSize: number;
  termLineHeight: number;
  termCursorBlink: boolean;
  terminalThemes: TerminalTheme[];
  selectedThemeId: string;
  setThemes: (themes: TerminalTheme[], selected: string) => void;
  newOpen: boolean;
  settingsOpen: boolean;
  shells: { name: string; value: string }[];
  lastSessionByProject: Record<string, string>;
  setProjects: (projects: Project[]) => void;
  setActiveProjectId: (id: string) => void;
  setActiveSessionId: (id: string) => void;
  setPanes: (panes: Pane[] | ((prev: Pane[]) => Pane[])) => void;
  setPanel: (panel: Panel) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setHydrated: (hydrated: boolean) => void;
  setDefaultShell: (shell?: string) => void;
  setDefaultDirectory: (directory?: string) => void;
  setTermFontSize: (size: number) => void;
  setTermLineHeight: (lineHeight: number) => void;
  setTermCursorBlink: (blink: boolean) => void;
  setNewOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setShells: (shells: { name: string; value: string }[]) => void;
  hydrate: (snapshot: unknown) => void;
  addSession: (shell?: string, cwd?: string) => void;
  selectSession: (id: string) => void;
  focusSession: (id: string) => void;
  updateTitle: (id: string, title: string) => void;
  closeSession: (id: string) => void;
  selectProject: (id: string) => void;
  removeProject: (id: string) => void;
  createProject: (shell: string | undefined, cwd: string) => void;
  split: (direction: "row" | "column") => void;
  addProject: () => void;
  saveGroup: (id: string | null, name: string, color: string) => void;
  moveSession: (targetId: string) => void;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  projects: [],
  activeProjectId: "",
  activeSessionId: "",
  panes: [],
  panel: null,
  sidebarCollapsed: false,
  hydrated: false,
  defaultShell: undefined,
  termFontSize: FONT_SIZE_DEFAULT,
  termLineHeight: LINE_HEIGHT_DEFAULT,
  termCursorBlink: false,
  terminalThemes: [],
  selectedThemeId: "",
  setThemes: (terminalThemes, selectedThemeId) => set({ terminalThemes, selectedThemeId }),
  newOpen: false,
  settingsOpen: false,
  shells: [],
  lastSessionByProject: {},

  setProjects: (projects) => set({ projects }),
  setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
  setActiveSessionId: (activeSessionId) => set({ activeSessionId }),
  setPanes: (panes) =>
    set((s) => ({
      panes: typeof panes === "function" ? (panes as (prev: Pane[]) => Pane[])(s.panes) : panes,
    })),
  setPanel: (panel) => set({ panel }),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setHydrated: (hydrated) => set({ hydrated }),
  setDefaultShell: (defaultShell) => set({ defaultShell }),
  setDefaultDirectory: (defaultDirectory) => set({ defaultDirectory }),
  setTermFontSize: (termFontSize) => set({ termFontSize: clampFontSize(termFontSize) }),
  setTermLineHeight: (termLineHeight) => set({ termLineHeight: clampLineHeight(termLineHeight) }),
  setTermCursorBlink: (termCursorBlink) => set({ termCursorBlink }),
  setNewOpen: (newOpen) => set({ newOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setShells: (shells) => set({ shells }),

  hydrate: (snapshot) => {
    const snap = snapshot as {
      projects?: unknown;
      lastClosedSession?: ClosedSession;
      activeProjectId?: unknown;
      activeSessionId?: unknown;
      panes?: unknown;
      defaultShell?: unknown;
      defaultDirectory?: unknown;
      termFontSize?: unknown;
      termLineHeight?: unknown;
      termCursorBlink?: unknown;
      sidebarCollapsed?: unknown;
      terminalThemes?: unknown;
      selectedThemeId?: unknown;
    } | null;
    const valid =
      snap?.projects &&
      Array.isArray(snap.projects) &&
      snap.projects.length > 0 &&
      (snap.projects as unknown[]).every((p) => {
        const project = p as Project;
        return Boolean(
          typeof project?.id === "string" &&
          typeof project.name === "string" &&
          typeof project.path === "string" &&
          Array.isArray(project.sessions) &&
          project.sessions.length > 0 &&
          project.sessions.every(
            (session) => typeof session?.id === "string" && typeof session.title === "string",
          ),
        );
      });
    const loaded = valid
      ? (snap!.projects as Project[]).map((project) => ({
          ...project,
          sessions: project.sessions.map((session) => ({
            ...session,
            cwd: typeof session.cwd === "string" ? session.cwd : undefined,
            sourceSessionId: undefined,
          })),
        }))
      : [newProject()];
    const closed = snap?.lastClosedSession;
    const archived = closed?.session;
    const reopenedProject =
      closed &&
      typeof archived?.id === "string" &&
      typeof archived.title === "string" &&
      !loaded.some((project) => project.sessions.some((session) => session.id === archived.id))
        ? loaded.find((project) => project.id === closed.projectId)
        : undefined;
    if (reopenedProject && archived) {
      reopenedProject.sessions.push({
        id: archived.id,
        title: archived.title,
        cwd: typeof archived.cwd === "string" ? archived.cwd : undefined,
        shell: typeof archived.shell === "string" ? archived.shell : undefined,
      });
    }
    const snapshotProjectId =
      typeof snap?.activeProjectId === "string" ? snap.activeProjectId : undefined;
    const projectId =
      reopenedProject?.id ??
      (snapshotProjectId && loaded.some((p) => p.id === snapshotProjectId)
        ? snapshotProjectId
        : loaded[0].id);
    const selectedProject = loaded.find((p) => p.id === projectId) ?? loaded[0];
    const snapshotSessionId =
      typeof snap?.activeSessionId === "string" ? snap.activeSessionId : undefined;
    const reopenedId = reopenedProject ? archived?.id : undefined;
    const sessionId =
      reopenedId ??
      (selectedProject.sessions.some((s) => s.id === snapshotSessionId)
        ? snapshotSessionId!
        : selectedProject.sessions[0].id);
    const seenSessions = new Set<string>();
    const savedPanes = Array.isArray(snap?.panes)
      ? (snap.panes as Pane[]).filter((pane) => {
          if (
            !pane ||
            typeof pane.id !== "string" ||
            seenSessions.has(pane.sessionId) ||
            !selectedProject.sessions.some((session) => session.id === pane.sessionId)
          )
            return false;
          seenSessions.add(pane.sessionId);
          return true;
        })
      : [];
    const panes = savedPanes.length ? savedPanes : [{ id: uuid(), sessionId }];
    if (reopenedId && savedPanes.length) {
      const activePane = panes.findIndex((pane) => pane.sessionId === snapshotSessionId);
      const index = Math.max(0, activePane);
      panes[index] = { ...panes[index], sessionId: reopenedId };
    }
    const rawSize = snap?.termFontSize;
    const parsedSize =
      typeof rawSize === "number" && Number.isFinite(rawSize)
        ? clampFontSize(rawSize)
        : FONT_SIZE_DEFAULT;
    const rawLineHeight = snap?.termLineHeight;
    const parsedLineHeight =
      typeof rawLineHeight === "number" && Number.isFinite(rawLineHeight)
        ? clampLineHeight(rawLineHeight)
        : LINE_HEIGHT_DEFAULT;
    set({
      projects: loaded,
      lastClosedSession: undefined,
      activeProjectId: projectId,
      activeSessionId: sessionId,
      panes,
      defaultShell: typeof snap?.defaultShell === "string" ? snap.defaultShell : undefined,
      defaultDirectory:
        typeof snap?.defaultDirectory === "string" ? snap.defaultDirectory : undefined,
      termFontSize: parsedSize,
      termLineHeight: parsedLineHeight,
      termCursorBlink: typeof snap?.termCursorBlink === "boolean" ? snap.termCursorBlink : false,
      terminalThemes: Array.isArray(snap?.terminalThemes)
        ? snap.terminalThemes.filter(
            (t): t is TerminalTheme =>
              t &&
              typeof t.id === "string" &&
              typeof t.name === "string" &&
              t.colors &&
              typeof t.colors === "object",
          )
        : [],
      selectedThemeId: typeof snap?.selectedThemeId === "string" ? snap.selectedThemeId : "",
      sidebarCollapsed: snap?.sidebarCollapsed === true,
      hydrated: true,
    });
  },

  addSession: (shell, cwd) => {
    const { projects, activeProjectId, defaultShell } = get();
    const project = projects.find((p) => p.id === activeProjectId);
    if (!project) return;
    const session = newSession(cwd, shell ?? defaultShell);
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === project.id ? { ...p, sessions: [...p.sessions, session] } : p,
      ),
      activeSessionId: session.id,
      panes: s.panes.length
        ? s.panes.map((pane) =>
            pane.sessionId === s.activeSessionId ? { ...pane, sessionId: session.id } : pane,
          )
        : s.panes,
      defaultShell: shell ? shell : s.defaultShell,
    }));
  },

  focusSession: (id) => set({ activeSessionId: id }),

  selectSession: (id) =>
    set((s) => ({
      activeSessionId: id,
      lastSessionByProject: { ...s.lastSessionByProject, [s.activeProjectId]: id },
      panes: s.panes.some((pane) => pane.sessionId === id)
        ? s.panes
        : s.panes.map((pane) =>
            pane.sessionId === s.activeSessionId ? { ...pane, sessionId: id } : pane,
          ),
    })),

  updateTitle: (id, title) =>
    set((s) => {
      const project = s.projects.find((p) => p.sessions.some((session) => session.id === id));
      if (!project || project.sessions.find((session) => session.id === id)?.title === title)
        return s;
      return {
        projects: s.projects.map((p) =>
          p === project
            ? {
                ...p,
                sessions: p.sessions.map((session) =>
                  session.id === id ? { ...session, title } : session,
                ),
              }
            : p,
        ),
      };
    }),

  closeSession: (id) => {
    const { projects, activeProjectId, lastClosedSession } = get();
    const project = projects.find((p) => p.id === activeProjectId);
    const sessions = project?.sessions ?? [];
    const session = sessions.find((item) => item.id === id);
    if (!session) return;
    rpc.send.killSession({ sessionId: id, keepHistory: true });
    if (lastClosedSession) rpc.send.killSession({ sessionId: lastClosedSession.session.id });
    const replacement =
      sessions.length === 1 ? newSession(undefined, get().defaultShell) : undefined;
    const next = replacement ?? sessions.find((s) => s.id !== id);
    set((s) => {
      const filteredProjects = s.projects.map((p) =>
        p.id === s.activeProjectId
          ? {
              ...p,
              sessions: replacement ? [replacement] : p.sessions.filter((sess) => sess.id !== id),
            }
          : p,
      );
      const remainingPanes = s.panes.filter((pane) => pane.sessionId !== id);
      const nextPanes = remainingPanes.length
        ? remainingPanes
        : next
          ? [{ id: uuid(), sessionId: next.id }]
          : [];
      const nextId = nextPanes[0]?.sessionId;
      const shouldSwitch = s.activeSessionId === id && nextId;
      return {
        projects: filteredProjects,
        lastClosedSession: { projectId: activeProjectId, session },
        panes: nextPanes,
        ...(shouldSwitch
          ? {
              activeSessionId: nextId,
              lastSessionByProject: { ...s.lastSessionByProject, [s.activeProjectId]: nextId },
            }
          : {}),
      };
    });
  },

  selectProject: (id) =>
    set((s) => {
      const next = s.projects.find((p) => p.id === id);
      if (!next) return {};
      const sessionId = next.sessions.some((sess) => sess.id === s.lastSessionByProject[id])
        ? s.lastSessionByProject[id]
        : next.sessions[0].id;
      return {
        activeProjectId: id,
        activeSessionId: sessionId,
        panes: [{ id: uuid(), sessionId }],
        lastSessionByProject: { ...s.lastSessionByProject, [s.activeProjectId]: s.activeSessionId },
      };
    }),

  removeProject: (id) => {
    const { projects, activeProjectId, lastClosedSession } = get();
    const target = projects.find((p) => p.id === id);
    if (!target) return;
    target.sessions.forEach((sess) => rpc.send.killSession({ sessionId: sess.id }));
    const closed = lastClosedSession?.projectId === id ? lastClosedSession : undefined;
    if (closed) rpc.send.killSession({ sessionId: closed.session.id });
    const remaining = projects.filter((p) => p.id !== id);
    const fallback = remaining.length ? remaining : [newProject()];
    const isActive = activeProjectId === id;
    set({
      projects: fallback,
      lastClosedSession: closed ? undefined : lastClosedSession,
      ...(isActive
        ? {
            activeProjectId: fallback[0].id,
            activeSessionId: fallback[0].sessions[0].id,
            panes: [{ id: uuid(), sessionId: fallback[0].sessions[0].id }],
          }
        : {}),
    });
  },

  createProject: (shell, cwd) => {
    if (!cwd) return;
    const { projects } = get();
    const session = newSession(cwd, shell);
    const p: Project = {
      id: uuid(),
      name: cwd.split(/[\\/]/).filter(Boolean).pop() || `Project ${projects.length + 1}`,
      path: cwd,
      sessions: [session],
    };
    set((s) => ({
      projects: [...s.projects, p],
      activeProjectId: p.id,
      activeSessionId: p.sessions[0].id,
      panes: [{ id: uuid(), sessionId: p.sessions[0].id }],
    }));
  },

  split: (direction) => {
    const { projects, activeProjectId, activeSessionId } = get();
    const project = projects.find((p) => p.id === activeProjectId);
    const activeSession = project?.sessions.find((s) => s.id === activeSessionId);
    if (!project || !activeSession) return;
    const session = newSession(undefined, activeSession.shell);
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === project.id ? { ...p, sessions: [...p.sessions, session] } : p,
      ),
      activeSessionId: session.id,
      panes: [
        ...s.panes.map((pane, index) => (index === 0 ? { ...pane, direction } : pane)),
        { id: uuid(), sessionId: session.id, direction },
      ],
    }));
  },

  addProject: () => set({ newOpen: true }),
  saveGroup: (id, name, color) => {
    if (!name.trim()) return;
    if (id) {
      set((s) => ({
        projects: s.projects.map((p) => (p.id === id ? { ...p, name: name.trim(), color } : p)),
      }));
      return;
    }
    const session = newSession(undefined, get().defaultShell);
    const group: Project = { id: uuid(), name: name.trim(), color, path: ".", sessions: [session] };
    set((s) => ({
      projects: [...s.projects, group],
      activeProjectId: group.id,
      activeSessionId: session.id,
      panes: [{ id: uuid(), sessionId: session.id }],
    }));
  },
  moveSession: (targetId) => {
    const { projects, activeProjectId, activeSessionId } = get();
    const source = projects.find((p) => p.id === activeProjectId);
    const target = projects.find((p) => p.id === targetId);
    const session = source?.sessions.find((s) => s.id === activeSessionId);
    if (!source || !target || !session || source.id === target.id) return;
    const remaining = source.sessions.filter((s) => s.id !== session.id);
    if (!remaining.length) remaining.push(newSession(undefined, get().defaultShell));
    set({
      projects: projects.map((p) =>
        p.id === source.id
          ? { ...p, sessions: remaining }
          : p.id === target.id
            ? { ...p, sessions: [...p.sessions, session] }
            : p,
      ),
      activeProjectId: target.id,
      activeSessionId: session.id,
      panes: [{ id: uuid(), sessionId: session.id }],
    });
  },
}));

export const selectProject = (state: WorkspaceState) =>
  state.projects.find((p) => p.id === state.activeProjectId);
export const selectSessions = (state: WorkspaceState) =>
  state.projects.find((p) => p.id === state.activeProjectId)?.sessions ?? [];
export const selectActiveSession = (state: WorkspaceState) =>
  selectSessions(state).find((s) => s.id === state.activeSessionId);
