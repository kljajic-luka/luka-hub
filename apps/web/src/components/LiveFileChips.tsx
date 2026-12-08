import type { AgentActivityItem, FileChangeSummary } from "../types.ts";

export interface LiveFileChip {
  path: string;
  additions: number;
  deletions: number;
}

const EDIT_TOOL_RE = /(edit|write|replace|patch|create|delete|multi_edit|multiedit|notebookedit)/i;

/** Combines edited files from activity with live git status counts. */
export function buildLiveFileChips(
  activity: AgentActivityItem[],
  gitFiles: FileChangeSummary[] | undefined,
  maxChips = 5
): { visible: LiveFileChip[]; overflow: number } {
  const byPath = new Map<string, LiveFileChip>();
  for (const f of gitFiles ?? []) {
    byPath.set(f.path, {
      path: f.path,
      additions: f.additions,
      deletions: f.deletions
    });
  }
  for (const item of activity) {
    if (item.kind !== "tool" || !item.detail) continue;
    if (!EDIT_TOOL_RE.test(item.title)) continue;
    const candidate = (item.detail.trim().split(/\s+/)[0] ?? "").replace(/\\/g, "/");
    if (!candidate || (!candidate.includes("/") && !candidate.includes("."))) continue;
    const alreadyMatched = Array.from(byPath.keys()).some((existing) => {
      const norm = existing.replace(/\\/g, "/");
      return norm === candidate || candidate.endsWith(`/${norm}`) || norm.endsWith(`/${candidate}`);
    });
    if (!alreadyMatched) {
      byPath.set(candidate, { path: candidate, additions: 0, deletions: 0 });
    }
  }

  const all = Array.from(byPath.values());
  return {
    visible: all.slice(0, maxChips),
    overflow: Math.max(0, all.length - maxChips)
  };
}

interface FileChipsRowProps {
  files: LiveFileChip[];
  maxChips?: number;
  onOpenFileDiff: (filePath: string | null) => void;
}

export function FileChipsRow({ files, maxChips = 5, onOpenFileDiff }: FileChipsRowProps) {
  if (files.length === 0) return null;
  const visible = files.slice(0, maxChips);
  const overflow = Math.max(0, files.length - maxChips);

  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Changed files">
      {visible.map((file) => {
        const name = file.path.split(/[\\/]/).pop() ?? file.path;
        return (
          <button
            key={file.path}
            type="button"
            title={file.path}
            onClick={() => onOpenFileDiff(file.path)}
            className="hit-44 inline-flex min-h-[28px] max-w-full items-center gap-1.5 rounded-lg bg-[var(--bg-card)] px-2 py-1 font-mono text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] hairline"
          >
            <span className="truncate">{name}</span>
            {(file.additions > 0 || file.deletions > 0) && (
              <span className="shrink-0 tabular-nums">
                <span className="text-[var(--diff-add-fg)]">+{file.additions}</span>{" "}
                <span className="text-[var(--diff-del-fg)]">-{file.deletions}</span>
              </span>
            )}
          </button>
        );
      })}
      {overflow > 0 && (
        <button
          type="button"
          onClick={() => onOpenFileDiff(null)}
          className="hit-44 inline-flex min-h-[28px] items-center rounded-lg bg-[var(--bg-card)] px-2 py-1 text-[11px] font-medium tabular-nums text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] hairline"
        >
          +{overflow} more
        </button>
      )}
    </div>
  );
}

interface LiveFileChipsProps {
  activity: AgentActivityItem[];
  gitFiles?: FileChangeSummary[];
  maxChips?: number;
  onOpenFileDiff: (filePath: string | null) => void;
}

export function LiveFileChips({
  activity,
  gitFiles,
  maxChips = 5,
  onOpenFileDiff
}: LiveFileChipsProps) {
  const { visible } = buildLiveFileChips(activity, gitFiles, Number.MAX_SAFE_INTEGER);
  return <FileChipsRow files={visible} maxChips={maxChips} onOpenFileDiff={onOpenFileDiff} />;
}
