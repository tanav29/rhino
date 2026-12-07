import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { RpcClient, SessionRecovery } from "../shared/rpc-schema";

export function SessionRecoverySettings({
  sessionId,
  title,
  rpc,
}: {
  sessionId: string;
  title: string;
  rpc: RpcClient;
}) {
  const [recovery, setRecovery] = useState<SessionRecovery | null>(null);
  const [command, setCommand] = useState("");
  const [restart, setRestart] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let disposed = false;
    void rpc.request.getSessionRecovery({ sessionId }).then(
      (result) => {
        if (disposed) return;
        setRecovery(result);
        setCommand(result.launch?.command ?? "");
        setRestart(result.launch?.restart ?? false);
      },
      (cause: Error) => {
        if (!disposed) setError(cause.message);
      },
    );
    return () => {
      disposed = true;
    };
  }, [rpc, sessionId]);

  async function save() {
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const result = await rpc.request.setSessionLaunch({
        sessionId,
        command,
        restart: !!command.trim() && restart,
      });
      setRecovery(result);
      setCommand(result.launch?.command ?? "");
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save launch command");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <h2 className="text-sm font-semibold">Session</h2>
      <p className="mt-1 truncate text-muted-foreground" title={title}>
        {title}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="my-4 grid gap-4">
          {recovery ? (
            <>
              <div className="grid gap-2">
                <label htmlFor="terminal-launch-command" className="font-medium">
                  Launch command
                </label>
                <input
                  id="terminal-launch-command"
                  className="h-8 min-w-0 rounded-md border border-input bg-background px-2.5 font-mono outline-none focus-visible:border-ring"
                  placeholder="pnpm dev"
                  spellCheck={false}
                  maxLength={4096}
                  value={command}
                  disabled={saving}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSaved(false);
                    setCommand(value);
                    if (value.trim() !== recovery.launch?.command) setRestart(false);
                  }}
                />
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={restart}
                    disabled={!command.trim() || saving}
                    onChange={(event) => {
                      setSaved(false);
                      setRestart(event.target.checked);
                    }}
                  />
                  Run this command when a new backend restores this tab
                </label>
                <p className="break-all text-muted-foreground">
                  {command.trim() === recovery.launch?.command
                    ? `Saved launch directory: ${recovery.launch.cwd}`
                    : "Saving a new command uses the terminal’s current working directory."}
                </p>
              </div>
              <section aria-labelledby="terminal-command-history" className="grid gap-2">
                <h3 id="terminal-command-history" className="font-medium">
                  Recent commands
                </h3>
                {recovery.history.length ? (
                  <ol className="max-h-52 overflow-auto rounded-md border border-border bg-sidebar font-mono">
                    {[...recovery.history].reverse().map((entry, index) => (
                      <li
                        key={index}
                        className="whitespace-pre-wrap break-all border-b border-border px-2.5 py-1.5 last:border-b-0"
                      >
                        {entry}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-muted-foreground">
                    Shell integration records commands here. Previous terminal output is available
                    in scrollback.
                  </p>
                )}
              </section>
            </>
          ) : (
            !error && <p role="status">Loading terminal history…</p>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={!recovery || saving}>
            Save launch command
          </Button>
          {saved && (
            <span role="status" className="text-muted-foreground">
              Saved
            </span>
          )}
        </div>
      </form>
    </>
  );
}
