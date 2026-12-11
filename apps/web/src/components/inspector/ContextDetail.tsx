import { useCallback, useEffect, useState } from "react";
import {
  fetchMemoryFile,
  fetchMemoryJournal,
  saveMemoryFile,
  undoMemoryWrite,
  type MemoryJournalView,
  type MemoryWriteSource
} from "../../api.ts";
import type { ContextSegment, LoadedMemoryFile } from "../../utils/contextBreakdown.ts";
import { formatRelativeTime } from "../../utils/format.ts";
import { formatTokenCount } from "../../utils/inspectorOverview.ts";

/**
 * Context drill-in (ADR 0048 D5): what fills the agent's window by category, the memory files the
 * hub loaded (editable, with Undo), and what the hub wrote to memory during this thread.
 */

const SEGMENT_COLOR: Record<ContextSegment["id"], string> = {
  instructions: "bg-project-iris",
  memory: "bg-project-teal",
  tools: "bg-project-blue",
  files: "bg-project-green",
  conversation: "bg-project-slate"
};

const SOURCE_VERB: Record<MemoryWriteSource, string> = {
  edit: "Edited",
  state: "Updated",
  idea: "Saved idea",
  adr: "Recorded ADR",
  lesson: "Learned",
  decision: "Decided",
  capture: "Captured",
  review: "Approved"
};

const UNDO_MS = 8000;

interface ContextDetailProps {
  workspaceId: string;
  threadId: string | null;
  /** "Learned this session" lists writes since this time (the thread's start). */
  since: string | null;
  percent: number | null;
  usedTokens: number | null;
  windowTokens: number | null;
  segments: ContextSegment[];
  loaded: LoadedMemoryFile[];
  injected: boolean;
  onChanged?: () => void;
}

function tokens(seg: Pick<ContextSegment, "tokens" | "estimated">): string {
  return `${seg.estimated ? "≈ " : ""}${formatTokenCount(seg.tokens)}`;
}

function fileName(p: string): string {
  return p.split("/").pop() || p;
}

export function ContextDetail({
  workspaceId,
  threadId,
  since,
  percent,
  usedTokens,
  windowTokens,
  segments,
  loaded,
  injected,
  onChanged
}: ContextDetailProps) {
  const [journal, setJournal] = useState<MemoryJournalView[]>([]);
  const [editing, setEditing] = useState<{ key: string; content: string; original: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ id: string; label: string } | null>(null);

  const loadJournal = useCallback(async () => {
    try {
      const res = await fetchMemoryJournal(workspaceId, since);
      setJournal(res.entries);
    } catch {
      setJournal([]);
    }
  }, [workspaceId, since]);

  useEffect(() => {
    void loadJournal();
  }, [loadJournal]);

  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), UNDO_MS);
    return () => window.clearTimeout(t);
  }, [undo]);

  const startEdit = async (file: LoadedMemoryFile) => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetchMemoryFile({ workspaceId, layer: file.layer, path: file.path });
      setEditing({ key: file.key, content: res.content, original: res.content });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open that file");
    } finally {
      setBusy(false);
    }
  };

  const save = async (file: LoadedMemoryFile) => {
    if (!editing) return;
    if (editing.content === editing.original) {
      setEditing(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await saveMemoryFile({ workspaceId, threadId, layer: file.layer, path: file.path, content: editing.content });
      setEditing(null);
      if (res.entry) setUndo({ id: res.entry.id, label: `Saved ${fileName(file.path)}` });
      await loadJournal();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that file");
    } finally {
      setBusy(false);
    }
  };

  const undoWrite = async (id: string) => {
    setUndo(null);
    setError(null);
    try {
      await undoMemoryWrite(id);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't undo that change");
    }
    await loadJournal();
  };

  const sum = segments.reduce((n, s) => n + s.percent, 0);

  return (
    <div className="space-y-5">
      <section data-craft="context-meter" data-percent={percent ?? ""}>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="text-meta font-semibold text-fg">Context window</h3>
          <span className="text-meta tabular-nums text-fg-3">
            {percent === null
              ? "Nothing loaded yet"
              : `${percent}% · ${formatTokenCount(usedTokens ?? 0)}${windowTokens ? ` of ${formatTokenCount(windowTokens)}` : ""}`}
          </span>
        </div>
        <div
          data-craft="context-bar"
          data-sum={sum}
          role="img"
          aria-label={
            percent === null
              ? "Context window is empty"
              : `${percent}% of the context window: ${segments.map((s) => `${s.label} ${s.percent}%`).join(", ")}`
          }
          className="flex h-2 w-full gap-px overflow-hidden rounded-full bg-surface-raised"
        >
          {segments.map((s) =>
            s.percent > 0 ? (
              <span
                key={s.id}
                data-craft="context-segment"
                data-percent={s.percent}
                title={`${s.label}: ${tokens(s)} tokens${s.estimated ? " (estimate)" : ""}`}
                className={`h-full ${SEGMENT_COLOR[s.id]}`}
                style={{ width: `${s.percent}%` }}
              />
            ) : null
          )}
        </div>
        {segments.length > 0 && (
          <ul className="mt-2.5 grid grid-cols-1 gap-x-4 gap-y-1">
            {segments.map((s) => (
              <li key={s.id} className="flex items-center gap-2 text-meta" title={s.estimated ? "Estimate: the agent doesn't report this part" : undefined}>
                <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${SEGMENT_COLOR[s.id]}`} />
                <span className="min-w-0 flex-1 truncate text-fg-2">{s.label}</span>
                <span className="shrink-0 tabular-nums text-fg-3">{tokens(s)}</span>
                <span className="w-9 shrink-0 text-right tabular-nums text-fg-3">{s.percent}%</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section data-craft="memory-loaded">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-meta font-semibold text-fg">Loaded now</h3>
          <span className="text-meta text-fg-3">{loaded.length}</span>
        </div>
        {!injected || loaded.length === 0 ? (
          <p className="text-ui leading-relaxed text-fg-3">
            {injected ? "No memory files are loaded for this project yet." : "The hub isn't adding memory to this agent's prompt."}
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg bg-surface-raised">
            {loaded.map((file) => {
              const open = editing?.key === file.key;
              return (
                <div key={file.key} data-craft="memory-file" data-layer={file.layer} data-path={file.path} className="border-b border-hairline last:border-b-0">
                  <div className="flex min-h-[40px] items-center gap-2 px-3 py-1.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-ui text-fg">{file.label}</span>
                      <span className="block truncate font-mono text-caption text-fg-3">{file.path}</span>
                    </span>
                    <span className="shrink-0 rounded-xs bg-surface-hover px-1.5 py-0.5 text-caption text-fg-2">{file.badge}</span>
                    <span className="w-12 shrink-0 text-right text-caption tabular-nums text-fg-3">{formatTokenCount(file.tokens)}</span>
                    {file.editable && !open && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void startEdit(file)}
                        className="btn btn-ghost btn-sm min-h-[44px] lg:min-h-0"
                      >
                        Edit
                      </button>
                    )}
                  </div>
                  {open && editing && (
                    <div className="space-y-2 px-3 pb-3">
                      <textarea
                        data-craft="memory-editor"
                        aria-label={`Edit ${file.path}`}
                        value={editing.content}
                        onChange={(e) => setEditing({ ...editing, content: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.stopPropagation();
                            setEditing(null);
                          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            void save(file);
                          }
                        }}
                        spellCheck={false}
                        className="thin-scroll h-56 w-full resize-y rounded-md bg-surface-canvas p-2.5 font-mono text-meta leading-relaxed text-fg hairline focus:outline-none"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button type="button" onClick={() => setEditing(null)} className="btn btn-ghost btn-sm">
                          Cancel
                        </button>
                        <button type="button" disabled={busy} onClick={() => void save(file)} className="btn btn-primary btn-sm">
                          Save <kbd className="font-sans opacity-70">⌘↩</kbd>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {undo && (
          <div role="status" data-craft="memory-undo" className="mt-2 flex items-center gap-2 rounded-lg bg-surface-raised py-1.5 pl-3 pr-1.5 text-meta text-fg-2">
            <span className="min-w-0 flex-1 truncate">{undo.label}</span>
            <button type="button" onClick={() => void undoWrite(undo.id)} className="btn btn-ghost btn-sm">
              Undo
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-2 text-meta text-danger-fg">
            {error}
          </p>
        )}
      </section>

      <section data-craft="memory-learned">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-meta font-semibold text-fg">Learned this session</h3>
          <span className="text-meta text-fg-3">{journal.length}</span>
        </div>
        {journal.length === 0 ? (
          <p className="text-ui leading-relaxed text-fg-3">
            Nothing yet. Lessons, decisions and memory edits the hub saves during this thread appear here, each with an Undo.
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg bg-surface-raised">
            {journal.slice(0, 20).map((entry) => (
              <div key={entry.id} data-craft="memory-write" className="flex min-h-[40px] items-center gap-2 border-b border-hairline px-3 py-1.5 last:border-b-0">
                <span className={`min-w-0 flex-1 ${entry.undone ? "text-fg-3 line-through" : ""}`}>
                  <span className="block truncate text-ui text-fg">
                    {SOURCE_VERB[entry.source]} {fileName(entry.relPath)}
                  </span>
                  <span className="block truncate text-caption text-fg-3">
                    {entry.layer === "global" ? "Global Brain" : "Project"} · {entry.created ? "new file" : `${entry.charsDelta >= 0 ? "+" : "−"}${Math.abs(entry.charsDelta)} chars`} · {formatRelativeTime(entry.at)}
                  </span>
                </span>
                {entry.undone ? (
                  <span className="shrink-0 text-caption text-fg-3">Undone</span>
                ) : (
                  <button type="button" onClick={() => void undoWrite(entry.id)} className="btn btn-ghost btn-sm min-h-[44px] lg:min-h-0">
                    Undo
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
