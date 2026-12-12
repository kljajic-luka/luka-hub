import type { AgentActivityItem, FileChangeSummary } from "../types.ts";

export interface LiveFileChip {
  path: string;
  additions: number;
  deletions: number;
}

import { classifyStep } from "@luka-ai-hub/core/activity";

/** Live paths require edit evidence. Git may resolve a path but cannot attribute line counts. */
export function buildLiveFileChips(
  activity: AgentActivityItem[],
  gitFiles: FileChangeSummary[] | undefined,
  maxChips = 5
): { visible: LiveFileChip[]; overflow: number } {
  const byPath = new Map<string, LiveFileChip>();
  for (const item of activity) {
    if (item.kind !== "tool" || item.status === "error" || classifyStep(item) !== "edit") continue;
    const candidate = item.detail?.trim().replace(/\\/g, "/");
    if (!candidate || !/^[\w./@ -]+$/.test(candidate)) continue;
    const matches = gitFiles?.filter(f => f.path === candidate || candidate.endsWith(`/${f.path}`));
    const path = matches?.length === 1 ? matches[0]!.path : candidate;
    // The working tree can contain earlier edits to this same file. Only saved turn counts are scoped.
    byPath.set(path, { path, additions: 0, deletions: 0 });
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
            className="hit-44 inline-flex min-h-[28px] max-w-full items-center gap-1.5 rounded-md bg-surface-raised px-2 py-1 font-mono text-caption text-fg-2 transition-colors hover:bg-surface-hover hover:text-fg hairline"
          >
            <span className="truncate">{name}</span>
            {(file.additions > 0 || file.deletions > 0) && (
              <span className="shrink-0 tabular-nums">
                <span className="text-diff-add-fg">+{file.additions}</span>{" "}
                <span className="text-diff-del-fg">-{file.deletions}</span>
              </span>
            )}
          </button>
        );
      })}
      {overflow > 0 && (
        <button
          type="button"
          onClick={() => onOpenFileDiff(null)}
          className="hit-44 inline-flex min-h-[28px] items-center rounded-md bg-surface-raised px-2 py-1 text-caption font-medium tabular-nums text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg hairline"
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
