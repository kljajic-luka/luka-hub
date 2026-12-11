import { ArrowUpRight, ChevronDown, ChevronUp, LoaderCircle, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { decideProposal, fetchCompany } from "../api.ts";
import type { ProjectCompany, ProjectProposal, ProjectRun } from "../types.ts";
import { checksLine, companyPollDelay, runLabel, sweepLine, takeProjectFocus } from "../utils/company.ts";

/**
 * One card per project on Home (ADR 0045, decision 7): up to three proposals with their
 * screenshots and Go / Later / Never, then what each Go turned into, with the screens that
 * changed. Screenshots come from this hub only.
 */

type Decision = "go" | "later" | "never";

/** A screenshot the hub took itself: no remote images. */
const own = (url: string | undefined) => (url?.startsWith("/api/company/") ? url : undefined);

export function ProjectCards() {
  const [projects, setProjects] = useState<ProjectCompany[]>([]);
  const timer = useRef(0);

  const load = useCallback(async () => {
    window.clearTimeout(timer.current);
    let next = 5 * 60_000;
    try {
      const res = await fetchCompany();
      setProjects(res.projects);
      next = companyPollDelay(res.projects);
    } catch {
      next = 30_000;
    }
    timer.current = window.setTimeout(() => void load(), next);
  }, []);

  useEffect(() => {
    void load();
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const replace = (next: ProjectCompany) => {
    setProjects((all) => all.map((p) => (p.id === next.id ? next : p)));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void load(), 3_000);
  };

  return (
    <>
      {projects.map((project) => (
        <ProjectCard key={project.id} project={project} onChanged={replace} onStale={() => void load()} />
      ))}
    </>
  );
}

function ProjectCard({ project, onChanged, onStale }: { project: ProjectCompany; onChanged: (p: ProjectCompany) => void; onStale: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let timers: number[] = [];
    // A touch or a scroll of Luka's own ends the re-scrolling.
    const letGo = () => timers.forEach((t) => window.clearTimeout(t));
    const focus = () => {
      if (!takeProjectFocus(project.id)) return;
      const show = () => ref.current?.scrollIntoView({ block: "start" });
      show();
      ref.current?.focus({ preventScroll: true });
      // The brief above loads on its own and would push the card back down.
      timers = [300, 900, 1800].map((ms) => window.setTimeout(show, ms));
      for (const event of ["pointerdown", "wheel", "touchstart"]) window.addEventListener(event, letGo, { once: true, passive: true });
    };
    focus();
    window.addEventListener("luka:project-focus", focus);
    return () => {
      letGo();
      window.removeEventListener("luka:project-focus", focus);
    };
  }, [project.id]);

  const decide = async (id: number, decision: Decision) => {
    setBusy(id);
    setError(null);
    try {
      onChanged(await decideProposal(project.id, id, decision));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      onStale();
    } finally {
      setBusy(null);
    }
  };

  const empty = !project.proposals.length && !project.queued.length && !project.runs.length;
  const heading = `project-${project.id}-heading`;

  return (
    <section ref={ref} tabIndex={-1} aria-labelledby={heading} className="scroll-mt-4 rounded-2xl bg-[var(--bg-surface)] p-4 hairline sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h2 id={heading} className="text-[15px] font-semibold text-[var(--text-primary)]">
          {project.name}
        </h2>
        <p className={`break-words text-[12px] ${project.sweep?.status === "failed" ? "text-[var(--status-err)]" : "text-[var(--text-muted)]"}`}>
          {sweepLine(project.sweep)}
        </p>
      </div>
      {empty && <p className="mt-2 text-[13px] text-[var(--text-secondary)]">Nothing to propose.</p>}

      {project.runs.length > 0 && (
        <ul className="mt-3 space-y-2">
          {project.runs.map((run) => (
            <RunRow key={run.id} run={run} />
          ))}
        </ul>
      )}

      {project.queued.length > 0 && (
        <ul className="mt-3 space-y-2">
          {project.queued.map((q) => (
            <li key={q.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-[var(--bg-card)] px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="break-words text-[13px] text-[var(--text-primary)]">{q.title}</p>
                <p className="text-[12px] text-[var(--text-muted)]">
                  {project.canRun ? (project.waiting ?? "Go. Starting next.") : "Go saved. This hub starts no runs."}
                </p>
              </div>
              <button type="button" className="btn btn-sm btn-ghost hit-44" disabled={busy === q.id} onClick={() => void decide(q.id, "later")}>
                Cancel
              </button>
            </li>
          ))}
        </ul>
      )}

      {project.proposals.length > 0 && (
        <ul className="mt-3 space-y-3">
          {project.proposals.map((p) => (
            <ProposalRow key={p.id} proposal={p} busy={busy === p.id} onDecide={(d) => void decide(p.id, d)} />
          ))}
        </ul>
      )}
      {project.more > 0 && <p className="mt-2 text-[12px] text-[var(--text-muted)]">{project.more} more after these.</p>}
      {error && (
        <p role="alert" className="mt-2 break-words text-[12.5px] text-[var(--status-err)]">
          {error}
        </p>
      )}
    </section>
  );
}

function ProposalRow({ proposal, busy, onDecide }: { proposal: ProjectProposal; busy: boolean; onDecide: (d: Decision) => void }) {
  // Never is remembered for good, so it takes a second tap.
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const t = window.setTimeout(() => setSure(false), 4_000);
    return () => window.clearTimeout(t);
  }, [sure]);
  const shot = own(proposal.shot);

  return (
    <li className="flex items-start gap-3">
      {shot && (
        <a href={shot} target="_blank" rel="noreferrer" className="shrink-0">
          <img src={shot} alt={`Screen for: ${proposal.title}`} loading="lazy" className="w-14 rounded-lg hairline sm:w-16" />
        </a>
      )}
      <div className="min-w-0 flex-1">
        <p className="break-words text-[13px] leading-snug text-[var(--text-primary)]">
          {proposal.isNew && <span className="mr-1.5 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent-fg)]">New</span>}
          {proposal.title}
        </p>
        {proposal.note && <p className="mt-0.5 break-words text-[12px] text-[var(--text-muted)]">{proposal.note}</p>}
        {proposal.lastRun && (
          <div className="mt-1">
            <RunOutcome run={proposal.lastRun} titled={false} />
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <button type="button" className="btn btn-primary btn-sm hit-44" disabled={busy} onClick={() => onDecide("go")}>
            {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
            Go
          </button>
          <button type="button" className="btn btn-sm hit-44" disabled={busy} onClick={() => onDecide("later")}>
            Later
          </button>
          <button type="button" className="btn btn-sm btn-ghost hit-44" disabled={busy} onClick={() => (sure ? onDecide("never") : setSure(true))}>
            {sure ? "Tap again: never" : "Never"}
          </button>
        </div>
      </div>
    </li>
  );
}

function RunRow({ run }: { run: ProjectRun }) {
  return (
    <li className="rounded-xl bg-[var(--bg-card)] px-3 py-2.5">
      <RunOutcome run={run} />
    </li>
  );
}

/** How a run stands: its step or verdict, the checks, the pull request and the screens that changed. */
function RunOutcome({ run, titled = true }: { run: ProjectRun; titled?: boolean }) {
  const changed = run.checks?.screens.changed ?? [];
  const [open, setOpen] = useState(run.status === "ready");
  const bad = run.status === "failed";

  return (
    <div>
      <div className="flex items-start gap-2">
        {run.status === "working" && <LoaderCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[var(--text-muted)]" aria-hidden />}
        <div className="min-w-0 flex-1">
          <p className={`text-[12px] font-medium ${bad ? "text-[var(--status-err)]" : "text-[var(--text-muted)]"}`} aria-live="polite">
            {runLabel(run)}
          </p>
          {titled && <p className="break-words text-[13px] leading-snug text-[var(--text-primary)]">{run.title}</p>}
          {run.reason && <p className="mt-0.5 break-words text-[12px] text-[var(--text-secondary)]">{run.reason}</p>}
          {run.checks && <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{checksLine(run.checks)}</p>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 empty:hidden">
        {run.prUrl?.startsWith("https://github.com/") && (
          <a href={run.prUrl} target="_blank" rel="noreferrer" className={`btn btn-sm hit-44 ${run.status === "ready" ? "btn-primary" : ""}`}>
            Pull request #{run.prNumber}
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
          </a>
        )}
        {(changed.length > 0 || run.summary) && (
          <button type="button" className="btn btn-sm btn-ghost hit-44" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? <ChevronUp className="h-3.5 w-3.5" aria-hidden /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden />}
            {changed.length ? "Screens" : "Details"}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-3">
          {run.summary && <p className="whitespace-pre-wrap break-words text-[12.5px] leading-snug text-[var(--text-secondary)]">{run.summary}</p>}
          {changed.map((screen) => {
            const views = [
              { label: "Main", url: own(screen.before) },
              { label: "Now", url: own(screen.after) },
              { label: "Changed", url: own(screen.diff) }
            ].filter((v) => v.url);
            if (!views.length) return null;
            return (
              <figure key={screen.name}>
                <figcaption className="mb-1 break-words text-[12px] text-[var(--text-muted)]">
                  {screen.name.replace(/\.png$/i, "")} · {(screen.changed * 100).toFixed(1)}% differs
                </figcaption>
                <div className="grid grid-cols-3 gap-2 sm:max-w-sm">
                  {views.map((v) => (
                    <a key={v.label} href={v.url} target="_blank" rel="noreferrer" className="block">
                      <img src={v.url} alt={`${screen.name} ${v.label}`} loading="lazy" className="w-full rounded-lg hairline" />
                      <span className="mt-0.5 block text-center text-[11px] text-[var(--text-muted)]">{v.label}</span>
                    </a>
                  ))}
                </div>
              </figure>
            );
          })}
        </div>
      )}
    </div>
  );
}
