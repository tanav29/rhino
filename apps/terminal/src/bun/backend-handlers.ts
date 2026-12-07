import { installMarketplaceThemes } from "./themes";
import { createApiHandlers } from "./api";
import { attachSession, getSessionRecovery, listAgents, setSessionLaunch } from "./sessions";
import { loadWorkspace, saveWorkspace } from "./workspace-store";
import type { WorkspaceSnapshot } from "../shared/rpc-schema";

export function createBackendHandlers() {
  return {
    ...createApiHandlers(),
    installMarketplaceThemes,
    attachSession,
    getSessionRecovery,
    setSessionLaunch,
    listAgents,
    loadWorkspace,
    saveWorkspace: ({ workspace }: { workspace: WorkspaceSnapshot }) => {
      saveWorkspace(workspace);
      return null;
    },
  };
}
