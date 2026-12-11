import fs from "node:fs";
import path from "node:path";
import { sweepPaths } from "./iosSweep.js";

/** The record of each Go (ADR 0045, slice 2), in `.hub/company/<project>/runs.json`. */

export interface ScreenChange {
  name: string;
  /** Share of the screen that differs, 0 to 1. */
  changed: number;
}

export interface RunChecks {
  /** The project's own local gate. */
  gate: "passed" | "failed";
  /** The QA tests on the branch: nothing newly failing, and the proposal's test fixed. */
  tests: "passed" | "failed";
  /** Tests that fail on the branch and already failed on main. */
  stillFailing: number;
  screens: { compared: number; changed: ScreenChange[]; added: number; missing: number };
  /** Passed only on a second try: what failed the first time. */
  retried?: string;
}

export interface CompanyRun {
  id: string;
  project: string;
  findingId: number;
  title: string;
  /** `ready`: the pull request waits for Luka's merge. */
  status: "working" | "ready" | "merged" | "failed" | "closed" | "resolved";
  step?: string;
  startedAt: string;
  finishedAt?: string;
  branch?: string;
  base?: string;
  prUrl?: string;
  prNumber?: number;
  reason?: string;
  /** The agent's own few sentences about what it did. */
  summary?: string;
  checks?: RunChecks;
  /** The hub stopped under it, so the Go still stands. */
  interrupted?: boolean;
}

const KEPT = 50;

export function runPaths(stateDir: string, project: string, runId: string) {
  const dir = path.join(sweepPaths(stateDir, project).dir, "runs", runId);
  return {
    dir,
    tree: path.join(dir, "tree"),
    result: path.join(dir, "result.xcresult"),
    attachments: path.join(dir, "attachments"),
    /** `before-*`, `after-*` and `diff-*` of the screens that changed. */
    shots: path.join(dir, "shots"),
    log: path.join(dir, "run.log"),
    agentLog: path.join(dir, "agent.log"),
    prBody: path.join(dir, "pr.md")
  };
}

const RUN_ID = /^[a-z0-9-]{3,80}$/i;
const SHOT = /^(before|after|diff)-[A-Za-z0-9_][A-Za-z0-9._-]*\.png$/i;

/** The file behind a run's screenshot, or null for anything else. */
export function runShotFile(stateDir: string, project: string, runId: string, name: string): string | null {
  if (!RUN_ID.test(runId) || !SHOT.test(name)) return null;
  const file = path.join(runPaths(stateDir, project, runId).shots, name);
  return fs.existsSync(file) ? file : null;
}

export class RunStore {
  constructor(private readonly stateDir: string) {}

  private file(project: string): string {
    return path.join(sweepPaths(this.stateDir, project).dir, "runs.json");
  }

  /** Newest first. */
  list(project: string): CompanyRun[] {
    try {
      const runs = JSON.parse(fs.readFileSync(this.file(project), "utf8")) as CompanyRun[];
      return Array.isArray(runs) ? runs : [];
    } catch {
      return [];
    }
  }

  save(run: CompanyRun): CompanyRun {
    const runs = this.list(run.project);
    const at = runs.findIndex((r) => r.id === run.id);
    if (at >= 0) runs[at] = run;
    else runs.unshift(run);
    const file = this.file(run.project);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(runs.slice(0, KEPT), null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, file);
    for (const old of runs.slice(KEPT)) fs.rmSync(runPaths(this.stateDir, run.project, old.id).dir, { recursive: true, force: true });
    return run;
  }
}
