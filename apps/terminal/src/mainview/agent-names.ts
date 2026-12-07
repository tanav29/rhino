const displayNames = new Map([
  ["aider", "Aider"],
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["copilot", "GitHub Copilot"],
  ["cursor", "Cursor"],
  ["gemini", "Gemini CLI"],
  ["opencode", "OpenCode"],
  ["pi", "Pi"],
]);

export function agentDisplayName(name: string) {
  return displayNames.get(name.toLowerCase()) ?? name;
}
