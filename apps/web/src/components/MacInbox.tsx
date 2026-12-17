import { useNativeSheet } from "../hooks/useNativeSheet.ts";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fetchWatchReviews, type WatchReading } from "../utils/watchApi.ts";
import { reconcileSelection, type HomeFilter } from "../utils/homeState.ts";
import { attentionEntries, checkingLine, emptyLine, factTitle, inboxEntries, reviewLink, scopedThread, toolMatches, type Entry, type InboxNews } from "../utils/macInbox.ts";
import type { AttentionRoute } from "../utils/homeAttention.ts";
import { getAgentVisual } from "../utils/format.ts";
import { useCompanies, ProjectCard } from "./ProjectCards.tsx";
import { BrainDigestCard } from "./BrainDigestCard.tsx";
import { MorningBriefCard } from "./MorningBriefCard.tsx";
import { TidyWeekLine } from "./TidyWeekLine.tsx";
import { HubUpdateCard, useSharedHubUpdate } from "./HubUpdateCard.tsx";
import { Brain, MacProjects, titles, type MacProps, type Selection } from "./MacProjects.tsx";

/** Where the Projects screen was, so coming back from a thread finds the same row (ADR 0073 NavA). */
const projectsPlace: { current: { scroll: number; name: string | null } | null } = { current: null };

export function MacInbox(p: MacProps & { asPage?: boolean }) {
  const inbox = p.route.view === "inbox" || p.route.view === "tools";
  if (p.asPage && !inbox) return <ProjectsPage {...p} />;
  return <InboxSheet {...p} />;
}

/**
 * The Projects list under the app's glass bar (CU18). Rows fade out before they pass under the
 * bar, as iOS's own scroll edge does, so no text shows through the glass. The last row still
 * scrolls clear of the fade. Without the bar (`--native-nav-h` unset or 0) nothing fades.
 */
const navH = "var(--native-nav-h, 0px)";
const projectsEdge = `linear-gradient(to top, transparent calc(${navH} * 0.75), black calc(${navH} * 1.3))`;
const projectsListStyle = {
  paddingBottom: `calc(${navH} * 1.3 + 24px)`,
  WebkitMaskImage: projectsEdge,
  maskImage: projectsEdge
} as const;

/**
 * Projects as one of the iPhone app's three screens (ADR 0073 NavA): a page under the app's bar,
 * not a sheet. It covers the thread or Home it was opened from, which stay as they were. A
 * project's own page has Back; leaving for a thread keeps the scroll and the row for Back.
 */
function ProjectsPage(p: MacProps) {
  const list = useRef<HTMLDivElement>(null);
  const detail = p.route.view !== "projects";
  const remember = () => {
    const el = list.current;
    if (!el || detail) return;
    const button = el.ownerDocument.activeElement;
    projectsPlace.current = {
      scroll: el.scrollTop,
      name: button && el.contains(button) ? button.getAttribute("aria-label") || button.textContent || null : null
    };
  };
  const navigate: MacProps["navigate"] = (next) => {
    remember();
    p.navigate(next);
  };
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (detail) {
      el.scrollTop = 0;
      return;
    }
    const place = projectsPlace.current;
    if (!place) return;
    el.scrollTop = place.scroll;
    const target = [...el.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || b.textContent) === place.name);
    target?.focus({ preventScroll: true });
  }, [detail, p.route]);
  // Leaving for a thread unmounts the page: keep where it was.
  useLayoutEffect(() => remember);
  return (
    <section
      aria-label={titles[p.route.view]}
      data-phone-projects={p.route.view}
      style={p.route.view === "start" ? { height: "var(--app-vvh, 100dvh)", paddingBottom: navH } : undefined}
      className="safe-pt fixed inset-0 z-30 flex flex-col bg-surface-canvas text-ui text-fg [&_button]:min-h-[44px] [&_button]:min-w-[44px]"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !detail || e.nativeEvent.isComposing) return;
        if ((e.target as HTMLElement)?.closest?.("input,textarea,[contenteditable]")) return;
        e.preventDefault();
        navigate({ view: "projects" });
      }}
    >
      <div className="flex h-[var(--titlebar-h)] shrink-0 items-center gap-1 px-1.5">
        {detail && (
          <button type="button" className="btn-icon" aria-label="Back to Projects" onClick={() => navigate({ view: "projects" })}>
            <ChevronLeft aria-hidden size={20} />
          </button>
        )}
        <h1 className="truncate px-2.5 text-title font-semibold">{titles[p.route.view]}</h1>
      </div>
      {p.error && (
        <p role="alert" className="px-5 pb-3 text-danger-fg">
          {p.error}
        </p>
      )}
      <div
        ref={list}
        tabIndex={-1}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pt-1 outline-none"
        // The app's bar lies over the bottom of the page.
        style={p.route.view === "start" ? { scrollPaddingBottom: 76 } : projectsListStyle}
      >
        <MacProjects {...p} navigate={navigate} key={JSON.stringify(p.route)} />
      </div>
    </section>
  );
}

function InboxSheet(p: MacProps) {
  const inbox = p.route.view === "inbox" || p.route.view === "tools";
  const root = useNativeSheet(!!p.phone, () => p.navigate(null), {
    id: p.route.view === "tools" ? "tools" : inbox ? "inbox" : "projects",
    detent: "large"
  });
  const sheet = p.phone ? root : null;
  const projectDetail = p.phone && !inbox && p.route.view !== "projects";
  const projectList = useRef<HTMLDivElement>(null);
  const projectPosition = useRef<{ scroll: number; name: string | null } | null>(null);
  const navigate: MacProps["navigate"] = (next) => {
    const list = projectList.current;
    if (p.phone && list && p.route.view === "projects" && next) {
      const button = list.ownerDocument.activeElement;
      projectPosition.current = {
        scroll: list.scrollTop,
        name: button?.getAttribute("aria-label") || button?.textContent || null
      };
    }
    p.navigate(next);
  };
  useLayoutEffect(() => {
    const list = projectList.current;
    if (!list) return;
    if (projectDetail) {
      list.scrollTop = 0;
      list.focus({ preventScroll: true });
    } else if (projectPosition.current) {
      const { scroll, name } = projectPosition.current;
      list.scrollTop = scroll;
      const target = [...list.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || b.textContent) === name);
      (target ?? list).focus({ preventScroll: true });
      projectPosition.current = null;
    }
  }, [projectDetail, p.route]);
  const detailBack = useRef<(() => void) | null>(null);
  const invoker = useRef(
    document.activeElement?.closest("[data-attachment-plus-menu]") ? document.querySelector("[data-home-project]") : document.activeElement
  );
  return (
    <Dialog.Root
      open
      modal={!sheet}
      onOpenChange={(open) => {
        if (!open) p.navigate(null);
      }}
    >
      <Dialog.Portal container={sheet ?? undefined}>
        {!sheet && <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30" />}
        <Dialog.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            if (!detailBack.current && !projectDetail) return;
            e.preventDefault();
            if (e.isComposing || (e.target as HTMLElement)?.closest?.("input,textarea,[contenteditable]")) return;
            if (projectDetail) navigate({ view: "projects" });
            else detailBack.current?.();
          }}
          onInteractOutside={sheet ? (e) => e.preventDefault() : undefined}
          data-mac-inbox={inbox ? "queue" : "projects"}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const target = invoker.current;
            if (
              document.querySelector('[role="dialog"][data-state="open"]') ||
              (document.activeElement &&
                document.activeElement !== document.body &&
                document.activeElement !== target &&
                document.activeElement.matches("textarea,input"))
            )
              return;
            if (target instanceof HTMLElement && target.isConnected && target !== document.body) target.focus({ preventScroll: true });
            else if (p.phone && document.querySelector('[data-craft="title-menu"]'))
              document.querySelector<HTMLElement>('[data-craft="title-menu"]')?.focus({ preventScroll: true });
            else document.querySelector<HTMLElement>('textarea[aria-label="Message"]')?.focus({ preventScroll: true });
          }}
          onOpenAutoFocus={(e) => {
            const el = (sheet ?? document).querySelector<HTMLElement>('[data-inbox-entry][tabindex="0"]');
            if (el) {
              e.preventDefault();
              el.focus({ preventScroll: true });
            }
          }}
          className={
            p.phone
              ? "flex flex-col overflow-hidden bg-surface-sidebar text-ui text-fg [&_button]:min-h-[44px] [&_button]:min-w-[44px] " +
                (sheet ? "native-sheet-content" : "safe-pb fixed inset-x-0 bottom-0 z-50 h-[90dvh] rounded-t-2xl")
              : "fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] max-w-[94vw] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl bg-surface-raised text-ui text-fg shadow-xl hairline " +
                (inbox ? "h-[600px] w-[860px]" : "w-[540px]")
          }
        >
          <div className="flex items-center justify-between px-5 py-3">
            {projectDetail && (
              <button className="btn btn-ghost" onClick={() => p.navigate({ view: "projects" })}>
                Back
              </button>
            )}
            <Dialog.Title className="text-title font-semibold">{sheetTitle(p)}</Dialog.Title>
            <Dialog.Close className="btn-icon" aria-label={"Close " + sheetTitle(p)}>
              <X aria-hidden size={17} />
            </Dialog.Close>
          </div>
          {p.error && (
            <p role="alert" className="px-5 pb-3 text-danger-fg">
              {p.error}
            </p>
          )}
          {p.phone && p.route.view === "tools" ? (
            <PhoneTools {...p} detailBack={detailBack} key={p.route.key} />
          ) : inbox ? (
            <Queue {...p} detailBack={detailBack} key={"key" in p.route ? p.route.key : undefined} />
          ) : (
            <div
              ref={p.phone ? projectList : undefined}
              tabIndex={p.phone ? -1 : undefined}
              className="space-y-3 overflow-y-auto px-5 pb-5"
              style={p.route.view === "start" ? { scrollPaddingBottom: 76 } : undefined}
            >
              <MacProjects {...p} navigate={navigate} key={JSON.stringify(p.route)} />
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The phone has no Inbox label (ADR 0073 NavA): its list is View all's "All work". */
const sheetTitle = (p: MacProps) => (p.phone && p.route.view === "inbox" ? "All work" : titles[p.route.view]);

/**
 * What makes a report fresh, from the sources the Inbox already reads: failed checks in the last
 * watch reading and an update ready to apply. Home counts View all with the same list.
 */
export function useInboxNews() {
  const companies = useCompanies();
  const watch = useWatchHistory();
  const update = useSharedHubUpdate();
  const news: InboxNews = { ciFailures: watch.failures, updateReady: (update?.state?.behind ?? 0) > 0 };
  return { companies, watch, news };
}

/**
 * Opens the object a row is about (ADR 0075 F23): the question, the failure, the draft, the
 * changes or the proposals, never a page that leads to it. False when the target is gone: the
 * caller then shows the row's own page, which says so.
 */
export type RouteOwners = Pick<MacProps, "threads" | "navigate" | "onResumeThread" | "onOpenThread" | "onReviewWorktree" | "onReviewProposals" | "onOpenAutoRuns" | "onHealth" | "onUsage">;
export function openRoute(p: RouteOwners, route: AttentionRoute): boolean {
  const thread = "threadId" in route && route.threadId ? p.threads.find((t) => t.id === route.threadId && !t.archivedAt && (!route.workspaceId || t.workspaceId === route.workspaceId)) : undefined;
  const leave = (action: () => void) => {
    p.navigate(null);
    action();
    return true;
  };
  switch (route.to) {
    case "thread":
      if (!thread) return false;
      if (route.focus === "draft") return leave(() => p.onResumeThread(thread, "Unsent draft", true));
      if (route.focus === "answer") return leave(() => p.onResumeThread(thread, "Needs reply", true));
      return leave(() => (p.onOpenThread ? p.onOpenThread(thread) : p.onResumeThread(thread, "Needs reply", true)));
    case "changes":
      return thread && p.onReviewWorktree ? leave(() => p.onReviewWorktree!(thread)) : false;
    case "proposals":
      return p.onReviewProposals ? leave(() => p.onReviewProposals!({ workspaceId: route.workspaceId, threadId: route.threadId ?? null })) : false;
    case "auto-runs":
      return p.onOpenAutoRuns ? leave(() => p.onOpenAutoRuns!()) : false;
    case "health":
      return leave(p.onHealth);
    case "usage":
      return p.onUsage ? leave(p.onUsage) : false;
    case "brief":
      return false;
  }
}

const filters: Record<HomeFilter, string> = { all: "All", followUp: "Follow up", reviews: "Reviews", autoRuns: "Auto-runs" };
/** The Mac Inbox's last row: the tools, apart from attention (F24). */
const TOOLS_ROW: Entry = { key: "tools", title: "More tools", note: "Health, usage, briefs, digests and more", group: "tool", filters: [] };

function Queue(p: MacProps & { detailBack: { current: (() => void) | null } }) {
  const { companies, watch, news } = useInboxNews();
  const glance = p.autoRunState?.glance;
  const jobs = [...(glance?.needsYou ?? []), ...(glance?.otherNeeds ?? []), ...(glance?.running ?? [])];
  const memory = p.position.current;
  const request = p.route.view === "inbox" ? p.route.key : undefined;
  const [filter, setFilter] = useState<HomeFilter>(request ? "all" : (memory.filter ?? "all"));
  const state = p.homeState;
  const entries = state ? inboxEntries(state, p.workspaces, p.threads, companies.projects, p.openedBriefDate, p.recent, news) : [];
  const checking = state && checkingLine(state);
  for (const entry of entries) {
    if (entry.key === "ci" && entry.group === "tool") entry.note = watch.summary;
    if (entry.key === "health" && checking) entry.note = checking;
    const job = jobs.find((j) => entry.key === "auto:" + j.key || ("runId" in j && entry.key === "auto-run:" + j.runId));
    if (job) entry.title = job.title;
  }
  // Work and fresh reports; on the Mac the tools follow as one row of their own.
  const listed = attentionEntries(entries).filter((r) => filter === "all" || r.filters.includes(filter));
  const rows = !p.phone && filter === "all" && state ? [...listed, TOOLS_ROW] : listed;
  const keys = rows.map((r) => r.key);
  const list = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  // Reconcile against the previous committed order. Inserting something above the
  // selection cannot redirect Enter. Remember position separately in each filter.
  const last = useRef<Selection | undefined>(request ? undefined : memory.byFilter?.[filter]);
  const [choice, choose] = useState<string | null>(() =>
    request === "brief"
      ? p.openedBriefDate
        ? "brief:" + p.openedBriefDate
        : (keys.find((k) => k.startsWith("brief")) ?? "brief")
      : (request ?? last.current?.selected ?? null)
  );
  // A page asked for by name (from Home, a menu or a link) opens alone: its Close goes back.
  const [detail, setDetail] = useState(Boolean(p.phone && request));
  const direct = useRef(Boolean(p.phone && request));
  const selected =
    detail && choice ? choice : last.current ? reconcileSelection(last.current.keys, keys, choice) : (choice ?? keys[0] ?? null);
  const item = selected === "tools" ? TOOLS_ROW : entries.find((r) => r.key === selected);
  const focused = useRef(false);
  const restore = useRef(true);
  const focusRow = (key: string | null) => {
    const el = list.current?.querySelector<HTMLElement>(key ? '[data-inbox-entry="' + CSS.escape(key) + '"]' : "[data-inbox-entry]");
    if (el) el.focus();
    else list.current?.ownerDocument.querySelector<HTMLElement>("[data-inbox-filter][aria-pressed=true]")?.focus();
  };
  useLayoutEffect(() => {
    if (!state || !list.current) return;
    if (detail && last.current) {
      last.current.selected = selected;
      return;
    }
    const el = list.current;
    if (restore.current) {
      el.scrollTop = last.current?.scroll ?? 0;
      restore.current = false;
    }
    if (choice !== selected) {
      choose(selected);
      if (focused.current) focusRow(selected);
    }
    memory.filter = filter;
    memory.byFilter ??= {};
    last.current = memory.byFilter[filter] = { keys, selected, scroll: el.scrollTop };
  });
  useLayoutEffect(() => {
    if (detail) preview.current?.focus();
  }, [detail]);
  function back() {
    setDetail(false);
    direct.current = false;
    requestAnimationFrame(() => focusRow(selected));
  }
  useLayoutEffect(() => {
    p.detailBack.current = detail && !direct.current ? back : null;
    return () => {
      p.detailBack.current = null;
    };
  });
  function change(next: HomeFilter) {
    if (next === filter) return;
    last.current = memory.byFilter?.[next];
    restore.current = true;
    setFilter(next);
    choose(last.current?.selected ?? null);
  }
  function open(which = "primary") {
    const button = preview.current?.querySelector<HTMLButtonElement>("[data-inbox-" + which + "]");
    if (button) button.click();
    else if (which === "primary") preview.current?.focus();
  }
  return (
    <>
      {state?.pending.map((c) => (
        <p key={c.key} className="px-5 pb-2">
          {c.notice}
        </p>
      ))}
      <div hidden={detail} className="mx-5 mb-3 flex rounded-lg bg-surface-canvas p-1 hairline" role="group" aria-label={p.phone ? "Filters" : "Inbox filters"}>
        {(Object.keys(filters) as HomeFilter[]).map((f) => (
          <button
            key={f}
            data-inbox-filter={f}
            aria-pressed={filter === f}
            className={
              "flex-1 rounded-md py-1.5 font-medium " +
              (filter === f ? "bg-surface-selected shadow-sm hairline" : "text-fg-2 hover:bg-surface-hover")
            }
            onClick={() => change(f)}
          >
            {filters[f]}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 border-t border-hairline">
        <div
          hidden={detail}
          className={p.phone ? "w-full overflow-y-auto p-2" : "w-[315px] shrink-0 overflow-y-auto border-r border-hairline p-2 thin-scroll"}
          aria-label={p.phone ? "All work" : "Inbox items"}
          role="group"
          ref={list}
          onScroll={(e) => {
            if (last.current) last.current.scroll = e.currentTarget.scrollTop;
          }}
          onFocus={() => {
            focused.current = true;
          }}
          onBlur={(e) => {
            if (e.relatedTarget) focused.current = false;
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.metaKey || e.altKey || e.ctrlKey || e.target !== e.currentTarget.ownerDocument.activeElement)
              return;
            const i = keys.indexOf(selected ?? "");
            const key = e.key.toLowerCase();
            if (["arrowup", "arrowdown", "j", "k", "home", "end"].includes(key)) {
              e.preventDefault();
              const index = key === "home" ? 0 : key === "end" ? keys.length - 1 : i + (key === "j" || key === "arrowdown" ? 1 : -1);
              focusRow(keys[Math.max(0, Math.min(keys.length - 1, index))] ?? null);
            } else if (key === "enter" || key === "1" || key === "2") {
              e.preventDefault();
              if (p.phone) {
                if (!e.repeat && key === "enter") (e.target as HTMLElement).click();
                return;
              }
              if (!e.repeat) open(key === "2" ? "review" : key === "1" ? "resume" : "primary");
            }
          }}
        >
          {!listed.length && (
            <div className="space-y-3 p-3">
              {/* Never a false all clear while a source is still loading or offline (CU16). */}
              <p role="status">{emptyLine(state, filter === "all" ? null : filters[filter])}</p>
              {filter === "autoRuns" && !p.autoRunState?.glance && <p>Supervisor unavailable.</p>}
              {/* Two separate targets with room between them (S03). */}
              <div className="flex flex-wrap gap-3">
                {filter !== "all" && (
                  <button className="btn btn-sm" onClick={() => change("all")}>
                    Show All
                  </button>
                )}
                {filter === "autoRuns" && p.autoRunState?.glance && (
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      p.navigate(null);
                      p.onOpenAutoRuns?.();
                    }}
                  >
                    Open supervisor
                  </button>
                )}
              </div>
            </div>
          )}
          {rows.map((r) => {
            // A failure can be settled from its row, also behind a waiting plan (F14).
            const failure = p.phone && r.failure && p.onDismissFailure ? r.failure : null;
            const row = (
              <button
                key={r.key}
                data-inbox-entry={r.key}
                data-inbox-group={r.group}
                aria-current={p.phone ? undefined : r.key === selected}
                tabIndex={r.key === (selected ?? keys[0]) ? 0 : -1}
                onFocus={() => choose(r.key)}
                onClick={() => {
                  choose(r.key);
                  if (r.date) p.onReadBrief(r.date);
                  // The phone opens the object itself; only a report has a page to read (F23).
                  if (p.phone && !(r.route && openRoute(p, r.route))) setDetail(true);
                }}
                className={
                  (failure ? "flex min-w-0 flex-1 " : "flex w-full ") +
                  "items-center gap-2 rounded-lg px-3 py-2.5 text-left " +
                  (r.key === "tools" ? "mt-2 border-t border-hairline pt-3 text-fg-2 " : "") +
                  // A touch screen keeps no selected look between taps (F25).
                  (p.phone ? "active:bg-surface-hover" : r.key === selected ? "bg-surface-selected" : "hover:bg-surface-hover")
                }
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{r.title}</span>
                  <span className="block truncate text-meta text-fg-2">{r.note}</span>
                </span>
                {!failure && <ChevronRight size={15} className="text-fg-3" aria-hidden />}
              </button>
            );
            if (!failure) return row;
            // Dismiss sits before the chevron, which stays at the edge like every other row's; a
            // touch on the chevron still opens the row.
            return (
              <div
                key={r.key}
                className="flex items-center rounded-lg active:bg-surface-hover"
                onClick={(e) => {
                  if (!(e.target as HTMLElement).closest("button")) e.currentTarget.querySelector<HTMLElement>("[data-inbox-entry]")?.click();
                }}
              >
                {row}
                <button
                  type="button"
                  data-inbox-dismiss={failure.threadId}
                  aria-label={"Dismiss failure: " + r.title}
                  className="btn btn-ghost btn-sm shrink-0 text-fg-2"
                  onClick={() => {
                    const next = keys[keys.indexOf(r.key) + 1] ?? keys[keys.indexOf(r.key) - 1] ?? null;
                    p.onDismissFailure?.(failure.threadId);
                    // The row may leave: the next one keeps the focus, never the page.
                    requestAnimationFrame(() => focusRow(list.current?.querySelector(`[data-inbox-entry="${CSS.escape(r.key)}"]`) ? r.key : next));
                  }}
                >
                  Dismiss
                </button>
                <ChevronRight size={15} className="mr-3 shrink-0 text-fg-3" aria-hidden />
              </div>
            );
          })}
        </div>
        {(!p.phone || detail) && (
          <div
            key={selected}
            tabIndex={-1}
            ref={preview}
            role="region"
            aria-label="Preview"
            className="min-w-0 flex-1 space-y-4 overflow-y-auto p-6 thin-scroll [overflow-wrap:anywhere]"
          >
            {detail && !direct.current && (
              <button className="btn" onClick={back}>
                Back
              </button>
            )}
            {detail && !item && <p role="status">Item unavailable.</p>}
            {item?.key === "tools" ? (
              <ToolList {...p} detailBack={undefined} entries={entries} watch={watch} companies={companies} />
            ) : (
              item && <Preview {...p} entry={item} companies={companies} watch={watch} />
            )}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * The tools with no news (ADR 0075 F24): Health, usage, the latest plan, checks, digests, tidy up
 * and the hub update, findable by name or a familiar word. Picking one shows its page in place,
 * with Back to the list. Session 10 adds them to the shared palette.
 */
function ToolList(
  p: MacProps & {
    entries: Entry[];
    watch: ReturnType<typeof useWatchHistory>;
    companies: ReturnType<typeof useCompanies>;
    initial?: string;
    /** Tools that leave the list for their own place (the palette, the drawer). */
    run?: Partial<Record<string, () => void>>;
    /** Escape on a tool's page goes back to the list, as Back does. */
    detailBack?: { current: (() => void) | null };
  }
) {
  // Most used first, in a stable order that never moves under a finger (ADR 0075).
  const tools = p.entries.filter((e) => e.group === "tool").sort((a, b) => toolRank(a.key) - toolRank(b.key));
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(p.initial ?? null);
  const listRef = useRef<HTMLDivElement>(null);
  const back = () => {
    const was = open;
    setOpen(null);
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-tool="${CSS.escape(was ?? "")}"]`)?.focus());
  };
  useLayoutEffect(() => {
    if (!p.detailBack) return;
    p.detailBack.current = open && !p.initial ? back : null;
    return () => {
      if (p.detailBack) p.detailBack.current = null;
    };
  });
  const tool = p.entries.find((e) => e.key === open);
  const found = tools.filter((t) => toolMatches(t, query));
  if (open)
    return (
      <>
        {!p.initial && (
          <button className="btn" data-tools-back onClick={back}>
            Back to tools
          </button>
        )}
        {tool?.key === "brain" ? (
          <Brain {...p} />
        ) : tool ? (
          <Preview {...p} entry={tool} companies={p.companies} watch={p.watch} />
        ) : (
          <p role="status">Tool unavailable.</p>
        )}
      </>
    );
  return (
    <div className="space-y-2" data-tool-list ref={listRef}>
      <input
        type="search"
        aria-label="Find a tool"
        placeholder="Find a tool…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full rounded-lg bg-surface-canvas px-3 py-2.5 text-input hairline sm:text-ui"
      />
      {!found.length && <p role="status">No tool matches.</p>}
      {found.map((t) => (
        <button
          key={t.key}
          data-tool={t.key}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left hover:bg-surface-hover active:bg-surface-hover"
          onClick={() => {
            if (t.date) p.onReadBrief(t.date);
            const run = p.run?.[t.key];
            if (run) run();
            else setOpen(t.key);
          }}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{t.title}</span>
            <span className="block truncate text-meta text-fg-2">{t.note}</span>
          </span>
          <ChevronRight size={15} className="text-fg-3" aria-hidden />
        </button>
      ))}
    </div>
  );
}

const TOOL_ORDER = ["search", "usage", "health", "brief", "jobs", "ci", "digest", "tidy", "update", "brain", "drawer", "inspector"];
const toolRank = (key: string) => {
  const at = TOOL_ORDER.indexOf(key);
  return at < 0 ? TOOL_ORDER.length : at;
};

/** More tools on the phone: its own sheet from Home, a tool's page opens inside it. */
function PhoneTools(p: MacProps & { detailBack: { current: (() => void) | null } }) {
  const { companies, watch, news } = useInboxNews();
  const state = p.homeState;
  const entries = state ? inboxEntries(state, p.workspaces, p.threads, companies.projects, p.openedBriefDate, p.recent, news) : [];
  for (const entry of entries) if (entry.key === "ci" && entry.group === "tool") entry.note = watch.summary;
  const initial = p.route.view === "tools" ? p.route.key : undefined;
  if (!state) return <p className="px-5">Loading…</p>;
  // The phone's other tools, moved here from the bottom of Projects (ADR 0075 F26).
  const app: Entry[] = [
    { key: "brain", title: "Global Brain", note: "Pull, sync and push the shared notes", group: "tool", filters: [] },
    { key: "search", title: "Search or jump to…", note: "Threads, messages and actions", group: "tool", filters: [] },
    { key: "drawer", title: "Projects and threads", note: "The full list, archived included", group: "tool", filters: [] },
    { key: "inspector", title: "Inspector", note: "Context, files and health", group: "tool", filters: [] }
  ];
  const discovery = p.phone?.discovery ?? [];
  const actions: Entry[] = discovery.map(c => ({ key: c.id, title: c.label, note: c.hint ?? "", group: "tool", filters: [] }));
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-5 [overflow-wrap:anywhere]">
      <ToolList
        {...p}
        entries={[...entries, ...app, ...actions]}
        watch={watch}
        companies={companies}
        initial={initial}
        run={p.phone ? { ...Object.fromEntries(discovery.map(c => [c.id, c.run])), search: p.phone.search, drawer: p.phone.drawer, inspector: p.phone.inspector } : undefined}
      />
    </div>
  );
}

function Preview(p: MacProps & { entry: Entry; companies: ReturnType<typeof useCompanies>; watch: ReturnType<typeof useWatchHistory> }) {
  const { entry: e, companies, homeState: state } = p;
  const row = e.row;
  const thread = row && scopedThread(row, p.threads);
  const changes = thread && p.workspaces.find((w) => w.id === thread.workspaceId)?.worktrees?.find((w) => w.threadId === thread.id);
  const has = (action: string) => row?.facts.some((f) => f.actions.some((a) => a === action));
  const leave = (action: () => void) => () => {
    p.navigate(null);
    action();
  };
  const date = e.date;
  const brief = e.key === "brief" || !!date;
  const [digest, setDigest] = useState(false);
  const health = e.key === "health" || has("open-health");
  const usage = e.key === "usage" || has("open-usage");
  const alerts = p.agents?.flatMap((a) => a.alerts ?? []) ?? [];
  return (
    <>
      <div>
        <h2 className="text-title font-semibold">{e.title}</h2>
        {/* A tool's page says its own state below; its row note would say it twice (S04). */}
        {(row || e.date || e.company) && <p className="mt-1 text-fg-2">{e.note}</p>}
      </div>
      {row?.facts.map((f) => (
        <div key={f.key}>
          <p className="font-medium">
            {factTitle[f.kind]}
            {f.freshness !== "current" && " · " + f.freshness}
          </p>
          {f.detail && <p className="mt-1 whitespace-pre-wrap text-fg-2">{f.detail}</p>}
        </div>
      ))}
      {row?.target?.threadId && !thread && <p role="status">Thread unavailable. Check the project before continuing.</p>}
      {changes && (
        <p>
          {changes.branch} · {changes.changedCount} changed · {changes.aheadCommits} ahead of {changes.targetBranch}
        </p>
      )}
      {thread && (
        <button
          className="btn btn-primary"
          data-inbox-primary
          data-inbox-resume
          onClick={leave(() => {
            if (has("resume-draft")) p.onResumeThread(thread, "Unsent draft", true);
            else if (has("answer-in-thread")) p.onResumeThread(thread, "Needs reply", true);
            else p.onOpenThread?.(thread);
          })}
        >
          {has("resume-draft") ? "Resume draft" : "Open thread"}
        </button>
      )}
      {e.failure && p.onDismissFailure && (
        <button className="btn ml-2" data-inbox-dismiss={e.failure.threadId} onClick={() => p.onDismissFailure?.(e.failure!.threadId)}>
          Dismiss failure
        </button>
      )}
      {thread && has("review-diff") && (
        <button className="btn ml-2" data-inbox-review onClick={leave(() => p.onReviewWorktree?.(thread))}>
          Review changes
        </button>
      )}
      {has("review-proposals") && row?.target?.workspaceId && (!row.target.threadId || thread) && (
        <button
          className="btn ml-2"
          data-inbox-primary={!thread || undefined}
          data-inbox-review
          onClick={leave(() => p.onReviewProposals?.({ workspaceId: row.target!.workspaceId!, threadId: thread?.id }))}
        >
          Review proposals ({row.facts.filter((f) => f.kind === "proposal").length})
        </button>
      )}
      {(has("inspect-auto-run") || e.key === "jobs") && (
        <>
          {!p.autoRunState?.glance ? (
            <p>Supervisor status unavailable.</p>
          ) : (
            <button className="btn" data-inbox-primary onClick={leave(() => p.onOpenAutoRuns?.())}>
              Open auto-runs
            </button>
          )}
        </>
      )}
      {health && (
        <>
          <p>{(state && checkingLine(state)) ?? "Home sources current"}</p>
          {alerts.map((a) => (
            <div key={a.id}>
              <strong>{a.title}</strong>
              <p>{a.line}</p>
            </div>
          ))}
          {!alerts.length && <p>{p.agents?.length ? "No agent alerts." : "Agent telemetry unavailable."}</p>}
          <button className="btn" data-inbox-primary onClick={leave(p.onHealth)}>
            Open Health inspector
          </button>
        </>
      )}
      {usage && (
        <>
          {state?.providers.map((a) => (
            <p key={a.agent}>
              {getAgentVisual(a.agent).shortName} · {FRESHNESS[a.freshness]}
            </p>
          ))}
          {p.onUsage ? (
            <button data-inbox-primary className="btn" onClick={leave(p.onUsage)}>
              Open usage and limits
            </button>
          ) : (
            <p>Usage unavailable for this engine.</p>
          )}
        </>
      )}
      {brief && (
        <div onFocus={() => p.onReadBrief(date)} onPointerDown={() => p.onReadBrief(date)}>
          <MorningBriefCard className="" openedDate={date ?? null} homeVerdict={p.verdict} onVerdictSaved={p.onBriefVerdictSaved} />
          <p className="hidden only:block">No morning brief available.</p>
        </div>
      )}
      {e.company && companies.status.startsWith("Could") && <p role="alert">{companies.status}</p>}
      {e.company && <ProjectCard project={e.company} onChanged={companies.replace} onStale={companies.load} />}
      {e.key === "ci" && <Reviews {...p.watch} />}
      {e.key === "update" && <HubUpdateCard explicit />}
      {e.key === "digest" &&
        (digest ? (
          <div>
            <BrainDigestCard request={1} />
            <p className="hidden only:block">Digest unavailable.</p>
          </div>
        ) : (
          <button className="btn" data-inbox-primary onClick={() => setDigest(true)}>
            Open weekly digest
          </button>
        ))}
      {e.key === "tidy" && (
        <>
          <TidyWeekLine />
          {!p.threads.length && <p>No threads yet.</p>}
          {p.threads.map((t) => (
            <div className="flex items-center gap-3" key={t.id}>
              <span className="min-w-0 flex-1">
                {t.title} · {p.workspaces.find((w) => w.id === t.workspaceId)?.name}
              </span>
              <button className="btn btn-sm" onClick={() => p.onArchive(t.id, !t.archivedAt)}>
                {t.archivedAt ? "Restore" : "Archive"}
              </button>
            </div>
          ))}
        </>
      )}
    </>
  );
}

/** A usage reading's freshness in words (S04): never a raw id in lower case. */
const FRESHNESS: Record<string, string> = { current: "Current", stale: "Last checked a while ago", offline: "Offline", loading: "Checking", unavailable: "Unavailable" };

function useWatchHistory() {
  const [readings, setReadings] = useState<WatchReading[]>([]);
  const [message, setMessage] = useState("Loading watch history…");
  const [revision, reload] = useState(0);
  useEffect(() => {
    let live = true;
    void fetchWatchReviews()
      .then(({ enabled, latest }) => {
        if (!live) return;
        setReadings(latest ? [...latest.prs, ...latest.ci] : []);
        setMessage(
          enabled && latest && !latest.ci.length && !latest.prs.length
            ? "No observations yet."
            : enabled
              ? "Last observations. Check the current head and checks on GitHub before merging."
              : "Watch service unavailable."
        );
      })
      .catch(() => {
        if (live) setMessage("Could not refresh watch history.");
      });
    return () => {
      live = false;
    };
  }, [revision]);
  const failures = readings.filter(
    (r) => r.data?.checks === "failing" || ["failure", "timed_out", "action_required"].includes(r.data?.conclusion ?? "")
  ).length;
  return {
    readings,
    message,
    failures,
    refresh: () => reload((n) => n + 1),
    summary: readings.length ? readings.length + " observed · " + failures + " failed" : message
  };
}

function Reviews({ readings, message, refresh }: ReturnType<typeof useWatchHistory>) {
  return (
    <>
      <p>{message}</p>
      <button className="btn btn-sm" onClick={refresh}>
        Refresh history
      </button>
      {readings.map((r) => {
        const link = reviewLink(r);
        const d = r.data;
        return (
          <div key={r.subject}>
            {link ? (
              <a className="underline" target="_blank" rel="noopener noreferrer" href={link}>
                {d.repo} · {d.title ?? d.workflow ?? r.subject}
              </a>
            ) : (
              r.subject
            )}
            <p>
              {d?.headSha ?? "Unknown head"} · {d?.checks ?? d?.conclusion ?? d?.status ?? "Unknown checks"}
            </p>
            <p className="text-meta text-fg-2">{r.lastSeenAt}</p>
          </div>
        );
      })}
    </>
  );
}
