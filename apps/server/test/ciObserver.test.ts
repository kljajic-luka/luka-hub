import type { CiEvidence } from "@luka-ai-hub/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CI_READ_MS, CiObserver } from "../src/integration/ciObserver.js";

const SHA = "a".repeat(40);
const NEXT = "b".repeat(40);

/** GitHub as the observer reads it. A test changes `hub` between reads. */
function github() {
  const hub = {
    login: "me", origin: "https://github.com/me/hub.git", branch: "feat/x", head: SHA, down: false,
    runs: [{ id: 10, run_attempt: 1, head_sha: SHA, workflow_id: 1, event: "pull_request", status: "in_progress", conclusion: null as string | null }],
    jobs: {} as Record<string, Array<Record<string, unknown>>>
  };
  const calls: string[] = [];
  const runCmd = async (bin: string, args: string[]) => {
    const call = [bin, ...args].join(" ");
    calls.push(call);
    const ok = (value: unknown) => ({ stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "", exitCode: 0 });
    if (bin === "git") return ok(args[0] === "remote" ? hub.origin : hub.branch);
    if (hub.down) return { stdout: "", stderr: "offline", exitCode: 1 };
    const path = args.at(-1)!;
    if (args.includes("user")) return ok(hub.login);
    if (/\/pulls\/\d+$/.test(path)) return ok({ number: 41, head: { sha: hub.head } });
    if (path.includes("/pulls?")) return ok([{ number: 41, head: { sha: hub.head } }]);
    const attempt = /runs\/(\d+)\/attempts\/(\d+)\/jobs/.exec(path);
    if (attempt) return ok({ jobs: hub.jobs[`${attempt[1]}.${attempt[2]}`] ?? [] });
    if (path.includes("/actions/runs?")) return ok({ workflow_runs: hub.runs.filter((run) => path.includes(`head_sha=${run.head_sha}`)) });
    return ok(hub.runs.find((run) => path.endsWith(`/${run.id}`)) ?? {});
  };
  return { hub, calls, runCmd };
}

const step = (number: number, name: string, status: string, conclusion: string | null = null) => ({ number, name, status, conclusion });
const job = (id: number, extra: Record<string, unknown> = {}) => ({ id, run_id: 10, run_attempt: 1, head_sha: SHA, name: "verify", status: "in_progress", conclusion: null, steps: [], ...extra });

describe("CiObserver", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function watch(gh = github(), expectedUser = "me") {
    const sent: CiEvidence[] = [];
    const observer = new CiObserver({ cwd: "/work", expectedUser, runCmd: gh.runCmd, emit: (ci) => sent.push(ci) });
    const start = (toolCommand = "gh pr checks 41 --watch", toolId = "t1") => observer.tool({ toolId, toolStatus: "running", toolCommand });
    const end = (toolId = "t1") => observer.tool({ toolId, toolStatus: "done" });
    const settle = () => vi.advanceTimersByTimeAsync(1);
    const poll = () => vi.advanceTimersByTimeAsync(CI_READ_MS);
    return { ...gh, sent, observer, start, end, settle, poll, last: () => sent.at(-1)! };
  }

  it("shows the named steps of a single job and moves only when GitHub does", async () => {
    const w = watch();
    w.hub.jobs["10.1"] = [job(7, { steps: [step(1, "Set up job", "completed", "success"), step(2, "Lint", "completed", "success"), step(3, "Evidence", "completed", "skipped"), step(4, "Test", "in_progress"), step(9, "Post Run actions/checkout@v5", "queued")] })];
    w.start();
    expect(w.last()).toMatchObject({ state: "unknown", checks: [], seq: 1 });
    await w.settle();
    expect(w.last()).toMatchObject({ toolId: "t1", state: "running", key: `me/hub@${SHA.slice(0, 12)}#10.1` });
    expect(w.last().checks).toEqual([{ id: "7:2", label: "Lint", state: "passed" }, { id: "7:3", label: "Evidence", state: "skipped" }, { id: "7:4", label: "Test", state: "running" }]);
    const before = w.sent.length;
    await w.poll();
    expect(w.sent).toHaveLength(before);
    (w.hub.jobs["10.1"][0]!.steps as Array<Record<string, unknown>>)[3] = step(4, "Test", "completed", "failure");
    await w.poll();
    expect(w.last()).toMatchObject({ state: "failed" });
    expect(w.last().checks.at(-1)).toEqual({ id: "7:4", label: "Test", state: "failed" });
  });

  it("uses parallel jobs as the checks, and leaves out a job of another commit or attempt", async () => {
    const w = watch();
    w.hub.jobs["10.1"] = [job(1, { name: "lint", status: "completed", conclusion: "success" }), job(2, { name: "test" }), job(3, { name: "old", head_sha: NEXT }), job(4, { name: "first try", run_attempt: 2 })];
    w.start();
    await w.settle();
    expect(w.last().checks.map((check) => `${check.label} ${check.state}`)).toEqual(["lint passed", "test running"]);
  });

  it("follows a new commit and a rerun, each under its own identity", async () => {
    const w = watch();
    w.hub.jobs["10.1"] = [job(1)];
    w.start();
    await w.settle();
    const first = w.last().key;
    w.hub.head = NEXT;
    w.hub.runs.push({ id: 11, run_attempt: 2, head_sha: NEXT, workflow_id: 1, event: "pull_request", status: "queued", conclusion: null });
    w.hub.jobs["11.2"] = [job(5, { run_id: 11, run_attempt: 2, head_sha: NEXT, status: "queued" })];
    await w.poll();
    expect(w.last().key).not.toBe(first);
    expect(w.last()).toMatchObject({ key: `me/hub@${NEXT.slice(0, 12)}#11.2`, state: "queued" });
  });

  it("marks a watched run superseded when its pull request moved on", async () => {
    const w = watch();
    Object.assign(w.hub.runs[0]!, { head_branch: "feat/x", status: "completed", conclusion: "success" });
    w.hub.head = NEXT;
    w.start("gh run watch 10");
    await w.settle();
    expect(w.last().state).toBe("superseded");
  });

  it("reads once more when the wait ends, then never again", async () => {
    const w = watch();
    w.hub.jobs["10.1"] = [job(1)];
    w.start();
    await w.settle();
    Object.assign(w.hub.runs[0]!, { status: "completed", conclusion: "success" });
    w.hub.jobs["10.1"] = [job(1, { status: "completed", conclusion: "success" })];
    w.end();
    await w.settle();
    expect(w.last()).toMatchObject({ state: "passed", ended: true });
    const calls = w.calls.length;
    await w.poll();
    await w.poll();
    expect(w.calls).toHaveLength(calls);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the last real read when GitHub is away, and says so by its age", async () => {
    const w = watch();
    w.hub.jobs["10.1"] = [job(1)];
    w.start();
    await w.settle();
    const seen = w.last();
    w.hub.down = true;
    await w.poll();
    expect(w.last()).toBe(seen);
    w.end();
    await w.settle();
    expect(w.last()).toMatchObject({ state: "running", ended: true, key: seen.key });
  });

  it("stays an unnamed wait without verified access, and sends nothing after the turn", async () => {
    for (const change of [{ login: "someone-else" }, { origin: "https://github.com/company/app.git" }, { runs: [] }]) {
      const gh = github();
      Object.assign(gh.hub, change);
      const w = watch(gh);
      w.start("gh pr checks --watch");
      await w.poll();
      expect(w.sent).toHaveLength(1);
      expect(w.last()).toMatchObject({ state: "unknown", checks: [] });
      w.observer.stop();
      await w.poll();
      expect(w.sent).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("only ever reads", async () => {
    const w = watch();
    w.hub.jobs["10.1"] = [job(1)];
    w.start();
    await w.poll();
    expect(w.calls.filter((call) => call.startsWith("gh")).every((call) => /^gh api (?:user |--method GET repos\/me\/hub\/)/.test(call))).toBe(true);
    w.observer.tool({ toolId: "t9", toolStatus: "running", toolCommand: "npm test" });
    expect(w.last().toolId).toBe("t1");
  });
});
