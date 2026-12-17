import { ChevronDown, ChevronRight, MoreHorizontal, Plus, Search } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HomeFactKind, HomeProjection } from "../utils/homeState.ts";
import { formatShortAge } from "../utils/sidebarGroups.ts";
import { getAgentVisual } from "../utils/format.ts";
import type { ThreadRecord } from "../types.ts";
import { Menu, MenuItem } from "./calm/Menu.tsx";
import { MiniSoot } from "./calm/MiniSoot.tsx";
import type { CompanyHubProps } from "./CompanyHub.tsx";
import { showNativeMenuFrom, type MenuEntry } from "../commands/nativeMenus.ts";

/** The iPhone's own pull-down menu when the app can draw it (ADR 0057); else the page's. */
const native = (entries: MenuEntry[]) => (e: React.MouseEvent<HTMLButtonElement>) => {
  if (showNativeMenuFrom(e.currentTarget, entries, { phone: true })) e.preventDefault();
};

/**
 * Where Projects was, kept across visits like any tab (ADR 0075 F26): the search, which projects
 * are open, and the list's scroll. Back from a thread finds it as it was left.
 */
const projectsMemory: { query: string; open: string[] | null } = { query: "", open: null };

type RowState = "working" | "needs-you" | "error" | "idle";
const STATE_WORDS: Record<RowState, string | null> = { working: "Running", "needs-you": "Needs you", error: "Failed", idle: null };

/** A thread's state from Home's one state, so Projects and Home never disagree. */
function stateOf(home: HomeProjection | null | undefined, threadId: string): RowState {
  const kinds = new Set<HomeFactKind>(home?.rows.find((r) => r.target?.threadId === threadId)?.facts.map((f) => f.kind) ?? []);
  if (kinds.has("wait") || kinds.has("needs-reply")) return "needs-you";
  if (kinds.has("failure")) return "error";
  if (kinds.has("working")) return "working";
  return "idle";
}

const RANK: Record<RowState, number> = { "needs-you": 0, error: 1, working: 2, idle: 3 };

/**
 * Projects on the phone (ADR 0073 NavA, ADR 0075 F26): one search over every project's threads,
 * the current project open and the rest folded, each thread with its state, engine and age, and
 * one creation entry. A project's own tools (New thread, File map, Proposals) sit in its menu.
 */
/** The pages Projects opens itself: a project's own tools and the two ways to add one. */
type ProjectsRoute = { view: "start" } | { view: "register" } | { view: "files"; id: string } | { view: "proposals"; id: string };
type PhoneProjectsProps = Pick<CompanyHubProps, "workspaces" | "threads" | "homeState" | "onOpenThread" | "onNewThread"> & {
  navigate: (route: ProjectsRoute) => void;
  current?: string | null;
};

export function PhoneProjects(p: PhoneProjectsProps) {
  const [query, setQuery] = useState(projectsMemory.query);
  const [open, setOpen] = useState<string[]>(() => projectsMemory.open ?? (p.current ? [p.current] : p.workspaces.slice(0, 1).map((w) => w.id)));
  const [menu, setMenu] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    projectsMemory.query = query;
    projectsMemory.open = open;
  }, [query, open]);
  const q = query.trim().toLowerCase();
  const groups = useMemo(
    () =>
      p.workspaces
        .map((w) => {
          const named = q && w.name.toLowerCase().includes(q);
          const threads = p.threads
            .filter((t) => t.workspaceId === w.id && !t.archivedAt && !t.autoRunId)
            .filter((t) => !q || named || t.title.toLowerCase().includes(q))
            .map((thread) => ({ thread, state: stateOf(p.homeState, thread.id) }))
            .sort((a, b) => RANK[a.state] - RANK[b.state] || Date.parse(b.thread.updatedAt) - Date.parse(a.thread.updatedAt));
          return { w, threads, shown: !q || named || threads.length > 0 };
        })
        .filter((g) => g.shown),
    [p.workspaces, p.threads, p.homeState, q]
  );
  const current = p.workspaces.find((w) => w.id === p.current) ?? p.workspaces[0];
  // A project's page returns focus to its menu's button, the way the menu was opened.
  const go = (trigger: string, route: ProjectsRoute) => {
    document.querySelector<HTMLElement>(`[aria-label="${CSS.escape(trigger)}"]`)?.focus({ preventScroll: true });
    p.navigate(route);
  };
  const toggle = (id: string) => setOpen((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  const creation = (
    <Menu
      open={menu === "new"}
      onOpenChange={(next) => setMenu(next ? "new" : null)}
      label="New"
      align="end"
      trigger={
        <button
          type="button"
          data-projects-new
          className="btn-icon"
          aria-label="New"
          onClick={native([
            current && { label: `New thread in ${current.name}`, run: () => p.onNewThread(current.id) },
            { label: "Start a project", run: () => p.navigate({ view: "start" }) },
            { label: "Register repository", run: () => p.navigate({ view: "register" }) }
          ])}
        >
          <Plus aria-hidden size={20} />
        </button>
      }
    >
      {current && (
        <MenuItem data-menu-item="new-thread" onSelect={() => p.onNewThread(current.id)}>
          New thread in {current.name}
        </MenuItem>
      )}
      <MenuItem data-menu-item="start" onSelect={() => p.navigate({ view: "start" })}>
        Start a project
      </MenuItem>
      <MenuItem data-menu-item="register" onSelect={() => p.navigate({ view: "register" })}>
        Register repository
      </MenuItem>
    </Menu>
  );
  return (
    <div data-phone-projects-list className="space-y-1">
      <div className="flex items-center gap-2 pb-2">
        <label className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-xl bg-surface-raised px-3 hairline">
          <Search aria-hidden size={16} className="shrink-0 text-fg-3" />
          <input
            ref={field}
            type="search"
            enterKeyHint="search"
            aria-label="Search projects and threads"
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-input outline-none placeholder:text-fg-3"
          />
        </label>
        {creation}
      </div>
      {!p.workspaces.length && <p className="px-1 py-6 text-fg-2">No projects yet. Use + to start one.</p>}
      {q && !groups.length && <p className="px-1 py-6 text-fg-2">Nothing matches “{query.trim()}”.</p>}
      {groups.map(({ w, threads }) => {
        const expanded = Boolean(q) || open.includes(w.id);
        const busy = threads.filter((t) => t.state !== "idle").length;
        return (
          <section key={w.id} aria-label={w.name} className="border-b border-hairline pb-1">
            <div className="flex items-center">
              <button
                type="button"
                data-project-heading={w.id}
                aria-expanded={expanded}
                className="flex min-h-[48px] min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left"
                onClick={() => toggle(w.id)}
                disabled={Boolean(q)}
              >
                {expanded ? <ChevronDown aria-hidden size={16} className="shrink-0 text-fg-3" /> : <ChevronRight aria-hidden size={16} className="shrink-0 text-fg-3" />}
                <span className="truncate text-[17px] font-semibold">{w.name}</span>
                {!expanded && busy > 0 && <span className="shrink-0 text-meta text-fg-2">{busy} active</span>}
              </button>
              <Menu
                open={menu === w.id}
                onOpenChange={(next) => setMenu(next ? w.id : null)}
                label={`${w.name} actions`}
                align="end"
                trigger={
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`${w.name} actions`}
                    onClick={native([
                      { label: w.name, disabled: true },
                      { label: "New thread", run: () => p.onNewThread(w.id) },
                      w.kind === "repo" && { label: "File map", run: () => go(`${w.name} actions`, { view: "files", id: w.id }) },
                      w.kind === "repo" && { label: "Proposals", run: () => go(`${w.name} actions`, { view: "proposals", id: w.id }) }
                    ])}
                  >
                    <MoreHorizontal aria-hidden size={18} />
                  </button>
                }
              >
                <MenuItem data-menu-item="new-thread" aria-label={`New thread in ${w.name}`} onSelect={() => p.onNewThread(w.id)}>
                  New thread
                </MenuItem>
                {w.kind === "repo" && (
                  <>
                    <MenuItem data-menu-item="file-map" aria-label={`File map for ${w.name}`} onSelect={() => go(`${w.name} actions`, { view: "files", id: w.id })}>
                      File map
                    </MenuItem>
                    <MenuItem data-menu-item="proposals" aria-label={`Proposals for ${w.name}`} onSelect={() => go(`${w.name} actions`, { view: "proposals", id: w.id })}>
                      Proposals
                    </MenuItem>
                  </>
                )}
              </Menu>
            </div>
            {expanded && (
              <div data-craft="sidebar-row" className="pb-1">
                {!threads.length && <p className="px-7 pb-2 text-fg-2">No threads yet.</p>}
                {threads.map(({ thread, state }) => (
                  <ThreadRow key={thread.id} thread={thread} state={state} onOpen={() => p.onOpenThread?.(thread)} />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function ThreadRow({ thread, state, onOpen }: { thread: ThreadRecord; state: RowState; onOpen: () => void }) {
  const words = STATE_WORDS[state];
  const line = [words, getAgentVisual(thread.activeAgent).shortName, formatShortAge(thread.updatedAt)].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      data-project-thread={thread.id}
      className="flex min-h-[52px] w-full items-center gap-2 rounded-lg py-1.5 pl-1 pr-2 text-left active:bg-surface-hover"
      onClick={onOpen}
    >
      <span aria-hidden className="grid w-5 shrink-0 place-items-center">
        {state !== "idle" && <MiniSoot state={state} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px]">{thread.title}</span>
        <span className={`block truncate text-meta ${state === "error" ? "text-danger-fg" : state === "needs-you" ? "text-attention" : "text-fg-2"}`}>{line}</span>
      </span>
    </button>
  );
}
