import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { registerAutoRunRoutes, registerFindingRoutes } from "../src/modules/autoRun/index.js";
import { AutoRunService, type AutoRunServiceOptions, type AutoRunState } from "../src/autoRun/service.js";
import type { AgentTurn } from "../src/autoRun/agentTurn.js";
import type { Shell } from "../src/autoRun/runner.js";
import type { AutoRunPage } from "../src/autoRun/page.js";
import { decodePng, encodePng } from "../src/company/imageDiff.js";
import { HubDatabase } from "../src/db.js";
import { RunManager } from "../src/runs.js";
import type { PushMessage } from "../src/watch/push.js";
import { approveJson, defaultQaShots, fakeShell, goodProof, goodResult, fakeTurn, manifestPaths, pr, seedFindings, until, untilKilled, writes } from "./helpers/autoRunFakes.js";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn();
});

function setup(shell: Shell, agentTurn: AgentTurn, extra: Partial<AutoRunServiceOptions> = {}) {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-svc-"));
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  for (const n of [1, 3]) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { "1": "a1@example.com", "3": "a3@example.com" } }));
  const db = new HubDatabase(path.join(repoDir, "hub.db"));
  seedFindings(3, db.findings);
  const runs = new RunManager();
  const pushes: PushMessage[] = [];
  const service = new AutoRunService({
    repoDir,
    stateDir,
    agyBin: "agy",
    db,
    runs,
    shell,
    agentTurn,
    ciPollMs: 5,
    changeThrottleMs: 0,
    qaSweep: false,
    publicUrl: "https://hub.example.ts.net",
    push: { send: async (m: PushMessage) => void pushes.push(m) } as never,
    ensureWorkspace: () => db.upsertWorkspace({ id: "hub", name: "Luka Hub", path: repoDir, kind: "repo" }),
    resolveGitIdentity: async () => ({ name: "Luka", email: "luka@example.com" }),
    // A stand-in for Claude: approves the whole manifest it was given.
    claudeReviewAdapter: () =>
      ({ stub: false, available: async () => true, send: async (req: { prompt: string }) => ({ agent: "claude", text: approveJson(manifestPaths(req.prompt)) }) }) as never,
    ...extra
  });
  const app = new Hono();
  registerAutoRunRoutes(app, service, { heartbeatMs: 1000 });
  registerFindingRoutes(app, db, service);
  cleanups.push(async () => {
    await service.shutdown(500);
    db.close();
    fs.rmSync(repoDir, { recursive: true, force: true });
  });
  const call = async (method: string, url: string, body?: object) => {
    const res = await app.request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { state?: AutoRunState } };
  };
  return { service, db, runs, pushes, app, call, dbPath: path.join(repoDir, "hub.db") };
}

const numstat = "12\t3\tapps/web/src/App.tsx\n";

describe("auto-run service and routes", () => {
  it("takes Luka's one tap as a finding, de-duplicates it, and lets him decline or queue it again (ADR 0032, slice 2)", async () => {
    const { call, service } = setup(fakeShell({ numstat }).shell, fakeTurn(writes()).turn);
    const tap = { note: "Had to scroll to find Resume", route: "/thread", view: "Luka Hub / Login form", width: 390, theme: "dark" };
    const first = await call("POST", "/api/findings/friction", tap);
    expect(first.status).toBe(201);
    const f = first.body.finding as { id: number; label: string; status: string; source: string };
    expect(f).toMatchObject({ label: `F${f.id}`, status: "queued", source: "luka" });
    const again = await call("POST", "/api/findings/friction", { ...tap, note: "had to scroll to find resume!" });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ created: false, finding: { id: f.id, frequency: 2 } });
    expect((await call("POST", "/api/findings/friction", { note: " ", route: "/" })).status).toBe(400);
    const detail = await call("GET", `/api/findings/F${f.id}`);
    expect((detail.body.observations as { evidence: string }[])[1].evidence).toContain("On screen: Luka Hub / Login form");
    const declined = await call("POST", `/api/findings/${f.id}/decline`, { reason: "Fine as it is" });
    expect(declined.body.finding).toMatchObject({ status: "declined", outcome: "Declined by Luka: Fine as it is" });
    expect(declined.body.state?.findings.queued).toBe(3);
    // Tapping it again keeps the tombstone.
    expect((await call("POST", "/api/findings/friction", tap)).body.finding).toMatchObject({ status: "declined", frequency: 3 });
    const back = await call("POST", `/api/findings/${f.id}/requeue`);
    expect(back.body.finding).toMatchObject({ status: "queued" });
    expect(service.state().findings.queued).toBe(4);
    expect((await call("POST", "/api/findings/999/decline")).status).toBe(404);
  });

  it("answers enabled: false when the supervisor is off", async () => {
    const app = new Hono();
    registerAutoRunRoutes(app, undefined);
    expect(await (await app.request("/api/auto-runs")).json()).toEqual({ enabled: false });
    expect((await app.request("/api/auto-runs/start", { method: "POST" })).status).toBe(404);
  });

  it("starts a run in a hidden hub thread, streams its turn through RunManager and merges", async () => {
    const m = fakeShell({ numstat });
    const { service, db, runs, call, pushes } = setup(m.shell, fakeTurn(writes()).turn);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    expect(start.status).toBe(202);
    const id = (start.body.runs as { id: string; threadId?: string }[])[0].id;
    const threadId = (start.body.runs as { threadId?: string }[])[0].threadId!;
    expect(db.getThread(threadId)?.autoRunId).toBe(id);
    await until(() => service.state().runs[0]?.status === "merged");
    const view = service.state().runs[0];
    expect(view).toMatchObject({ id, live: false, canRevert: true, canStop: false, needsYou: false, finding: { id: 2, title: "Resume from the brief takes a scroll (2)" } });
    // Merged resolved its finding; the supervisor's queue shows the other two (ADR 0032, slice 2).
    expect(db.findings.get(2)).toMatchObject({ status: "resolved", lastRunId: id });
    expect(service.state().findings).toMatchObject({ queued: 2, resolved: 1, claimed: 0, needsLuka: 0 });
    expect(service.state().findings.next.map((f) => f.label)).toEqual(["F1", "F3"]);
    expect(db.getThread(threadId)?.title).toBe("Resume from the brief");
    const messages = db.listMessages(threadId);
    expect(messages.map((msg) => (msg.metadata as { autoRun?: { kind: string } })?.autoRun?.kind)).toEqual(["brief", "turn", "receipt"]);
    expect(messages[2].content).toMatch(/Merged.*`feedc0d`/s);
    expect(runs.listActive()).toHaveLength(0);
    // A merged run is good news: no "needs you" push, one batch summary.
    await until(() => pushes.length === 1);
    expect(pushes[0].title).toMatch(/Auto-runs done: 1 merged/);
    expect(pushes[0].clickUrl).toBe("https://hub.example.ts.net/?autoRuns=1");
  });

  it("a run that changed nothing says which ending it is, in state, its thread, the queue and one push (ADR 0065)", async () => {
    const question = "Should each thread keep its own model, or follow the last one you picked?";
    const body = "Both readings fit your note. PR #161 made each thread keep its own.";
    const m = fakeShell({ numstat: "" });
    const { service, db, call, pushes } = setup(m.shell, fakeTurn(writes({ outcome: "decision", question, body, notice: "It needs your call." }, null)).turn);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    expect(start.status).toBe(202);
    await until(() => pushes.length === 1);

    const response = await call("GET", "/api/auto-runs");
    expect(response.status).toBe(200);
    const run = service.state().runs[0];
    // Nothing was pushed, and it still needs Luka: the old "held" told him nothing and sent no push.
    expect(run).toMatchObject({
      status: "held",
      live: false,
      needsYou: true,
      end: { kind: "decision", sentence: question, detail: body, group: "needs-you", action: "answer" },
      agent: { engine: "antigravity", family: "Gemini", model: "Gemini 4 Hydrogen", effort: "high" }
    });
    expect(run).not.toHaveProperty("noChange");
    expect(response.body).toMatchObject({ runs: [{ id: run.id, end: { kind: "decision", sentence: question }, agent: { model: "Gemini 4 Hydrogen" } }] });
    expect(db.listMessages(run.threadId!).at(-1)?.content).toContain(`**${question}**\n\n${body}`);
    expect(db.listMessages(run.threadId!).at(-1)?.content).not.toMatch(/No change|Held/);
    expect(db.findings.get(run.finding!.id)).toMatchObject({ status: "needs-luka", end: "decision", outcome: question });
    expect(service.state().findings.needsYou[0]).toMatchObject({ id: run.finding!.id, end: "decision", shortTitle: expect.any(String) });
    expect(pushes[0]).toMatchObject({ title: "Auto-run A1 needs you", body: expect.stringContaining(question) });
    await new Promise((r) => setTimeout(r, 20));
    expect(pushes).toHaveLength(1);
    expect(m.pushed()).toBe(false);
  });

  it("a claim without proof is not news: the job goes back for a second opinion and the summary says so", async () => {
    const m = fakeShell({ numstat: "" });
    const { service, db, call, pushes } = setup(m.shell, fakeTurn(writes({ outcome: "cant-reproduce", body: "Opened it ten times; it never happened.", notice: "Could not make it happen." }, null)).turn);
    await call("POST", "/api/auto-runs/start", { accounts: [1] });
    await until(() => pushes.length === 1);
    const run = service.state().runs[0];
    expect(run).toMatchObject({ status: "held", needsYou: false, end: { kind: "second-opinion", group: "again" } });
    expect(run.end?.action).toBeUndefined();
    expect(db.findings.get(run.finding!.id)).toMatchObject({ status: "queued", end: "second-opinion" });
    expect(pushes[0]).toMatchObject({ title: "Auto-runs done: 1 to try again", body: "Nothing merged this time." });
  });

  it("records each agent turn's own tokens on the run and in usage_events (ADR 0032, slice 3)", async () => {
    const m = fakeShell({ numstat });
    const agent = fakeTurn((input) => ({
      ...writes()(input),
      usage: { input: 321_000, output: 54_000, thinking: 9_000, cacheRead: 4_000_000 },
      toolCalls: 120,
      durationMs: 612_000
    }));
    const { service, call, dbPath } = setup(m.shell, agent.turn);
    await call("POST", "/api/auto-runs/start", { accounts: [1] });
    await until(() => service.state().runs[0]?.status === "merged");
    const run = service.state().runs[0];
    expect(run).toMatchObject({ model: "gemini-4-hydrogen", effort: "high" });
    expect(run.usage?.total).toEqual({ input: 321_000, output: 54_000, thinking: 9_000, cacheRead: 4_000_000 });
    expect(run.usage?.turns).toHaveLength(1);
    expect(run.usage?.turns[0]).toMatchObject({ stage: "agent", toolCalls: 120, durationMs: 612_000 });
    expect(run.usage?.now).toBeUndefined();
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db.prepare(`SELECT input_tokens, output_tokens, duration_ms FROM usage_events WHERE detail LIKE 'kind=autorun %'`).all() as { input_tokens: number; output_tokens: number }[];
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ input_tokens: 321_000, output_tokens: 54_000 });
    } finally {
      db.close();
    }
  });

  it("Stop from the app kills the agent, records stopped, and offers Steer and Discard", async () => {
    const m = fakeShell({ numstat });
    const { service, runs, call, pushes } = setup(m.shell, fakeTurn(untilKilled).turn);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    const id = (start.body.runs as { id: string }[])[0].id;
    await until(() => service.state().runs[0]?.phase === "building" && Boolean(service.state().runs[0]?.hubRunId));
    expect(service.state().runs[0]).toMatchObject({ canStop: true, canSteer: true, live: true });
    // The turn runs through the hub's own run machinery, so the thread view can follow it.
    const hubRunId = service.state().runs[0].hubRunId!;
    expect(runs.get(hubRunId)?.threadId).toBe(service.state().runs[0].threadId);
    expect(runs.getEvents(hubRunId).map((e) => e.event)).toContain("route");
    const stop = await call("POST", `/api/auto-runs/${id}/stop`);
    expect(stop.status).toBe(200);
    await until(() => service.state().runs[0]?.status === "stopped");
    expect(service.state().runs[0]).toMatchObject({ canSteer: true, canDiscard: true, canStop: false, hasWorktree: true });
    expect(m.pushed()).toBe(false);
    // Stopped by Luka is not news to Luka.
    await new Promise((r) => setTimeout(r, 20));
    expect(pushes.filter((p) => /needs you/.test(p.title))).toHaveLength(0);
  });

  it("a red PR pushes 'needs you' once and skips the batch summary", async () => {
    const m = fakeShell({ numstat, ci: "failed" });
    const { service, call, pushes } = setup(m.shell, fakeTurn(writes()).turn);
    await call("POST", "/api/auto-runs/start", { accounts: [1] });
    await until(() => service.state().runs[0]?.status === "ready");
    await until(() => pushes.length >= 1);
    await new Promise((r) => setTimeout(r, 20));
    expect(pushes).toHaveLength(1);
    expect(pushes[0].title).toBe("Auto-run A1 needs you");
    expect(service.state().runs[0].needsYou).toBe(true);
    await call("POST", "/api/auto-runs/seen", { ids: [service.state().runs[0].id] });
    expect(service.state().runs[0].needsYou).toBe(false);
  });

  it("the kill switch stops running work and refuses new runs until it is off", async () => {
    const m = fakeShell({ numstat });
    const { service, call } = setup(m.shell, fakeTurn(untilKilled).turn);
    await call("POST", "/api/auto-runs/start", { accounts: [1, 3] });
    await until(() => service.state().runs.filter((r) => r.phase === "building").length === 2);
    const on = await call("PUT", "/api/auto-runs/kill-switch", { on: true });
    expect(on.body.stopped).toHaveLength(2);
    await until(() => service.state().runs.every((r) => r.status === "stopped"));
    expect(service.state().runs[0].reasons?.[0]).toMatch(/kill switch/);
    expect((await call("POST", "/api/auto-runs/start", {})).status).toBe(409);
    expect((await call("PUT", "/api/auto-runs/kill-switch", { on: false })).body.killSwitch).toBe(false);
  });

  it("jobs from before short titles get one in code: the title when it fits, a naming call on the whole note when not (ADR 0065)", async () => {
    const asked: { id: number; note: string }[] = [];
    const { service, db, call } = setup(fakeShell({ numstat }).shell, fakeTurn(writes()).turn, {
      autoDispatch: false,
      nameJob: async (id, note) => {
        asked.push({ id, note });
        if (/never named/.test(note)) return null;
        return db.findings.setShortTitle(id, "Input box stays tall after clearing")?.shortTitle ?? null;
      }
    });
    const dictated = `So the input box, it stays tall after I clear it, on the phone and on the Mac, and I have to reload the page ${"and again ".repeat(20)}to get it back.`;
    const long = (await call("POST", "/api/findings/friction", { note: dictated, route: "/" })).body.finding as { id: number; shortTitle: string };
    const short = (await call("POST", "/api/findings/friction", { note: "Resume takes a scroll", route: "/" })).body.finding as { id: number };
    const failing = (await call("POST", "/api/findings/friction", { note: `This one is never named ${"at all ".repeat(12)}`, route: "/" })).body.finding as { id: number };
    // As the rows were before slice 1: the card shows the note's first words, clipped.
    expect(db.findings.get(long.id)?.shortTitle).toBeNull();
    expect(long.shortTitle).toMatch(/…$/);
    expect(db.findings.noteOf(long.id)).toBe(dictated.replace(/\s+/g, " ").trim());

    const named = await service.nameOldJobs();
    expect(asked.map((a) => a.id).sort()).toEqual([long.id, failing.id].sort());
    // The naming call reads all of what Luka said, not the 120 characters the title kept.
    expect(asked.find((a) => a.id === long.id)?.note).toBe(dictated.replace(/\s+/g, " ").trim());
    expect(db.findings.get(long.id)?.shortTitle).toBe("Input box stays tall after clearing");
    expect(db.findings.get(short.id)?.shortTitle).toBe("Resume takes a scroll");
    expect(db.findings.get(failing.id)?.shortTitle).toBeNull();
    expect(named).toBeGreaterThanOrEqual(2);
    expect(service.state().glance.waiting.map((w) => w.title)).toContain("Input box stays tall after clearing");

    // The next hub start asks only for what is still missing.
    asked.length = 0;
    await service.nameOldJobs();
    expect(asked.map((a) => a.id)).toEqual([failing.id]);
  });

  it("the app has one switch: Pause covers the old kill switch, and Resume lifts both (ADR 0065)", async () => {
    const { service, call } = setup(fakeShell({ numstat }).shell, fakeTurn(writes()).turn, { autoDispatch: false });
    expect(service.state().glance).toMatchObject({ paused: false, pill: { state: "idle" } });
    await call("PUT", "/api/auto-runs/kill-switch", { on: true });
    expect(service.state()).toMatchObject({ killSwitch: true, paused: true, glance: { paused: true, calm: { title: "Paused", button: "resume" }, pill: { state: "paused" } } });
    const resumed = await call("PUT", "/api/auto-runs/pause", { paused: false });
    expect(resumed.status).toBe(200);
    expect(service.state()).toMatchObject({ killSwitch: false, paused: false, glance: { paused: false } });
    await call("PUT", "/api/auto-runs/pause", { paused: true });
    expect(service.state().glance).toMatchObject({ paused: true, calm: { title: "Paused", sub: "3 jobs are waiting", button: "resume" } });
  });

  it("a title no account could write at the hub start is asked for again on Resume and after a run", async () => {
    let free = false;
    let asked = 0;
    const { service, db, call } = setup(fakeShell({ numstat }).shell, fakeTurn(writes()).turn, {
      autoDispatch: false,
      nameJob: async (id) => {
        asked += 1;
        return free ? (db.findings.setShortTitle(id, "Sidebar flickers on return")?.shortTitle ?? null) : null;
      }
    });
    const job = (await call("POST", "/api/findings/friction", { note: `The sidebar flickers ${"again and again ".repeat(6)}`, route: "/" })).body.finding as { id: number };
    await service.start();
    await service.naming;
    expect(asked).toBeGreaterThan(0);
    expect(db.findings.get(job.id)?.shortTitle).toBeNull();
    free = true;
    service.setPaused(false);
    await service.naming;
    expect(db.findings.get(job.id)?.shortTitle).toBe("Sidebar flickers on return");
  });

  it("a single account paused in the old window is named on the card, and Resume lifts it (but not a used-up limit)", async () => {
    const { service, call, db } = setup(fakeShell({ numstat }).shell, fakeTurn(writes()).turn);
    service.runner.ledger.pause(9, 5, "luka");
    service.runner.ledger.pause(1, 3, "luka");
    service.runner.ledger.pause(3, 4, "quota");
    for (const f of db.findings.list({ statuses: ["queued"], limit: 50 })) db.findings.decline(f.id, "", new Date());
    await call("POST", "/api/findings/friction", { note: "The sidebar flickers", route: "/thread" });
    await service.dispatcher.wake("job_added");
    expect(service.state().waiting).toMatchObject({ byLuka: true });
    expect(service.state().glance.calm).toMatchObject({ sub: expect.stringMatching(/^You paused \w+ by hand$/), button: "resume" });
    service.dispatcher.stop();
    await call("PUT", "/api/auto-runs/pause", { paused: false });
    expect([9, 1, 3].map((s) => service.runner.ledger.pauseReason(s))).toEqual([null, null, "quota"]);
  });

  it("validates the cap, pauses and steers", async () => {
    const m = fakeShell({ numstat });
    const { call } = setup(m.shell, fakeTurn(writes()).turn);
    expect((await call("PUT", "/api/auto-runs/cap", { cap: 99 })).status).toBe(400);
    const cap = await call("PUT", "/api/auto-runs/cap", { cap: 5 });
    expect(cap.body.state?.cap).toBe(5);
    expect(cap.body.state?.capSource).toBe("app");
    expect((await call("PUT", "/api/auto-runs/accounts/4/pause", {})).status).toBe(404);
    // A2 is retired (ADR 0053).
    expect((await call("PUT", "/api/auto-runs/accounts/2/pause", {})).status).toBe(404);
    const paused = await call("PUT", "/api/auto-runs/accounts/3/pause", { hours: 2 });
    expect(paused.body.account).toMatchObject({ slot: 3, pauseReason: "luka" });
    const start = await call("POST", "/api/auto-runs/start", { accounts: [3] });
    expect(start.body.skipped).toEqual([expect.stringMatching(/A3 is paused/)]);
    expect((await call("PUT", "/api/auto-runs/accounts/3/pause", { resume: true })).body.account).toMatchObject({ pausedUntil: null });
    expect((await call("POST", "/api/auto-runs/nope/steer", { message: "" })).status).toBe(400);
    expect((await call("POST", "/api/auto-runs/nope/steer", { message: "go" })).status).toBe(404);
    expect((await call("POST", "/api/auto-runs/nope/stop")).status).toBe(404);
  });

  // ---- The job page (ADR 0065, slice 4) ----

  /** Screenshots where the change draws a light box; main has none. */
  const drawnShots = (tree: "base" | "head", o: { routes: string[]; out: string }) => {
    const report = defaultQaShots(tree, undefined, o.routes);
    fs.mkdirSync(o.out, { recursive: true });
    for (const s of report.shots ?? []) {
      const [width, height] = [s.width ?? 390, 800];
      const data = Buffer.alloc(width * height * 3, 20);
      if (tree === "head") for (let y = 400; y < 440; y += 1) data.fill(220, (y * width + 80) * 3, (y * width + 240) * 3);
      fs.writeFileSync(path.join(o.out, s.file as string), encodePng({ width, height, channels: 3, data }));
    }
    return report;
  };

  it("a merged job has its page: the sentence, before and after from the QA kit, Undo, and the rest in Details", async () => {
    const m = fakeShell({ numstat });
    const shell: Shell = async (cmd, args, opts) => {
      const res = await m.shell(cmd, args, opts);
      if (cmd === "node" && args[0] === "ops/qa/shots.mjs") {
        const routes = args.flatMap((a, i) => (args[i - 1] === "--route" ? [a] : []));
        drawnShots(path.basename(opts.cwd) === "base" ? "base" : "head", { routes, out: args[args.indexOf("--out") + 1] });
      }
      return res;
    };
    const { service, app, call } = setup(shell, fakeTurn(writes({ ...goodResult, line: "Resume opens the last thread in one tap." })).turn);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    const id = (start.body.runs as { id: string }[])[0].id;
    await until(() => service.state().runs[0]?.status === "merged");
    const { body } = await call("GET", `/api/auto-runs/${id}`);
    const page = (body.run as { page: AutoRunPage }).page;
    expect(page).toEqual(service.state().runs[0].page);
    expect(page).toMatchObject({ runId: id, jobId: 2, title: "Resume opens the last thread in one tap", by: { mark: "check", word: "Merged" }, actions: [{ id: "undo" }], input: { mode: "follow-up" } });
    expect(page.pictures).toMatchObject({ w: 260, h: 150, where: "on the phone, dark" });
    for (const side of ["before", "after"] as const) {
      const res = await app.request(page.pictures![side]);
      expect([res.status, res.headers.get("content-type")]).toEqual([200, "image/png"]);
      const r = decodePng(Buffer.from(await res.arrayBuffer()))!;
      expect([r.width, r.height, r.data.includes(220)]).toEqual([260, 150, side === "after"]);
    }
    for (const bad of ["other.png", "..%2Frun.png", "before"]) expect((await app.request(`/api/auto-runs/${id}/pictures/${bad}`)).status).toBe(bad === "before" ? 200 : 404);
    expect((await call("GET", "/api/auto-runs/nope")).status).toBe(404);
  });

  it("Fix in a thread: the text to start from, then the thread has the job and the card lets go of it", async () => {
    const said = { outcome: "protected", paths: ["apps/server/src/autoRun/runner.ts"], body: "The run is marked stopped before the push is read.", notice: "The fix is in the runner." };
    const { service, db, call } = setup(fakeShell({ numstat }).shell, fakeTurn(writes(said, null)).turn);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    const { id, threadId } = (start.body.runs as { id: string; threadId: string }[])[0];
    await until(() => service.state().runs[0]?.status === "held");
    expect(service.state().glance.needsYou).toMatchObject([{ jobId: 2, runId: id, action: "fix" }]);
    const draft = await call("GET", `/api/auto-runs/${id}/fix`);
    expect(draft.body).toMatchObject({ workspaceId: "hub", draft: expect.stringContaining("The run is marked stopped before the push is read.") });
    expect(draft.body.threadId).toBeUndefined();
    const thread = db.createThread({ workspaceId: "hub", title: "Fix it", agent: "claude" });
    // The run's own thread can't carry it, and an unknown one can't either.
    expect((await call("POST", `/api/auto-runs/${id}/fix`, { threadId })).status).toBe(400);
    expect((await call("POST", `/api/auto-runs/${id}/fix`, { threadId: "nope" })).status).toBe(400);
    expect((await call("POST", `/api/auto-runs/${id}/fix`, { threadId: thread.id })).status).toBe(200);
    const state = service.state();
    expect(state.glance.needsYou).toEqual([]);
    expect(state.glance.pill.state).not.toBe("needs-you");
    expect(state.glance.days[0].jobs).toMatchObject([{ word: "In a thread" }]);
    expect(state.runs[0].page).toMatchObject({ by: { word: "In a thread" }, actions: [{ id: "open-thread", threadId: thread.id }] });
    expect((await call("GET", `/api/auto-runs/${id}/fix`)).body.threadId).toBe(thread.id);
    db.deleteThread(thread.id);
    expect((await call("GET", `/api/auto-runs/${id}/fix`)).body.threadId).toBeUndefined();
  });

  it("more detail queues the job again, and a note on a finished job becomes a new one that follows it", async () => {
    const cant = { outcome: "cant-reproduce", body: "Opened it ten times.", notice: "Could not make it happen." };
    const agent = fakeTurn((input, n) => writes(n === 1 ? goodResult : cant)(input));
    const { service, db, call } = setup(fakeShell({ numstat }).shell, agent.turn);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    const id = (start.body.runs as { id: string }[])[0].id;
    await until(() => service.state().runs[0]?.status === "merged");
    // "Make it bigger" on a merged job: a new job, with the fix it follows.
    const follow = await call("POST", "/api/findings/friction", { note: "make it bigger", route: "/?thread=x", follows: id });
    expect(follow.status).toBe(201);
    const next = (follow.body.finding as { id: number; route: string }).id;
    expect(db.findings.get(next)).toMatchObject({ route: "/", status: "queued" });
    expect(db.findings.observations(next, 1)[0].evidence).toMatch(/Follow-up to a finished job: "Resume from the brief", merged as feedc0de/);
    // Detail: needs words on an open job, none on "Still happens".
    expect((await call("POST", "/api/findings/1/detail", {})).status).toBe(400);
    expect((await call("POST", "/api/findings/999/detail", { text: "x" })).status).toBe(404);
    const more = await call("POST", "/api/findings/1/detail", { text: "only on the phone" });
    expect(more.body.finding).toMatchObject({ status: "queued" });
    const again = await call("POST", "/api/findings/2/detail", { runId: id });
    expect(again.body.finding).toMatchObject({ status: "queued" });
    expect(db.findings.observations(2, 5).map((o) => o.evidence).join("\n")).toContain("Luka: It still happens.");
  });

  it("merge and close answer plainly when nothing waits", async () => {
    const { call } = setup(fakeShell({ numstat }).shell, fakeTurn(writes()).turn);
    for (const what of ["merge", "close"]) expect((await call("POST", `/api/auto-runs/nope/${what}`)).status).toBe(404);
    expect((await call("POST", "/api/auto-runs/nope/fix", {})).status).toBe(400);
  });

  it("serves a run's screenshots, phone first, and nothing outside its shots folder (ADR 0028)", async () => {
    const m = fakeShell({ numstat });
    const { service, app, call } = setup(m.shell, fakeTurn(writes()).turn);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    const id = (start.body.runs as { id: string }[])[0].id;
    await until(() => service.state().runs[0]?.status === "merged");
    const shots = path.join(service.runner.autoRunDir, "runs", id, "shots");
    fs.mkdirSync(shots, { recursive: true });
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    for (const f of ["home-1440-light.png", "home-390-dark.png", "home-390-light.png", "notes.txt"]) fs.writeFileSync(path.join(shots, f), png);
    fs.writeFileSync(path.join(service.runner.autoRunDir, "secret.png"), png);
    fs.symlinkSync(path.join(service.runner.autoRunDir, "secret.png"), path.join(shots, "link.png"));
    expect(service.state().runs[0].shots?.map((s) => s.file)).toEqual(["home-390-dark.png", "home-390-light.png", "home-1440-light.png", "link.png"]);
    const ok = await app.request(`/api/auto-runs/${id}/shots/home-390-dark.png`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    for (const bad of ["notes.txt", "..%2Fsecret.png", "link.png", "missing.png"]) {
      expect((await app.request(`/api/auto-runs/${id}/shots/${bad}`)).status).toBe(404);
    }
    expect((await app.request(`/api/auto-runs/nope/shots/home-390-dark.png`)).status).toBe(404);
  });

  it("titles the thread at a word boundary and shows a repair turn in it", async () => {
    let rebased = false;
    let attempts = 0;
    const m = fakeShell({
      numstat,
      on: (cmd, args) => {
        if (cmd !== "git") return undefined;
        if (args[0] === "merge-base" && args[1] === "--is-ancestor") return { code: rebased ? 0 : 1 };
        if (args.includes("rebase") && !args.includes("--abort")) return { code: 1 };
        if (args[0] === "diff" && args.includes("--diff-filter=U")) return { code: 0, stdout: "apps/web/src/App.tsx\n" };
        return undefined;
      }
    });
    const topic = "On the phone: unclip 320 px headers and review sheets, and bring verdict, diff, and resume controls up to 44 pt touch targets";
    const agent = fakeTurn((input) => {
      attempts += 1;
      if (attempts === 2) rebased = true;
      const [runDir] = input.addDirs;
      fs.writeFileSync(path.join(runDir, "claim.txt"), `${topic}\nToday, when I review on a phone, I pan. After this change, I can read.\n`);
      fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify({ type: "fix", slug: "phone-targets", title: "Phone targets", body: "b", notice: "n" }));
      fs.writeFileSync(path.join(runDir, "proof.json"), JSON.stringify(goodProof));
      return {};
    });
    const { service, db, call } = setup(m.shell, agent.turn);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    const threadId = (start.body.runs as { threadId: string }[])[0].threadId;
    await until(() => service.state().runs[0]?.status === "merged");
    const title = db.getThread(threadId)!.title;
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title.endsWith("…")).toBe(true);
    expect(topic.startsWith(title.slice(0, -1))).toBe(true);
    const kinds = db.listMessages(threadId).map((msg) => (msg.metadata as { autoRun?: { kind: string } })?.autoRun?.kind);
    expect(kinds).toEqual(["brief", "turn", "repair", "turn", "receipt"]);
    const receipt = db.listMessages(threadId).at(-1)!.content;
    expect(receipt).toMatch(/Repaired once: Resolving conflicts with main in App\.tsx/);
    expect(service.state().runs[0].repairs?.[0].endedAt).toBeDefined();
  });

  it("streams state snapshots over SSE", async () => {
    const m = fakeShell({ numstat });
    const { app } = setup(m.shell, fakeTurn(writes()).turn);
    const ctrl = new AbortController();
    const res = await app.request("/api/auto-runs/stream", { signal: ctrl.signal });
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    expect(text).toMatch(/^event: state\ndata: \{"enabled":true/);
    ctrl.abort();
    await reader.cancel();
  });

  it("joins merge, revert, exposures, attention and day-14 verdict onto one finding and feeds retro without editing rules", async () => {
    let reverting = false;
    const m = fakeShell({
      numstat,
      on: (cmd, args) => {
        if (!reverting || cmd !== "gh") return undefined;
        if (args[1] === "create") return { code: 0, stdout: "https://github.com/kljajic-luka/luka-hub/pull/9\n" };
        if (args[1] === "view" && args.includes("--jq")) return { code: 0, stdout: "MERGED\trevc0de\n" };
        if (args[1] === "view") return { code: 0, stdout: JSON.stringify(pr({ number: 9, labels: [{ name: "auto-run" }] })) };
        return undefined;
      }
    });
    const { service, db, call } = setup(m.shell, fakeTurn(writes()).turn);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    const runId = (start.body.runs as { id: string }[])[0].id;
    await until(() => service.state().runs[0]?.status === "merged");
    const mergedRun = service.state().runs[0];
    const findingId = mergedRun.finding!.id;

    // Record exposure + active attention + receipt verdict.
    expect((await call("POST", "/api/findings/exposure", { route: "/thread", surface: "thread" })).status).toBe(200);
    expect((await call("POST", `/api/auto-runs/${runId}/attention`, { activeMs: 45_000 })).status).toBe(200);
    const rated = await call("POST", `/api/findings/${findingId}/verdict`, {
      runId,
      verdict: "kept_noticed",
      via: "receipt",
      activeMs: 15_000
    });
    expect(rated.status).toBe(200);
    expect(rated.body.outcome).toMatchObject({ verdict: "kept_noticed", verdictVia: "receipt", activeOwnerMs: 60_000 });

    // Join revert onto the same finding and verify retro candidate is queued without modifying repo files.
    reverting = true;
    const rev = await call("POST", `/api/auto-runs/${runId}/revert`, { activeMs: 30_000 });
    expect(rev.status).toBe(202);
    await until(() => service.state().runs[0]?.revert?.status === "merged");

    const detail = await call("GET", `/api/findings/${findingId}`);
    expect(detail.status).toBe(200);
    expect((detail.body.outcomes as { stage: string; activeOwnerMs: number; revertStatus: string }[])[0]).toMatchObject({
      stage: "reverted",
      activeOwnerMs: 90_000,
      revertStatus: "merged"
    });
    expect((detail.body.events as { stage: string }[]).map((e) => e.stage)).toEqual(
      expect.arrayContaining(["selected", "proved", "reviewed", "merged", "reverted"])
    );
    const reviewItems = db.listReviewItems({ workspaceId: "hub", status: "pending" });
    expect(reviewItems.some((item) => item.kind === "lesson" && item.payload.source === "retro" && item.payload.findingId === findingId)).toBe(true);
    const cohort = await call("GET", "/api/auto-runs/outcomes");
    expect(cohort.status).toBe(200);
    expect((cohort.body as { summary: { k14: { revertedOrDisliked: number }; costs: { activeOwnerMinutes: number } } }).summary).toMatchObject({
      k14: { revertedOrDisliked: 1 },
      costs: { activeOwnerMinutes: 1.5 }
    });
  });

  it("gives the pre-merge Claude reviewer read-only repo tools instead of sideQuestion", async () => {
    const m = fakeShell({ numstat });
    const captured: Record<string, unknown>[] = [];
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-rev-tools-"));
    fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
    const stateDir = path.join(repoDir, ".hub");
    for (const n of [1, 3]) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
    fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { "1": "a1@example.com", "3": "a3@example.com" } }));
    const db = new HubDatabase(path.join(repoDir, "hub.db"));
    seedFindings(1, db.findings);
    const service = new AutoRunService({
      repoDir,
      stateDir,
      agyBin: "agy",
      db,
      runs: new RunManager(),
      shell: m.shell,
      agentTurn: fakeTurn(writes()).turn,
      ciPollMs: 5,
      changeThrottleMs: 0,
      qaSweep: false,
      ensureWorkspace: () => db.upsertWorkspace({ id: "hub", name: "Luka Hub", path: repoDir, kind: "repo" }),
      resolveGitIdentity: async () => ({ name: "Luka", email: "luka@example.com" }),
      claudeReviewAdapter: () =>
        ({
          stub: false,
          available: async () => true,
          send: async (req: Record<string, unknown>) => {
            captured.push(req);
            return { agent: "claude", text: approveJson(manifestPaths(String(req.prompt))) };
          }
        }) as never
    });
    cleanups.push(() => {
      db.close();
      fs.rmSync(repoDir, { recursive: true, force: true });
    });
    const run = await service.runner.runOne(1, "");
    expect(run.status).toBe("merged");
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({ executionMode: "ask", personaTools: ["read"] });
    expect(captured[0].sideQuestion).toBeUndefined();
  });

  it("cleans up an empty no-change worktree and clears thread worktreePath on finish and recover", async () => {
    const m = fakeShell({
      numstat: "",
      on: (cmd, args) => {
        if (cmd === "git" && args[0] === "rev-list" && args.includes("--count")) return { code: 0, stdout: "0\n" };
        if (cmd === "git" && args[0] === "status" && args.includes("--porcelain")) return { code: 0, stdout: "" };
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view" && args[2]?.endsWith("/pull/40")) return { code: 0, stdout: "MERGED\tfeedc0de\n" };
        return undefined;
      }
    });
    const { service, db, call, pushes } = setup(m.shell, fakeTurn(writes({ outcome: "cant-reproduce", body: "Opened it ten times; it never happened.", notice: "Already fixed." }, null)).turn);
    const start = await call("POST", "/api/auto-runs/start", { accounts: [1] });
    expect(start.status).toBe(202);
    await until(() => pushes.length === 1);

    const run = service.state().runs[0];
    expect(run).toMatchObject({ status: "held", end: { kind: "second-opinion" }, hasWorktree: false, canDiscard: false });
    expect(service.runner.ledger.get(run.id)?.worktree).toBeUndefined();
    expect(db.getThread(run.threadId!)?.worktreePath).toBeNull();

    // Also test start() clearing worktreePath when settleReadyRuns() settles an open PR on restart.
    const wt = path.join(service.runner.autoRunDir, "worktrees", "a1-20261213-ready0");
    fs.mkdirSync(wt, { recursive: true });
    const ws = db.upsertWorkspace({ id: "hub", name: "Luka Hub", path: service.runner.autoRunDir, kind: "repo" });
    const readyThread = db.createThread({ workspaceId: ws.id, title: "Ready run", activeAgent: "antigravity", mode: "edit", worktreePath: wt, worktreeBranch: "auto/a1-20261213-ready0", autoRunId: "a1-20261213-ready0" });
    service.runner.ledger.start({ id: "a1-20261213-ready0", slot: 1 });
    service.runner.ledger.update("a1-20261213-ready0", { status: "ready", prUrl: "https://github.com/kljajic-luka/luka-hub/pull/40", branch: "fix/ready0", worktree: wt, threadId: readyThread.id });
    await service.start();
    expect(db.getThread(readyThread.id)?.worktreePath).toBeNull();
  });

  it("shows cached Antigravity quota in state().accounts before the first Start", () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-agy-cache-"));
    fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
    const stateDir = path.join(repoDir, ".hub");
    for (const n of [1, 3]) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
    fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { "1": "a1@example.com", "3": "a3@example.com" } }));
    const db = new HubDatabase(path.join(repoDir, "hub.db"));
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const service = new AutoRunService({
      repoDir,
      stateDir,
      agyBin: "agy",
      db,
      runs: new RunManager(),
      shell: fakeShell({ numstat }).shell,
      qaSweep: false,
      accounts: {
        claudeQuotaSnapshot: () => null,
        codexQuotaSnapshot: () => null,
        agyQuotaSnapshot: (slot: number) =>
          slot === 1
            ? { at: "2026-12-13T20:00:00Z", groups: [{ name: "Gemini Models", models: ["Gemini 4 Hydrogen"], windows: [{ window: "5h", usedFraction: 0.25, resetsAt: future }] }] }
            : null
      } as never,
      ensureWorkspace: () => null,
      resolveGitIdentity: async () => ({ name: "Luka", email: "luka@example.com" })
    });
    cleanups.push(() => {
      db.close();
      fs.rmSync(repoDir, { recursive: true, force: true });
    });
    const a1 = service.state().accounts.find((a) => a.slot === 1);
    expect(a1?.quota).toMatchObject({ headroomPercent: 75, limiting: "5h", belowMinimum: false });
  });
});
