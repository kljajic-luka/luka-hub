import type { CompanyBuilder } from "./builder.js";
import type { CompanyFinding, CompanyFindingStore } from "./findings.js";
import { readSweepState } from "./iosSweep.js";
import { runShotFile, RunStore, type CompanyRun } from "./runs.js";
import { latestBaseline, shotForJourney, shotUrl, type Shot } from "./shots.js";
import type { CompanyTarget } from "./targets.js";

/** What the project card on Home shows (ADR 0045, decision 7). */

export const PROPOSALS_SHOWN = 3;
const DAY_MS = 24 * 60 * 60_000;
/** A finished run stays on the card this long. */
const FINISHED_SHOWN_MS = 2 * DAY_MS;

export interface ProposalView {
  id: number;
  title: string;
  isNew: boolean;
  /** Why it is back, when it has been proposed before. */
  note?: string;
  /** The run that did not get it done. */
  lastRun?: RunView;
  /** The screenshot its failing test attached. */
  shot?: string;
}

export interface RunView extends Omit<CompanyRun, "checks" | "project" | "base"> {
  checks?: {
    gate: "passed" | "failed";
    tests: "passed" | "failed";
    stillFailing: number;
    retried?: string;
    screens: {
      compared: number;
      added: number;
      missing: number;
      changed: { name: string; changed: number; before?: string; after?: string; diff?: string }[];
    };
  };
}

export interface ProjectView {
  id: string;
  name: string;
  repo: string;
  sweep: { status: "running" | "done" | "failed"; at: string; sha?: string; reason?: string } | null;
  proposals: ProposalView[];
  /** Proposals beyond the three shown. */
  more: number;
  /** Go given, not started yet. */
  queued: { id: number; title: string }[];
  /** Why the queue is not moving. */
  waiting: string | null;
  runs: RunView[];
  /** False where this hub starts no runs. */
  canRun: boolean;
}

function runView(stateDir: string, run: CompanyRun): RunView {
  const { checks, project, base: _base, ...rest } = run;
  const url = (name: string) =>
    runShotFile(stateDir, project, run.id, name) ? `/api/company/${encodeURIComponent(project)}/runs/${encodeURIComponent(run.id)}/shots/${encodeURIComponent(name)}` : undefined;
  return {
    ...rest,
    ...(checks
      ? {
          checks: {
            ...checks,
            screens: {
              ...checks.screens,
              changed: checks.screens.changed.map((s) => ({ ...s, before: url(`before-${s.name}`), after: url(`after-${s.name}`), diff: url(`diff-${s.name}`) }))
            }
          }
        }
      : {})
  };
}

export function projectView(
  target: CompanyTarget,
  o: { stateDir: string; store: CompanyFindingStore; builder?: CompanyBuilder; now: Date }
): ProjectView {
  const proposed = o.store.list(target.id, { statuses: ["proposed"] });
  const since = o.now.getTime() - DAY_MS;
  const isNew = (f: CompanyFinding) => Date.parse(f.proposedAt) >= since;
  const ordered = [...proposed.filter(isNew), ...proposed.filter((f) => !isNew(f))];
  const shots: Shot[] = latestBaseline(o.stateDir, target.id)?.shots ?? [];
  const sha = latestBaseline(o.stateDir, target.id)?.sha;
  const queued = o.store.list(target.id, { statuses: ["approved"] });
  const sweep = readSweepState(o.stateDir, target.id);
  const shown = ordered.slice(0, PROPOSALS_SHOWN);
  const recent = new RunStore(o.stateDir)
    .list(target.id)
    .filter((r) => r.status === "working" || r.status === "ready" || o.now.getTime() - Date.parse(r.finishedAt ?? r.startedAt) < FINISHED_SHOWN_MS)
    // One line per finding: its newest run.
    .filter((r, i, all) => all.findIndex((x) => x.findingId === r.findingId) === i);
  // A problem has one place on the card: waiting to start, proposed again, or its run.
  const listed = new Set([...shown.map((f) => f.id), ...queued.map((f) => f.id)]);
  const runs = recent.filter((r) => !listed.has(r.findingId)).slice(0, 4);
  return {
    id: target.id,
    name: target.name,
    repo: target.repo,
    sweep: sweep ? { status: sweep.status, at: sweep.at, ...(sweep.sha ? { sha: sweep.sha } : {}), ...(sweep.reason ? { reason: sweep.reason } : {}) } : null,
    proposals: shown.map((f) => {
      const shot = shotForJourney(shots, f.journey);
      const last = recent.find((r) => r.findingId === f.id);
      return {
        id: f.id,
        title: f.title,
        isNew: isNew(f),
        ...(last ? { lastRun: runView(o.stateDir, last) } : f.outcome ? { note: f.outcome } : {}),
        ...(shot && sha ? { shot: shotUrl(target.id, { sha, name: shot.name }) } : {})
      };
    }),
    more: Math.max(0, ordered.length - PROPOSALS_SHOWN),
    queued: queued.map((f) => ({ id: f.id, title: f.title })),
    waiting: queued.length ? (o.builder?.waitingReason() ?? null) : null,
    runs: runs.map((r) => runView(o.stateDir, r)),
    canRun: Boolean(o.builder)
  };
}
