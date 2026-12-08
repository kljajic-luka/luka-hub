import fs from "node:fs";
import path from "node:path";

/**
 * `.hub/auto-run/ledger.json`: every autonomous run, the daily cap and per-account pauses
 * (ADR 0026). A plain JSON file so the Morning Brief, the CLI and Luka can all read it.
 */

export type AutoRunStatus =
  /** The agent is working. */
  | "running"
  /** Squash-merged into main. */
  | "merged"
  /** A PR is open but a guardrail or CI stopped the merge; Luka decides. */
  | "ready"
  /** Stopped before anything was pushed (guardrail, local checks, no result). */
  | "held"
  /** The run itself broke (agy error, timeout, git failure). */
  | "failed";

export interface AutoRunRecord {
  id: string;
  slot: number;
  lane: string;
  startedAt: string;
  finishedAt?: string;
  status: AutoRunStatus;
  branch?: string;
  worktree?: string;
  title?: string;
  notice?: string;
  prUrl?: string;
  mergeCommit?: string;
  reasons?: string[];
  log?: string;
  /** Dry runs never push and don't count against the daily cap. */
  dryRun?: boolean;
}

interface LedgerFile {
  runs: AutoRunRecord[];
  pausedUntil: Record<string, string>;
}

export const DEFAULT_DAILY_CAP = 3;
const MAX_KEPT_RUNS = 500;

export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export class AutoRunLedger {
  constructor(
    readonly file: string,
    private readonly now: () => Date = () => new Date()
  ) {}

  private read(): LedgerFile {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<LedgerFile>;
      return { runs: Array.isArray(parsed.runs) ? parsed.runs : [], pausedUntil: parsed.pausedUntil ?? {} };
    } catch {
      return { runs: [], pausedUntil: {} };
    }
  }

  private write(data: LedgerFile): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ ...data, runs: data.runs.slice(-MAX_KEPT_RUNS) }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  runs(): AutoRunRecord[] {
    return this.read().runs;
  }

  /** Runs started on the local day of `now`, dry runs included. */
  startedToday(): AutoRunRecord[] {
    const today = localDay(this.now());
    return this.read().runs.filter((r) => localDay(new Date(r.startedAt)) === today);
  }

  /** Every real run counts against the cap, whatever its status; dry runs don't. */
  remainingToday(cap: number): number {
    return Math.max(0, cap - this.startedToday().filter((r) => !r.dryRun).length);
  }

  start(record: Omit<AutoRunRecord, "startedAt" | "status">): AutoRunRecord {
    const data = this.read();
    const run: AutoRunRecord = { ...record, startedAt: this.now().toISOString(), status: "running" };
    data.runs.push(run);
    this.write(data);
    return run;
  }

  update(id: string, patch: Partial<AutoRunRecord>): AutoRunRecord | undefined {
    const data = this.read();
    const run = data.runs.find((r) => r.id === id);
    if (!run) return undefined;
    Object.assign(run, patch);
    if (patch.status && patch.status !== "running" && !run.finishedAt) run.finishedAt = this.now().toISOString();
    this.write(data);
    return run;
  }

  pausedUntil(slot: number): Date | null {
    const iso = this.read().pausedUntil[String(slot)];
    if (!iso) return null;
    const until = new Date(iso);
    return until.getTime() > this.now().getTime() ? until : null;
  }

  pause(slot: number, hours = 24): Date {
    const data = this.read();
    const until = new Date(this.now().getTime() + hours * 3_600_000);
    data.pausedUntil[String(slot)] = until.toISOString();
    this.write(data);
    return until;
  }
}
