import type { CompanyFinding, CompanyFindingStore } from "./findings.js";
import { readSweepState } from "./iosSweep.js";
import { headlineShot, latestBaseline, type ShotRef } from "./shots.js";
import type { CompanyTarget } from "./targets.js";

/** What the morning brief says about one project (ADR 0046): plain data, built from the store. */

export interface ProjectDigest {
  id: string;
  name: string;
  /** Proposals that appeared (or came back) in the last 24 hours. */
  newCount: number;
  /** Proposals waiting for Go, Later or Never. */
  waiting: number;
  /** Up to three of them, the new ones first, then by score. */
  titles: string[];
  sweep: { status: "running" | "done" | "failed"; at: string; sha?: string; reason?: string } | null;
  /** The screenshot that goes with the news. */
  shot: ShotRef | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function projectDigest(target: CompanyTarget, o: { stateDir: string; store: CompanyFindingStore; now: Date }): ProjectDigest {
  const proposed = o.store.list(target.id, { statuses: ["proposed"] });
  const since = o.now.getTime() - DAY_MS;
  const isNew = (f: CompanyFinding) => Date.parse(f.proposedAt) >= since;
  const fresh = proposed.filter(isNew);
  const ordered = [...fresh, ...proposed.filter((f) => !isNew(f))];
  const sweep = readSweepState(o.stateDir, target.id);
  const baseline = latestBaseline(o.stateDir, target.id);
  const shot = baseline ? headlineShot(baseline.shots, ordered.map((f) => f.journey)) : null;
  return {
    id: target.id,
    name: target.name,
    newCount: fresh.length,
    waiting: proposed.length,
    titles: ordered.slice(0, 3).map((f) => f.title),
    sweep: sweep ? { status: sweep.status, at: sweep.at, ...(sweep.sha ? { sha: sweep.sha } : {}), ...(sweep.reason ? { reason: sweep.reason } : {}) } : null,
    shot: baseline && shot ? { sha: baseline.sha, name: shot.name } : null
  };
}
