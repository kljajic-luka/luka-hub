import type { ProofOutcome, ProofRun } from "../../infra/db/proofs.js";
import type { HubDatabase } from "../../db.js";
import type { ChangeHistory } from "../../changeHistory.js";
import { scanCheckSurfaces } from "../../checkSurfaces.js";
import type { AgentId } from "@luka-ai-hub/core";
import { changedFiles, checkFiles } from "./checkFiles.js";
import { spoken } from "./kinds.js";
import { isAbout, present, type ProofService } from "./service.js";

/** `none`: there is nothing to prove here, so nothing is shown. */
export type ProofState = "none" | "proven" | "failed" | "unchecked" | "recheck" | "checking";

export interface ProofView {
  state: ProofState;
  /** One sentence that says why, for every state but `proven`. */
  reason: string | null;
  /** The command Luka confirmed for this project. */
  check: { command: string; confirmedAt: string; durationMs: number } | null;
  /** Parts of the check that differ here from the ones he confirmed. */
  checkChanged: string[];
  suggestions: { command: string; detail: string }[];
  /** The check takes long, so it starts on a tap only. */
  waits: boolean;
  /** Which moment this answer is about (`ProofService.mark`). A page that hears a newer one asks again. */
  mark: string;
  /** The engine that last worked on this code, if the hub saw it. "Fix it" goes there. */
  writer: AgentId | null;
  run: (Omit<ProofRun, "threadId" | "workspaceId" | "code" | "files" | "outcome"> & {
    outcome: ProofOutcome;
    /** Luka can say that this run is the project's check. */
    confirmable: boolean;
  }) | null;
}

const MAX_SUGGESTIONS = 3;
const seconds = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);

/** The check commands this project seems to have, best first (`scanCheckSurfaces`). */
async function suggest(root: string): Promise<ProofView["suggestions"]> {
  const surfaces = await scanCheckSurfaces(root);
  const known: [string, string][] = [
    ["scripts/verify.sh", "bash scripts/verify.sh"], ["scripts/check.sh", "bash scripts/check.sh"],
    ["package.json#scripts.verify", "npm run verify"], ["package.json#scripts.check", "npm run check"]
  ];
  return known.flatMap(([path, command]) => {
    const found = surfaces.find((s) => s.path === path);
    return found ? [{ command, detail: found.detail }] : [];
  }).slice(0, MAX_SUGGESTIONS);
}

/**
 * The state of a thread, worked out when it is asked for (ADR 0081): the stored result against the
 * code as it is now, so an edit made anywhere counts. Nothing about "Proven" is ever remembered.
 */
export function createProofViews({ service, db, history }: { service: ProofService; db: HubDatabase; history: ChangeHistory }) {
  const blank = (threadId: string, state: ProofState, reason: string | null): ProofView =>
    ({ state, reason, check: null, checkChanged: [], suggestions: [], waits: false, mark: service.mark(threadId), writer: null, run: null });
  const shown = ({ threadId: _thread, workspaceId: _workspace, code: _code, files: _files, ...run }: ProofRun, confirmable = false) => ({ ...run, confirmable });
  const checkOf = (workspaceId: string) => {
    const check = db.proofs.check(workspaceId);
    return { check, view: check && { command: check.command, confirmedAt: check.confirmedAt, durationMs: check.durationMs } };
  };

  function checking(threadId: string, workspaceId: string): ProofView | null {
    const job = service.job(threadId);
    if (!job) return null;
    const run = job.runId ? db.proofs.get(job.runId) : null;
    return {
      ...blank(threadId, "checking", run ? null : "Waiting for its turn."), check: checkOf(workspaceId).view, writer: service.writer(threadId),
      run: run && { ...shown(run), log: service.output(job) }
    };
  }

  async function compute(threadId: string): Promise<ProofView> {
    for (;;) {
      const s = service.place(threadId);
      if (!s) return blank(threadId, "none", null);
      const busy = checking(threadId, s.workspaceId);
      if (busy) return busy;
      await service.decided(threadId);
      if (service.job(threadId)) continue;
      const command = db.proofs.check(s.workspaceId)?.command ?? db.proofs.latest(threadId)?.command ?? "";
      const here = await present(s.cwd);
      const suggestions = here && !db.proofs.check(s.workspaceId) ? await suggest(s.cwd) : [];
      let unread = here ? "" : "This thread's folder is gone.";
      const now = here ? await service.read(s, command).catch((err: unknown) => {
        unread = `The hub could not read this code. ${err instanceof Error ? err.message : ""}`.trim();
        return null;
      }) : null;
      // "Another command" can be made of other files than the one he confirmed.
      const last = db.proofs.latest(threadId);
      const lastFiles = now && last && last.command !== command ? await checkFiles(s.cwd, last.command).then((parts) => parts.files, () => null) : now?.files;

      // From here on nothing waits, so check, result, code and running work belong to one moment.
      const { check, view } = checkOf(s.workspaceId);
      const run = db.proofs.latest(threadId);
      if (service.job(threadId) || (check?.command ?? run?.command ?? "") !== command) continue;
      const base = { ...blank(threadId, "unchecked", unread), check: view, suggestions, writer: service.writer(threadId), run: run && shown(run) };
      if (!now) return { ...base, reason: (run?.outcome === "refused" && run.reason) || unread };
      const same = run && isAbout(run, run.command, now);
      const said = run?.outcome === "passed" || run?.outcome === "failed";
      const untouched = !run && now.manifest === history.state(threadId)?.start?.manifest;
      if (untouched) return { ...base, state: "none", reason: null };
      if (run) {
        base.run = shown(run, said && run.id === last?.id && lastFiles != null && changedFiles(run.files, lastFiles).length === 0 &&
          (!check || check.command !== run.command || changedFiles(check.files, run.files).length > 0));
      }
      if (!check) {
        return { ...base, reason: !run ? "This project has no check yet." : run.reason ??
          (same ? "Look at the result, then say whether this is the project's check." : "The code changed since this run.") };
      }
      base.checkChanged = changedFiles(check.files, now.files);
      const long = check.durationMs > service.longMs;
      if (!run) {
        return { ...base, waits: long, reason: long
          ? `The check takes about ${seconds(check.durationMs)}, so it waits for your tap.` : "The check has not run in this thread yet." };
      }
      if (run.outcome === "void") return { ...base, waits: long, state: "recheck", reason: run.reason };
      if (!said) return { ...base, waits: long, reason: run.reason };
      if (!isAbout(run, check.command, now)) {
        return { ...base, waits: long, state: "recheck", reason: run.command !== check.command ? "The last run was another command."
          : run.code !== now.manifest ? "The code changed since the last check." : "The check itself changed since its last run." };
      }
      if (history.state(threadId)?.turn) return { ...base, state: "recheck", reason: "An agent is working on this code." };
      const unsure = now.kinds.length ? spoken(now.kinds) : null;
      if (run.outcome === "failed") {
        return { ...base, state: "failed", reason: `The check ended with exit code ${run.exitCode}.${
          unsure ? ` It uses ${unsure}, which the hub was not tried with yet, so the cause can also be the hub's copy.` : ""}` };
      }
      return unsure ? { ...base, reason: `Passed, but the hub cannot vouch for ${unsure} yet.` } : { ...base, state: "proven", reason: null };
    }
  }

  // One answer at a time per thread, and one more for everybody who asked meanwhile: an answer
  // that began before a change is never given to somebody who asked after it.
  const active = new Map<string, Promise<unknown>>();
  const trailing = new Map<string, Promise<ProofView>>();
  return function view(threadId: string): Promise<ProofView> {
    const joined = trailing.get(threadId);
    if (joined) return joined;
    const start = () => {
      trailing.delete(threadId);
      const answer = compute(threadId);
      const settled: Promise<unknown> = answer.catch(() => undefined).then(() => { if (active.get(threadId) === settled) active.delete(threadId); });
      active.set(threadId, settled);
      return answer;
    };
    const running = active.get(threadId);
    if (!running) return start();
    const next = running.then(start);
    trailing.set(threadId, next);
    return next;
  };
}
