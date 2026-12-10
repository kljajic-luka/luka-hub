import { Check, ChevronDown, MoreHorizontal, Pencil, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ThreadRecord } from "../types.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";
import {
  agentShortName,
  formatElapsed,
  formatShortAge,
  holdSidebarPlacement,
  placementOf,
  type SidebarGroup,
  type SidebarGroupId,
  type SidebarPlacement,
  type SidebarRow
} from "../utils/sidebarGroups.ts";
import { readFoldedGroups, toggleFolded, writeFoldedGroups } from "../utils/sidebarFold.ts";

/** One clock for every row: a second while something is live, half a minute otherwise. */
function useNow(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), live ? 1000 : 30_000);
    return () => window.clearInterval(id);
  }, [live]);
  return now;
}

/** State marks differ in shape as well as colour, so they read without colour. */
export function StateGlyph({ row, size = 14 }: { row: Pick<SidebarRow, "state">; size?: number }) {
  const box = { width: size, height: size };
  switch (row.state) {
    case "asks":
      return (
        <span aria-hidden className="flex shrink-0 items-center justify-center" style={box}>
          <span className="h-[8px] w-[8px] rounded-full bg-[var(--status-warn)]" />
        </span>
      );
    case "stopped":
      return (
        <span
          aria-hidden
          className="flex shrink-0 items-center justify-center rounded-full border border-[var(--status-err)] text-[9px] font-bold leading-none text-[var(--status-err)]"
          style={box}
        >
          !
        </span>
      );
    case "review":
      return <Sparkles aria-hidden className="shrink-0 text-[var(--accent-fg)]" style={box} />;
    case "working":
      return (
        <svg aria-hidden viewBox="0 0 16 16" className="shrink-0 animate-spin text-[var(--accent-fg)] [animation-duration:2.4s]" style={box}>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" />
        </svg>
      );
    case "finished":
    case "changes":
    case "ready":
      return <Check aria-hidden className="shrink-0 text-[var(--status-ok)]" style={box} strokeWidth={2.4} />;
    default:
      return <span aria-hidden className="shrink-0" style={box} />;
  }
}

function PlanBar({ done, total }: { done: number; total: number }) {
  const segments = Math.min(total, 6);
  const filled = total <= 6 ? done : Math.round((done / total) * segments);
  return (
    <span className="flex shrink-0 items-center gap-1" title={`Plan: ${done} of ${total} steps done`}>
      <span aria-hidden className="flex items-center gap-[2px]">
        {Array.from({ length: segments }, (_, i) => (
          <span
            key={i}
            className={`h-[6px] w-[5px] rounded-[1.5px] ${
              i < filled ? "bg-[var(--accent-fg)]" : "border border-[var(--text-subtle)] opacity-60"
            }`}
          />
        ))}
      </span>
      <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
        <span className="sr-only">Plan </span>
        {done}/{total}
        <span className="sr-only"> steps done</span>
      </span>
    </span>
  );
}

interface RowProps {
  row: SidebarRow;
  now: number;
  active: boolean;
  renaming: boolean;
  confirmingDelete: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onSelect: () => void;
  onStartRename: () => void;
  onFinishRename: (title: string | null) => void;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}

function ThreadRow({
  row,
  now,
  active,
  renaming,
  confirmingDelete,
  menuOpen,
  onToggleMenu,
  onSelect,
  onStartRename,
  onFinishRename,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete
}: RowProps) {
  const t = row.thread;
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(t.title);
  const finished = useRef(false);
  useEffect(() => {
    if (!renaming) return;
    finished.current = false;
    setDraft(t.title);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    // Only when rename starts; a new model title must not reset what Luka is typing.
  }, [renaming]);

  const time = row.live ? formatElapsed(row.since, now) : formatShortAge(row.since, now);
  const agent = agentShortName(row.agent);

  const finish = (value: string | null) => {
    if (finished.current) return;
    finished.current = true;
    onFinishRename(value);
  };

  const onRowKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "F2") {
      e.preventDefault();
      onStartRename();
    }
  };

  return (
    <div
      className={`group relative flex items-start rounded-[10px] transition-colors ${
        active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]"
      }`}
    >
      {renaming ? (
        <div className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 py-1.5 pl-2.5 pr-1 lg:min-h-[36px]">
          <StateGlyph row={row} />
          <FieldWithCopy value={draft} label="thread name" className="min-w-0 flex-1">
            <input
              ref={inputRef}
              value={draft}
              maxLength={120}
              aria-label="Thread name"
              data-escape-local
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  finish(draft);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  finish(null);
                }
              }}
              onBlur={() => finish(draft)}
              className="field !h-8 !min-h-0 w-full min-w-0 !py-0 !pl-2 !pr-8 text-[13.5px]"
            />
          </FieldWithCopy>
        </div>
      ) : (
        <button
          type="button"
          onClick={onSelect}
          onKeyDown={onRowKey}
          aria-current={active ? "page" : undefined}
          aria-keyshortcuts="F2"
          className="min-h-[44px] min-w-0 flex-1 rounded-[10px] py-2 pl-2.5 pr-1 text-left lg:min-h-0 lg:py-[7px]"
        >
          <span className="flex items-center gap-2">
            <StateGlyph row={row} />
            <span className="sr-only">{row.stateLabel}: </span>
            <span
              key={t.title}
              className={`min-w-0 animate-[fade-in_240ms_ease-out] flex-1 truncate text-[13.5px] ${
                active ? "font-medium text-[var(--text-primary)]" : "text-[var(--text-secondary)]"
              }`}
            >
              {t.title}
            </span>
            {row.readOnly && (
              <span
                className="shrink-0 rounded-[5px] border border-[var(--border-hairline)] px-1 text-[10px] leading-[15px] text-[var(--text-muted)]"
                title="Read-only: the agent can read files but not change them"
              >
                Read-only
              </span>
            )}
            {time && (
              <span
                className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-subtle)] transition-opacity [@media(hover:hover)]:group-focus-within:opacity-0 [@media(hover:hover)]:group-hover:opacity-0"
                aria-hidden={row.live ? true : undefined}
              >
                {time}
              </span>
            )}
          </span>
          {row.line && (
            <span className="mt-0.5 flex items-center gap-2 pl-[22px] text-[11.5px]">
              <span
                className={`min-w-0 flex-1 truncate ${
                  row.group === "needs" ? "text-[var(--text-secondary)]" : "text-[var(--text-muted)]"
                }`}
                title={row.line}
              >
                {row.line}
              </span>
              {row.progress && <PlanBar done={row.progress.done} total={row.progress.total} />}
              {agent && (
                <span
                  className="shrink-0 rounded-[4px] bg-[var(--bg-card)] px-1 font-mono text-[10px] leading-[15px] text-[var(--text-muted)]"
                  title={agent.name}
                >
                  <span aria-hidden>{agent.short}</span>
                  <span className="sr-only">, {agent.name}</span>
                </span>
              )}
              {row.diff && (
                <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
                  <span className="text-[var(--status-ok)]">+{row.diff.additions}</span>{" "}
                  <span className="text-[var(--status-err)]">−{row.diff.deletions}</span>
                  <span className="sr-only">
                    {" "}
                    lines: {row.diff.additions} added, {row.diff.deletions} removed
                  </span>
                </span>
              )}
            </span>
          )}
        </button>
      )}

      {!renaming && confirmingDelete && (
        <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-[8px] bg-[var(--bg-sidebar)] pl-1">
          <button
            type="button"
            onClick={onConfirmDelete}
            aria-label={`Confirm delete thread ${t.title}`}
            className="min-h-[32px] rounded-md bg-[var(--diff-del-bg)] px-2 text-[11px] font-medium text-[var(--status-err)] hover:opacity-90 [@media(hover:none)]:min-h-[44px] [@media(hover:none)]:px-3"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={onCancelDelete}
            aria-label="Cancel delete"
            className="min-h-[32px] rounded-md px-1.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-active)] [@media(hover:none)]:min-h-[44px] [@media(hover:none)]:px-3"
          >
            No
          </button>
        </div>
      )}

      {!renaming && !confirmingDelete && menuOpen && (
        <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-[8px] bg-[var(--bg-sidebar)] pl-1 shadow-[var(--shadow-elevated)]">
          <button
            type="button"
            onClick={onStartRename}
            className="min-h-[44px] rounded-md px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
          >
            Rename
          </button>
          <button
            type="button"
            onClick={onAskDelete}
            className="min-h-[44px] rounded-md px-3 text-[12px] font-medium text-[var(--status-err)] hover:bg-[var(--bg-active)]"
          >
            Delete
          </button>
          <button type="button" onClick={onToggleMenu} aria-label="Close thread actions" className="btn-icon !h-11 !w-9">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {!renaming && !confirmingDelete && !menuOpen && (
        <>
          {/* Pointer: icons on hover or focus. */}
          <div className="pointer-events-none absolute right-1 top-[5px] flex items-center gap-0.5 opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 lg:top-[3px] [@media(hover:none)]:hidden">
            <button
              type="button"
              onClick={onStartRename}
              aria-label={`Rename thread ${t.title}`}
              title="Rename (F2)"
              className="btn-icon btn-icon-sm !h-7 !w-7 bg-[var(--bg-hover)]"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onAskDelete}
              aria-label={`Delete thread ${t.title}`}
              className="btn-icon btn-icon-sm !h-7 !w-7 bg-[var(--bg-hover)] hover:!text-[var(--status-err)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          {/* Touch: one quiet button that opens Rename and Delete. */}
          <button
            type="button"
            onClick={onToggleMenu}
            aria-label={`Actions for thread ${t.title}`}
            aria-expanded={false}
            className="btn-icon !hidden !h-11 !w-9 shrink-0 self-center opacity-70 [@media(hover:none)]:!inline-flex"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </>
      )}
    </div>
  );
}

interface SidebarThreadListProps {
  groups: SidebarGroup[];
  activeThreadId: string | null;
  isThreadView: boolean;
  onSelectThread: (thread: ThreadRecord) => void;
  onDeleteThread: (threadId: string) => void;
  onRenameThread?: (threadId: string, title: string) => void;
}

export function SidebarThreadList({
  groups,
  activeThreadId,
  isThreadView,
  onSelectThread,
  onDeleteThread,
  onRenameThread
}: SidebarThreadListProps) {
  const baseId = useId();
  const [held, setHeld] = useState<SidebarPlacement | null>(null);
  const hovering = useRef(false);
  const focused = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [folded, setFolded] = useState<Set<SidebarGroupId>>(() => readFoldedGroups());
  const toggleGroup = (id: SidebarGroupId) =>
    setFolded((prev) => {
      const next = toggleFolded(prev, id);
      writeFoldedGroups(next);
      return next;
    });
  useEffect(() => {
    if (!confirmDeleteId) return;
    const t = window.setTimeout(() => setConfirmDeleteId(null), 4000);
    return () => window.clearTimeout(t);
  }, [confirmDeleteId]);

  const shown = useMemo(() => (held ? holdSidebarPlacement(held, groups) : groups), [held, groups]);
  const anyLive = groups.some((g) => g.id === "working");
  const now = useNow(anyLive);

  // Renaming holds the layout too, so the field never jumps away under the cursor.
  const hold = () => setHeld((prev) => prev ?? placementOf(shown));
  const release = () => {
    if (!hovering.current && !focused.current && !renamingId) setHeld(null);
  };
  useEffect(() => {
    if (!renamingId) release();
  }, [renamingId]);

  return (
    <div
      ref={containerRef}
      className="space-y-3"
      onPointerEnter={(e) => {
        if (e.pointerType === "touch") return;
        hovering.current = true;
        hold();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "touch") return;
        hovering.current = false;
        release();
      }}
      onFocus={() => {
        focused.current = true;
        hold();
      }}
      onBlur={(e) => {
        if (containerRef.current?.contains(e.relatedTarget as Node | null)) return;
        focused.current = false;
        release();
      }}
    >
      {shown.map((group) => {
        const headingId = `${baseId}-${group.id}`;
        const listId = `${headingId}-rows`;
        const isFolded = folded.has(group.id);
        return (
          <div key={group.id} role="group" aria-labelledby={headingId}>
            <h3 className="px-1">
              <button
                type="button"
                id={headingId}
                aria-expanded={!isFolded}
                aria-controls={listId}
                title={isFolded ? `Show ${group.label}` : `Fold ${group.label}`}
                onClick={() => toggleGroup(group.id)}
                className="flex min-h-[44px] w-full items-center gap-1.5 rounded-md px-1.5 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] motion-reduce:transition-none sm:min-h-[24px]"
              >
                <ChevronDown
                  aria-hidden
                  className={`h-3 w-3 shrink-0 transition-transform duration-150 motion-reduce:transition-none ${isFolded ? "-rotate-90" : ""}`}
                />
                {group.label}
                {(group.id !== "earlier" || isFolded) && (
                  <span className="font-mono tabular-nums text-[var(--text-subtle)]">
                    <span className="sr-only">, </span>
                    {group.rows.length}
                  </span>
                )}
                {isFolded && <span className="sr-only">, folded</span>}
              </button>
            </h3>
            <div id={listId} hidden={isFolded} className="space-y-0.5">
              {group.rows.map((row) => (
                <ThreadRow
                  key={row.thread.id}
                  row={row}
                  now={now}
                  active={isThreadView && row.thread.id === activeThreadId}
                  renaming={renamingId === row.thread.id}
                  confirmingDelete={confirmDeleteId === row.thread.id}
                  menuOpen={menuId === row.thread.id}
                  onToggleMenu={() => setMenuId((id) => (id === row.thread.id ? null : row.thread.id))}
                  onSelect={() => onSelectThread(row.thread)}
                  onStartRename={() => {
                    if (!onRenameThread) return;
                    hold();
                    setConfirmDeleteId(null);
                    setMenuId(null);
                    setRenamingId(row.thread.id);
                  }}
                  onFinishRename={(title) => {
                    setRenamingId(null);
                    const next = title?.trim().replace(/\s+/g, " ");
                    if (next && next !== row.thread.title) onRenameThread?.(row.thread.id, next);
                  }}
                  onAskDelete={() => {
                    setMenuId(null);
                    setConfirmDeleteId(row.thread.id);
                  }}
                  onConfirmDelete={() => {
                    setConfirmDeleteId(null);
                    onDeleteThread(row.thread.id);
                  }}
                  onCancelDelete={() => setConfirmDeleteId(null)}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
