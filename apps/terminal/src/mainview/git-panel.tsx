import { useEffect, useState } from "react";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { PatchDiff } from "@pierre/diffs/react";
import { Button } from "@/components/ui/button";
import { parseGitStatus, type GitChangedFile } from "./git-status";
import { rpc } from "./rpc";
import type { GitDiffResult } from "../shared/rpc-schema";

type DiffStyle = "unified" | "split";

const statusColors: Record<GitChangedFile["status"], string> = {
  added: "text-success",
  untracked: "text-success",
  modified: "text-warning",
  deleted: "text-destructive",
  renamed: "text-primary",
  ignored: "text-muted-foreground",
};

export function GitPanel({ cwd }: { cwd?: string }) {
  const [files, setFiles] = useState<GitChangedFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [diffStyle, setDiffStyle] = useState<DiffStyle>("unified");

  useEffect(() => {
    let cancelled = false;
    setFiles(null);
    setError(null);
    setSelected(null);
    rpc.request
      .readGitStatus({ cwd: cwd ?? "." })
      .then((text) => {
        if (!cancelled) setFiles(parseGitStatus(text));
      })
      .catch(() => {
        if (!cancelled) setError("Git unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [cwd]);

  if (selected) {
    return (
      <DiffViewer
        cwd={cwd}
        path={selected}
        diffStyle={diffStyle}
        onDiffStyleChange={setDiffStyle}
        onClose={() => setSelected(null)}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {error ? (
        <p className="px-3 py-2 text-muted-foreground">{error}</p>
      ) : files === null ? (
        <div role="status" className="px-3 py-2 text-muted-foreground">
          Loading changes…
        </div>
      ) : files.length === 0 ? (
        <p className="px-3 py-2 text-muted-foreground">Working tree clean</p>
      ) : (
        <>
          <div className="flex h-7 shrink-0 items-center justify-between gap-2 px-3 text-muted-foreground">
            <h2 className="font-medium">Changed files</h2>
            <span className="tabular-nums">{files.length}</span>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1">
            {files.map(({ path, status, code }) => {
              const separator = path.lastIndexOf("/");
              return (
                <li key={path}>
                  <button
                    type="button"
                    title={path}
                    aria-label={`${path} (${status})`}
                    onClick={() => setSelected(path)}
                    className="flex h-6 w-full items-center gap-2 rounded-sm px-1.5 text-left hover:bg-sidebar-accent"
                  >
                    <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
                      <span className="max-w-full shrink-0 truncate">
                        {path.slice(separator + 1)}
                      </span>
                      {separator >= 0 && (
                        <span className="truncate text-[11px] text-muted-foreground">
                          {path.slice(0, separator)}
                        </span>
                      )}
                    </span>
                    <span
                      aria-hidden
                      className={`min-w-4 shrink-0 text-right font-mono text-[11px] ${statusColors[status]}`}
                    >
                      {code.trim()}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function createAddedPatch(path: string, contents: string) {
  const lines = contents.endsWith("\n") ? contents.slice(0, -1).split("\n") : contents.split("\n");
  return [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${path}`,
    ...(lines.length > 0 && lines[0] !== ""
      ? [`@@ -0,0 +${lines.length} @@`, ...lines.map((line) => `+${line}`)]
      : []),
    "",
  ].join("\n");
}

function DiffViewer({
  cwd,
  path,
  diffStyle,
  onDiffStyleChange,
  onClose,
}: {
  cwd?: string;
  path: string;
  diffStyle: DiffStyle;
  onDiffStyleChange: (style: DiffStyle) => void;
  onClose: () => void;
}) {
  const [diff, setDiff] = useState<GitDiffResult | null>(null);
  // A selected file should show its patch immediately; collapsing remains
  // available for large diffs without making the panel look empty.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setDiff(null);
    rpc.request
      .readGitDiff({ cwd: cwd ?? ".", path })
      .then((data) => {
        if (!cancelled) setDiff(data);
      })
      .catch(() => {
        if (!cancelled) setDiff({ error: "Unable to load diff" });
      });
    return () => {
      cancelled = true;
    };
  }, [cwd, path]);

  const renderHeader = (stats?: { additions: number; deletions: number }) => (
    <div className="flex h-8 items-center gap-1 border-b border-(--chrome-border) bg-sidebar px-1.5 text-xs text-sidebar-foreground">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Back to changed files"
        onClick={onClose}
        title="Back to changed files"
      >
        <ArrowLeft />
      </Button>
      <span title={path} className="min-w-0 flex-1 truncate font-medium">
        {path.slice(path.lastIndexOf("/") + 1)}
      </span>
      {stats && (
        <>
          <span className="flex shrink-0 gap-1.5 font-mono text-[11px] tabular-nums">
            {stats.additions > 0 && <span className="text-success">+{stats.additions}</span>}
            {stats.deletions > 0 && <span className="text-destructive">−{stats.deletions}</span>}
          </span>
          <select
            aria-label="Diff layout"
            value={diffStyle}
            onChange={(event) =>
              onDiffStyleChange(event.target.value === "split" ? "split" : "unified")
            }
            className="h-6 shrink-0 rounded-sm border border-sidebar-border bg-sidebar px-1 text-[11px] text-sidebar-foreground"
          >
            <option value="unified">Unified</option>
            <option value="split">Split</option>
          </select>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`${collapsed ? "Expand" : "Collapse"} diff for ${path}`}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((value) => !value)}
          >
            <ChevronDown className={collapsed ? "-rotate-90" : undefined} />
          </Button>
        </>
      )}
    </div>
  );

  const renderPatchHeader = (fileDiff: {
    hunks: { additionLines: number; deletionLines: number }[];
  }) =>
    renderHeader({
      additions: fileDiff.hunks.reduce((total, hunk) => total + hunk.additionLines, 0),
      deletions: fileDiff.hunks.reduce((total, hunk) => total + hunk.deletionLines, 0),
    });

  return (
    <div className="h-full overflow-auto">
      {!diff ? (
        <>
          {renderHeader()}
          <div role="status" className="px-3 py-2 text-muted-foreground">
            Loading diff…
          </div>
        </>
      ) : "error" in diff ? (
        <>
          {renderHeader()}
          <p className="px-3 py-2 text-muted-foreground">{diff.error}</p>
        </>
      ) : diff.kind === "added" || diff.kind === "diff" ? (
        <PatchDiff
          patch={diff.kind === "added" ? createAddedPatch(path, diff.contents) : diff.patch}
          renderCustomHeader={renderPatchHeader}
          options={{
            themeType: "dark",
            diffStyle,
            theme: "github-dark-default",
            collapsed,
            unsafeCSS: `
              :host { --diffs-font-size: 12px; --diffs-line-height: 18px; --diffs-font-family: var(--font-mono); --diffs-header-font-family: var(--font-sans); }
              :host, pre { --diffs-bg: var(--background); --diffs-fg: var(--foreground); }
              :host { background-color: var(--background) !important; }
              [data-separator] { border-radius: 2px; }
              *, *::before, *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
            `,
          }}
          className="h-full w-full font-mono"
        />
      ) : (
        <>
          {renderHeader()}
          <p className="px-3 py-2 text-muted-foreground">No changes to display.</p>
        </>
      )}
    </div>
  );
}
