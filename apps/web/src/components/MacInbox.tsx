import * as Dialog from "@radix-ui/react-dialog";
import { ChevronRight, X } from "lucide-react";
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

export function MacInbox(p: MacProps) {
  const invoker = useRef(
    document.activeElement?.closest("[data-attachment-plus-menu]") ? document.querySelector("[data-home-project]") : document.activeElement
  );
  const inbox = p.route.view === "inbox";
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) p.navigate(null);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <Dialog.Content
          aria-describedby={undefined}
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
            else document.querySelector<HTMLElement>('textarea[aria-label="Message"]')?.focus({ preventScroll: true });
          }}
          onOpenAutoFocus={(e) => {
            const el = document.querySelector<HTMLElement>('[data-inbox-entry][tabindex="0"]');
            if (el) {
              e.preventDefault();
              el.focus({ preventScroll: true });
            }
          }}
          className={
            "fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] max-w-[94vw] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl bg-surface-raised text-ui text-fg shadow-xl hairline " +
            (inbox ? "h-[600px] w-[860px]" : "w-[540px]")
          }
        >
          <div className="flex items-center justify-between px-5 py-3">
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
            <Queue {...p} key={p.route.view === "inbox" ? p.route.key : undefined} />
          ) : (
            <div className="space-y-3 overflow-y-auto px-5 pb-5">
              <MacProjects {...p} key={JSON.stringify(p.route)} />
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const filters: Record<HomeFilter, string> = { all: "All", followUp: "Follow up", reviews: "Reviews", autoRuns: "Auto-runs" };
function Queue(p: MacProps) {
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
  const selected = last.current ? reconcileSelection(last.current.keys, keys, choice) : (choice ?? keys[0] ?? null);
  const item = rows.find((r) => r.key === selected);
  const focused = useRef(false);
  const restore = useRef(true);
  const focusRow = (key: string | null) => {
    const el = list.current?.querySelector<HTMLElement>(key ? '[data-inbox-entry="' + CSS.escape(key) + '"]' : "[data-inbox-entry]");
    if (el) el.focus();
    else document.querySelector<HTMLElement>("[data-inbox-filter][aria-pressed=true]")?.focus();
  };
  useLayoutEffect(() => {
    if (!state || !list.current) return;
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
      <div className="mx-5 mb-3 flex rounded-lg bg-surface-canvas p-1 hairline" role="group" aria-label="Inbox filters">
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
          className="w-[315px] shrink-0 overflow-y-auto border-r border-hairline p-2 thin-scroll"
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
            if (e.nativeEvent.isComposing || e.metaKey || e.altKey || e.ctrlKey || e.target !== document.activeElement) return;
            const i = keys.indexOf(selected ?? "");
            const key = e.key.toLowerCase();
            if (["arrowup", "arrowdown", "j", "k", "home", "end"].includes(key)) {
              e.preventDefault();
              const index = key === "home" ? 0 : key === "end" ? keys.length - 1 : i + (key === "j" || key === "arrowdown" ? 1 : -1);
              focusRow(keys[Math.max(0, Math.min(keys.length - 1, index))] ?? null);
            } else if (key === "enter" || key === "1" || key === "2") {
              e.preventDefault();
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
        <div
          key={selected}
          tabIndex={-1}
          ref={preview}
          role="region"
          aria-label="Preview"
          className="min-w-0 flex-1 space-y-4 overflow-y-auto p-6 thin-scroll [overflow-wrap:anywhere]"
        >
          {item && <Preview {...p} entry={item} companies={companies} watch={watch} />}
        </div>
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
