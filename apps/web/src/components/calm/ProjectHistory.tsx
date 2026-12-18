import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ThreadRecord } from "../../types.ts";
import { searchMessages, type MessageSearchHit } from "../../shared/api/search.ts";
import { formatShortAge } from "../../utils/sidebarGroups.ts";
import { filterThreads } from "../../utils/sidebarSections.ts";

/** Recency groups, as the dock reads them. */
export function recencyGroup(iso: string, now: number): string {
  const at = new Date(iso);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const t = at.getTime();
  if (t >= today.getTime()) return "Today";
  if (t >= today.getTime() - 6 * 86_400_000) return "This week";
  if (at.getFullYear() === today.getFullYear() && at.getMonth() === today.getMonth()) return "Earlier this month";
  return at.toLocaleDateString([], { month: "long", year: at.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

export interface HistoryResult {
  thread: ThreadRecord;
  /** The best passage of its messages, when the words were found there. */
  hit?: MessageSearchHit;
}

/** Title matches and message matches, one row per thread, newest first; archived threads after. */
export function mergeHistory(threads: readonly ThreadRecord[], query: string, hits: readonly MessageSearchHit[]): HistoryResult[] {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const out = new Map<string, HistoryResult>();
  for (const t of filterThreads(threads, query)) out.set(t.id, { thread: t });
  for (const hit of hits) {
    const thread = byId.get(hit.threadId);
    if (!thread || thread.autoRunId) continue;
    const cur = out.get(thread.id);
    if (!cur?.hit) out.set(thread.id, { thread, hit });
  }
  return [...out.values()].sort((a, b) =>
    Number(Boolean(a.thread.archivedAt)) - Number(Boolean(b.thread.archivedAt)) ||
    b.thread.updatedAt.localeCompare(a.thread.updatedAt) || a.thread.id.localeCompare(b.thread.id));
}

function Snippet({ hit }: { hit: MessageSearchHit }): ReactNode {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [s, e] of hit.ranges) {
    if (s > at) parts.push(hit.snippet.slice(at, s));
    parts.push(<mark key={s} className="rounded-xs bg-attention-tint px-px text-fg">{hit.snippet.slice(s, e)}</mark>);
    at = e;
  }
  parts.push(hit.snippet.slice(at));
  return <>{parts}</>;
}

interface Props {
  projectId: string;
  projectName: string;
  /** Every thread of the project, archived ones too. */
  threads: readonly ThreadRecord[];
  /** Shown before anything is typed: the threads the dock leaves out. */
  older: readonly ThreadRecord[];
  activeThreadId: string | null;
  onSelect: (thread: ThreadRecord) => void;
  onClose: () => void;
}

/**
 * Find older (ADR 0079 decision 7): one project's history in the dock. Titles match here, words in
 * the conversations match in the hub's own local index, never by downloading conversations.
 * ⌘K stays the search across projects.
 */
export function ProjectHistory({ projectId, projectName, threads, older, activeThreadId, onSelect, onClose }: Props) {
  const [query, setQuery] = useState("");
  // The hits keep the words they answer, so a slower answer never dresses newer words.
  const [found, setFound] = useState<{ q: string; hits: MessageSearchHit[] }>({ q: "", hits: [] });
  const [state, setState] = useState<"idle" | "searching" | "done" | "failed">("idle");
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => field.current?.focus({ preventScroll: true }), []);

  // Words in the messages: the hub's index, after a short pause; a newer search cancels the last.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setFound({ q: "", hits: [] });
      setState("idle");
      return;
    }
    const abort = new AbortController();
    setState("searching");
    const timer = window.setTimeout(() => {
      searchMessages(q, { workspaceId: projectId, signal: abort.signal })
        .then((r) => {
          if (abort.signal.aborted) return;
          setFound({ q, hits: r.hits });
          setState("done");
        })
        .catch(() => {
          if (!abort.signal.aborted) setState("failed");
        });
    }, 150);
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [query, projectId]);

  // Groups and ages as of opening: they do not shift under the pointer while it is open.
  const [now] = useState(() => Date.now());
  const results = useMemo<HistoryResult[]>(() => {
    const q = query.trim();
    return q ? mergeHistory(threads, query, found.q === q ? found.hits : []) : older.map((thread) => ({ thread }));
  }, [query, threads, found, older]);
  const groups = useMemo(() => {
    const out: Array<{ label: string; rows: HistoryResult[] }> = [];
    for (const r of results) {
      const label = r.thread.archivedAt ? "Archived" : recencyGroup(r.thread.updatedAt, now);
      const last = out.at(-1);
      if (last?.label === label) last.rows.push(r);
      else out.push({ label, rows: [r] });
    }
    return out;
  }, [results, now]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[data-history-result]") ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") items[Math.min(items.length - 1, at + 1)]!.focus();
    else if (at <= 0) field.current?.focus();
    else items[at - 1]!.focus();
  }

  const searching = Boolean(query.trim());
  return (
    <div data-project-history={projectId} onKeyDown={onKeyDown} className="dock-settle flex min-h-0 flex-1 flex-col">
      <div className="flex h-[var(--row-h)] shrink-0 items-center gap-[8px] pl-[9px] pr-[2px]">
        <h2 className="min-w-0 flex-1 truncate text-ui font-semibold text-fg">{projectName} · History</h2>
        <button type="button" onClick={onClose} aria-label="Close history" title="Close history (Esc)" aria-keyshortcuts="Escape"
          className="flex h-[26px] items-center gap-[4px] rounded-md px-[6px] text-meta text-fg-2 hover:bg-surface-hover hover:text-fg [@media(hover:none)]:h-11">
          Esc <X aria-hidden className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="shrink-0 px-[2px] pb-[8px] pt-[2px]">
        <input
          ref={field}
          type="search"
          data-escape-local
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={`Search ${projectName}: titles and messages, archived threads too`}
          aria-controls={`${projectId}-history`}
          placeholder="Search titles and messages"
          className="field !h-8 !min-h-0 w-full !py-0 !pl-[10px] text-ui"
        />
      </div>
      <div ref={list} id={`${projectId}-history`} aria-busy={state === "searching"} className="thin-scroll min-h-0 flex-1 overflow-y-auto pb-2">
        <span role="status" className="sr-only">
          {searching && state !== "searching" ? `${results.length} ${results.length === 1 ? "thread" : "threads"} found` : ""}
        </span>
        {groups.map((g, i) => (
          <div key={g.label} role="group" aria-labelledby={`${projectId}-history-${i}`}>
            <p id={`${projectId}-history-${i}`} className="px-[9px] pb-[4px] pt-[10px] text-caption font-semibold uppercase tracking-[0.06em] text-fg-3">{g.label}</p>
            {g.rows.map(({ thread, hit }) => (
              <button
                key={thread.id}
                type="button"
                data-history-result={thread.id}
                aria-current={thread.id === activeThreadId ? "page" : undefined}
                onClick={() => onSelect(thread)}
                className="flex w-full flex-col gap-[2px] rounded-md px-[9px] py-[6px] text-left hover:bg-surface-hover focus-visible:bg-surface-hover"
              >
                <span className="flex w-full items-baseline gap-[8px]">
                  <span className="min-w-0 flex-1 truncate text-ui dock-type text-fg">{thread.title}</span>
                  <span className="shrink-0 text-caption tabular-nums text-fg-3">{thread.archivedAt ? "Archived" : formatShortAge(thread.updatedAt, now)}</span>
                </span>
                {hit && (
                  <span data-history-snippet className="line-clamp-2 text-meta leading-snug text-fg-2 [overflow-wrap:anywhere]">
                    {hit.role === "user" ? "You: " : ""}<Snippet hit={hit} />
                  </span>
                )}
              </button>
            ))}
          </div>
        ))}
        {searching && state === "done" && results.length === 0 && (
          <p className="px-[9px] py-2 text-meta text-fg-2">No matches. Try a phrase from the conversation.</p>
        )}
        {searching && state === "failed" && results.length === 0 && (
          <p role="alert" className="px-[9px] py-2 text-meta text-danger-fg">The hub could not search the messages. Titles still match here.</p>
        )}
        {!searching && results.length === 0 && (
          <p className="px-[9px] py-2 text-meta text-fg-2">Every thread of {projectName} is already in the dock.</p>
        )}
      </div>
    </div>
  );
}
