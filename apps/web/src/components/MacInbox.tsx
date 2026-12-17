import { useNativeSheet } from "../hooks/useNativeSheet.ts";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fetchWatchReviews, type WatchReading } from "../utils/watchApi.ts";
import { reconcileSelection, type HomeFilter } from "../utils/homeState.ts";
import { factTitle, inboxEntries, reviewLink, scopedThread, type Entry } from "../utils/macInbox.ts";
import { useCompanies, ProjectCard } from "./ProjectCards.tsx";
import { BrainDigestCard } from "./BrainDigestCard.tsx";
import { MorningBriefCard } from "./MorningBriefCard.tsx";
import { TidyWeekLine } from "./TidyWeekLine.tsx";
import { HubUpdateCard } from "./HubUpdateCard.tsx";
import { MacProjects, titles, type MacProps, type Selection } from "./MacProjects.tsx";

/** Where the Projects screen was, so coming back from a thread finds the same row (ADR 0073 NavA). */
const projectsPlace: { current: { scroll: number; name: string | null } | null } = { current: null };

export function MacInbox(p: MacProps & { asPage?: boolean }) {
  const inbox = p.route.view === "inbox";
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
        style={projectsListStyle}
      >
        <MacProjects {...p} navigate={navigate} key={JSON.stringify(p.route)} />
      </div>
    </section>
  );
}

function InboxSheet(p: MacProps) {
  const inbox = p.route.view === "inbox";
  const root = useNativeSheet(!!p.phone, () => p.navigate(null), {
    id: inbox ? "inbox" : "projects",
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
            <Dialog.Title className="text-title font-semibold">{titles[p.route.view]}</Dialog.Title>
            <Dialog.Close className="btn-icon" aria-label={"Close " + titles[p.route.view]}>
              <X aria-hidden size={17} />
            </Dialog.Close>
          </div>
          {p.error && (
            <p role="alert" className="px-5 pb-3 text-danger-fg">
              {p.error}
            </p>
          )}
          {inbox ? (
            <Queue {...p} detailBack={detailBack} key={p.route.view === "inbox" ? p.route.key : undefined} />
          ) : (
            <div
              ref={p.phone ? projectList : undefined}
              tabIndex={p.phone ? -1 : undefined}
              className="space-y-3 overflow-y-auto px-5 pb-5"
            >
              <MacProjects {...p} navigate={navigate} key={JSON.stringify(p.route)} />
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const filters: Record<HomeFilter, string> = { all: "All", followUp: "Follow up", reviews: "Reviews", autoRuns: "Auto-runs" };
function Queue(p: MacProps & { detailBack: { current: (() => void) | null } }) {
  const companies = useCompanies();
  const watch = useWatchHistory();
  const glance = p.autoRunState?.glance;
  const jobs = [...(glance?.needsYou ?? []), ...(glance?.otherNeeds ?? []), ...(glance?.running ?? [])];
  const memory = p.position.current;
  const request = p.route.view === "inbox" ? p.route.key : undefined;
  const [filter, setFilter] = useState<HomeFilter>(request ? "all" : (memory.filter ?? "all"));
  const state = p.homeState;
  const entries = state ? inboxEntries(state, p.workspaces, p.threads, companies.projects, p.openedBriefDate, p.recent) : [];
  for (const entry of entries) {
    if (entry.key === "ci") entry.note = watch.summary;
    if (entry.key === "health" && state?.checking.length) entry.note = "Checking " + state.checking.join(", ");
    const job = jobs.find((j) => entry.key === "auto:" + j.key || ("runId" in j && entry.key === "auto-run:" + j.runId));
    if (job) entry.title = job.title;
  }
  const rows = entries.filter((r) => filter === "all" || r.filters.includes(filter));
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
        : (keys.find((k) => k.startsWith("brief")) ?? null)
      : (request ?? last.current?.selected ?? null)
  );
  const [detail, setDetail] = useState(Boolean(p.phone && request));
  const selected =
    detail && choice ? choice : last.current ? reconcileSelection(last.current.keys, keys, choice) : (choice ?? keys[0] ?? null);
  const item = rows.find((r) => r.key === selected);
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
    requestAnimationFrame(() => focusRow(selected));
  }
  useLayoutEffect(() => {
    p.detailBack.current = detail ? back : null;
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
      <div hidden={detail} className="mx-5 mb-3 flex rounded-lg bg-surface-canvas p-1 hairline" role="group" aria-label="Inbox filters">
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
          aria-label="Inbox items"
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
          {!rows.length && (
            <div className="space-y-3 p-3">
              <p>{state ? "No items in " + filters[filter] : "Loading Inbox…"}</p>
              {filter !== "all" && (
                <button className="btn btn-sm" onClick={() => change("all")}>
                  Show All
                </button>
              )}
              {filter === "autoRuns" && !p.autoRunState?.glance && <p>Supervisor unavailable.</p>}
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
          )}
          {rows.map((r) => (
            <button
              key={r.key}
              data-inbox-entry={r.key}
              aria-current={r.key === selected}
              tabIndex={r.key === (selected ?? keys[0]) ? 0 : -1}
              onFocus={() => choose(r.key)}
              onClick={() => {
                choose(r.key);
                if (p.phone) setDetail(true);
                if (r.date) p.onReadBrief(r.date);
              }}
              className={
                "flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left " +
                (r.key === selected ? "bg-surface-selected" : "hover:bg-surface-hover")
              }
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{r.title}</span>
                <span className="block truncate text-meta text-fg-2">{r.note}</span>
              </span>
              <ChevronRight size={15} className="text-fg-3" aria-hidden />
            </button>
          ))}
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
            {detail && (
              <button className="btn" onClick={back}>
                Back to Inbox
              </button>
            )}
            {detail && !item && <p role="status">Item unavailable.</p>}
            {item && <Preview {...p} entry={item} companies={companies} watch={watch} />}
          </div>
        )}
      </div>
    </>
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
        <p className="mt-1 text-fg-2">{e.note}</p>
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
          <p>{state?.checking.length ? "Checking " + state.checking.join(", ") : "Home sources current"}</p>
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
              {a.agent} · {a.freshness}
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
