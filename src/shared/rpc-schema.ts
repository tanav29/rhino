import type { RPCSchema } from "electrobun/view";

export interface ShellOption {
  name: string;
  value: string;
}

export type AgentStatus = "working" | "blocked" | "idle" | "needs-attention";
export interface AgentInfo {
  sessionId: string;
  name: string;
  status: AgentStatus;
  source: "reported" | "activity";
}

export interface BrowseEntry {
  name: string;
  path: string;
}

export interface DirectoryListing {
  path: string;
  parent: string | null;
  entries: BrowseEntry[];
  error?: string;
}

export type GitDiffResult =
  | { kind: "added"; contents: string }
  | { kind: "diff"; patch: string }
  | { kind: "empty" }
  | { error: string };

/** Serialized workspace layout persisted by the main process. */
export interface TerminalTheme {
  id: string;
  name: string;
  colors: Record<string, string>;
}

export interface WorkspaceSnapshot {
  projects: unknown[];
  lastClosedSession?: ClosedSession;
  activeProjectId: string;
  activeSessionId: string;
  panes: unknown[];
  defaultShell?: string;
  defaultDirectory?: string;
  termFontSize?: number;
  termLineHeight?: number;
  termCursorBlink?: boolean;
  sidebarCollapsed?: boolean;
  terminalThemes?: TerminalTheme[];
  selectedThemeId?: string;
}

export interface SessionTab {
  id: string;
  title: string;
  shell?: string;
  cwd?: string;
  sourceSessionId?: string;
}

export interface ClosedSession {
  projectId: string;
  session: SessionTab;
}

export interface AttachSessionParams {
  sessionId: string;
  sourceSessionId?: string;
  shell?: string;
  cwd?: string;
  cols: number;
  rows: number;
}

export interface AttachSessionResult {
  title: string;
  /** Current directory on the backend, or null when unavailable (e.g. SSH/WSL). */
  cwd: string | null;
  /** Scrollback replay so re-attaching restores terminal history. */
  replay: string;
  /** UTF-16 output position covered by replay, before replay filtering. */
  outputOffset?: number;
}

export interface SessionRecovery {
  history: string[];
  launch: { command: string; restart: boolean; cwd: string; shell: string } | null;
}

export interface BackendStatus {
  running: boolean;
  shared: boolean;
  port: number;
  pin: string;
  urls: string[];
  error?: string;
  internet: {
    state: "stopped" | "starting" | "running" | "error";
    url?: string;
    error?: string;
  };
}

export type RpcClient = {
  request: {
    [M in keyof AppRPC["bun"]["requests"]]: (
      params: AppRPC["bun"]["requests"][M]["params"],
    ) => Promise<AppRPC["bun"]["requests"][M]["response"]>;
  };
  send: {
    [M in keyof AppRPC["bun"]["messages"]]: (params: AppRPC["bun"]["messages"][M]) => void;
  };
};

/**
 * Typed RPC contract between the Bun main process (`bun`) and the React
 * webview (`webview`).
 *
 * - `bun.requests` run in the main process, called from the webview.
 * - `bun.messages` are received by the main process, sent from the webview.
 * - `webview.messages` are received by the webview, sent from the main process.
 */
/**
 * Handler map implemented by the main process for `bun.requests`.
 * Mirrors Electrobun's optional-keyed RPCRequestHandlerObject shape.
 */
export type BunRequestHandlers = {
  [M in keyof AppRPC["bun"]["requests"]]?: (
    params: AppRPC["bun"]["requests"][M]["params"],
  ) => AppRPC["bun"]["requests"][M]["response"] | Promise<AppRPC["bun"]["requests"][M]["response"]>;
};

export type AppRPC = {
  bun: RPCSchema<{
    requests: {
      getBackendStatus: { params: {}; response: BackendStatus };
      setInternetSharing: { params: { enabled: boolean }; response: BackendStatus };
      copyBackendShareLink: { params: {}; response: null };
      configureBackend: {
        params: { shared: boolean; port: number; regeneratePin?: boolean };
        response: BackendStatus;
      };
      installMarketplaceThemes: { params: { extension: string }; response: TerminalTheme[] };
      listAgents: { params: {}; response: AgentInfo[] };
      openTerminalLink: { params: { sessionId: string; target: string }; response: null };
      listShells: { params: {}; response: ShellOption[] };
      browseDirectory: { params: { path?: string }; response: DirectoryListing };
      listProjectFiles: { params: { cwd: string }; response: { paths: string[]; error?: string } };
      readGitStatus: { params: { cwd: string }; response: string };
      readGitDiff: { params: { cwd: string; path: string }; response: GitDiffResult };
      loadWorkspace: { params: {}; response: WorkspaceSnapshot | null };
      saveWorkspace: { params: { workspace: WorkspaceSnapshot }; response: null };
      attachSession: { params: AttachSessionParams; response: AttachSessionResult };
      getSessionRecovery: { params: { sessionId: string }; response: SessionRecovery };
      setSessionLaunch: {
        params: { sessionId: string; command: string; restart: boolean };
        response: SessionRecovery;
      };
    };
    messages: {
      ptyInput: { sessionId: string; data: string };
      ptyResize: { sessionId: string; cols: number; rows: number };
      killSession: { sessionId: string; keepHistory?: boolean };
      focusedSession: { sessionId: string | null };
      windowTheme: { background: string };
    };
  }>;
  webview: RPCSchema<{
    requests: {};
    messages: {
      ptyOutput: { sessionId: string; data: string; offset?: number };
      ptyTitle: { sessionId: string; title: string };
      ptyCwd: { sessionId: string; cwd: string | null };
      ptyExit: { sessionId: string };
    };
  }>;
};
