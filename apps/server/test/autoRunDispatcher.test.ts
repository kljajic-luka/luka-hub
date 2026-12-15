import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentTurnInput, AgentTurnResult } from "../src/autoRun/agentTurn.js";
import { CLAUDE_SLOT, CODEX_SLOT, laneEngine } from "../src/autoRun/lanes.js";
import { DEFAULT_DAILY_CAP } from "../src/autoRun/ledger.js";
import { isTransientGitHubError } from "../src/autoRun/runner.js";
import { registerAutoRunRoutes, registerFindingRoutes } from "../src/modules/autoRun/index.js";
import { AutoRunService, type AutoRunState } from "../src/autoRun/service.js";
import { HubDatabase } from "../src/db.js";
import { RunManager } from "../src/runs.js";
import type { PushMessage } from "../src/watch/push.js";
import {
  approveJson,
  claudeLane,
  coverageJson,
  fakeShell,
  goodProof,
  isCoveragePrompt,
  manifestPaths,
  seedFindings,
  until,
  untilKilled,
  writes,
  type FakeShellOptions
} from "./helpers/autoRunFakes.js";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn();
});

const numstat = "12\t3\tapps/web/src/App.tsx\n";
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const testOnly = `20\t0\t${goodProof.files[0]}\n`;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface EnvOptions {
  shell?: FakeShellOptions["on"];
  ci?: "passed" | "failed";
  ciPollMs?: number;
  agySlots?: number[];
  agyTurn?: (input: AgentTurnInput, n: number) => Promise<Partial<AgentTurnResult>> | Partial<AgentTurnResult>;
  claudeTurn?: (input: AgentTurnInput, n: number) => Promise<Partial<AgentTurnResult>> | Partial<AgentTurnResult>;
  codexTurn?: (input: AgentTurnInput, n: number) => Promise<Partial<AgentTurnResult>> | Partial<AgentTurnResult>;
  claudeConfigured?: boolean;
  codexConfigured?: boolean;
  claudeLeft?: number;
  claudeResetsAt?: string;
  reviewReply?: (req: Record<string, unknown>) => { text?: string; error?: string; usage?: { status: string; code: string; label: string } };
  initialFindings?: number;
  cap?: number;
  githubBackoffMs?: number[];
  githubRetryDelaysMs?: number[];
  now?: () => Date;
}

function createDispatchEnv(opts: EnvOptions = {}) {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-disp-"));
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  const agySlots = opts.agySlots ?? [1];
  fs.mkdirSync(stateDir, { recursive: true });
  for (const n of agySlots) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
  const emails = Object.fromEntries(agySlots.map((n) => [String(n), `a${n}@example.com`]));
  fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails }));
  const db = new HubDatabase(path.join(repoDir, "hub.db"));
  if (opts.initialFindings) seedFindings(opts.initialFindings, db.findings);
  const runs = new RunManager();
  const pushes: PushMessage[] = [];
  const agyInputs: AgentTurnInput[] = [];
  const claudeInputs: AgentTurnInput[] = [];
  const codexInputs: AgentTurnInput[] = [];
  const reviewReqs: Record<string, unknown>[] = [];

  const mkTurn = (list: AgentTurnInput[], script?: (input: AgentTurnInput, n: number) => Promise<Partial<AgentTurnResult>> | Partial<AgentTurnResult>) => {
    return async (input: AgentTurnInput): Promise<AgentTurnResult> => {
      list.push(input);
      input.onProcess?.(999_999);
      const res = script ? await script(input, list.length) : writes()(input);
      input.onProcess?.(null);
      return { errors: [], aborted: false, timedOut: false, finalText: "Done.", conversationId: `conv-${list.length}`, ...res };
    };
  };

  let prSeq = 0;
  const mergedPrs = new Set<string>();
  const fsOn: NonNullable<FakeShellOptions["on"]> = (cmd, args, sOpts) => {
    if (cmd === "git" && args[0] === "worktree" && args[1] === "add") {
      const wt = args[args.length - 2];
      fs.mkdirSync(wt, { recursive: true });
      fs.writeFileSync(path.join(wt, ".git"), "gitdir: ../.git\n");
    }
    if (cmd === "git" && args[0] === "worktree" && args[1] === "remove") {
      const wt = args[args.length - 1];
      fs.rmSync(wt, { recursive: true, force: true });
    }
    const custom = opts.shell?.(cmd, args, sOpts);
    if (custom) return custom;
    if (cmd === "gh") {
      if (args[0] === "pr" && args[1] === "create") {
        prSeq += 1;
        return { code: 0, stdout: `https://github.com/kljajic-luka/luka-hub/pull/${prSeq}\n` };
      }
      if (args[0] === "pr" && args[1] === "merge") {
        mergedPrs.add(args[2] ?? "");
        return { code: 0, stdout: "" };
      }
      if (args[0] === "pr" && args[1] === "view" && args.includes("--jq")) {
        const isMerged = mergedPrs.has(args[2] ?? "");
        return { code: 0, stdout: isMerged ? "MERGED\tfeedc0de\n" : "OPEN\t\n" };
      }
      if (args[0] === "pr" && args[1] === "view") {
        const url = args[2] ?? "";
        const num = Number(/\d+$/.exec(url)?.[0] ?? 7);
        const isMerged = mergedPrs.has(url);
        return {
          code: 0,
          stdout: JSON.stringify({
            number: num,
            state: isMerged ? "MERGED" : "OPEN",
            isDraft: false,
            baseRefName: "main",
            headRefOid: "abc",
            mergeable: "MERGEABLE",
            labels: [{ name: "auto-run" }],
            files: [{ path: "apps/web/src/App.tsx", additions: 1, deletions: 1 }],
            statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: opts.ci === "failed" ? "FAILURE" : "SUCCESS" }]
          })
        };
      }
    }
    return undefined;
  };

  const m = fakeShell({ numstat, ci: opts.ci ?? "passed", on: fsOn });
  const activeServices: AutoRunService[] = [];

  const makeService = () => {
    const claudeQuota =
      opts.claudeLeft !== undefined
        ? () => ({
            observedAt: new Date().toISOString(),
            windows: [{ window: "5h" as const, usedFraction: 1 - opts.claudeLeft!, resetsAt: opts.claudeResetsAt ?? inHours(2) }]
          })
        : () => ({ observedAt: new Date().toISOString(), windows: [{ window: "5h" as const, usedFraction: 0.1, resetsAt: inHours(3) }] });

    const service = new AutoRunService({
      repoDir,
      stateDir,
      agyBin: "agy",
      db,
      runs,
      shell: m.shell,
      agentTurn: mkTurn(agyInputs, opts.agyTurn),
      ciPollMs: opts.ciPollMs ?? 5,
      changeThrottleMs: 0,
      qaSweep: false,
      now: opts.now,
      githubBackoffMs: opts.githubBackoffMs ?? [40, 80, 160],
      githubRetryDelaysMs: opts.githubRetryDelaysMs ?? [5, 10],
      defaultCap: opts.cap,
      accounts: {
        claudeQuotaSnapshot: claudeQuota,
        codexQuotaSnapshot: () => ({ observedAt: new Date().toISOString(), windows: [{ window: "5h" as const, usedFraction: 0.1, resetsAt: inHours(3) }] }),
        agyQuotaSnapshot: () => null,
        claudeFiveHourLeft: () => ({ left: opts.claudeLeft ?? 0.9, resetsAt: opts.claudeResetsAt ?? inHours(2) }),
        recordSeatReading: () => undefined
      } as never,
      ...(opts.claudeConfigured === false
        ? {}
        : {
            claudeLane: claudeLane(mkTurn(claudeInputs, opts.claudeTurn), {
              configured: () => true,
              available: async () => true,
              signedIn: async () => true
            })
          }),
      ...(opts.codexConfigured
        ? {
            codexLane: {
              configured: () => true,
              available: async () => true,
              signedIn: async () => true,
              turn: mkTurn(codexInputs, opts.codexTurn)
            }
          }
        : {}),
      push: { send: async (msg: PushMessage) => void pushes.push(msg) } as never,
      ensureWorkspace: () => db.upsertWorkspace({ id: "hub", name: "Luka Hub", path: repoDir, kind: "repo" }),
      resolveGitIdentity: async () => ({ name: "Luka", email: "luka@example.com" }),
      claudeReviewAdapter: () =>
        ({
          stub: false,
          available: async () => true,
          send: async (req: Record<string, unknown>) => {
            reviewReqs.push(req);
            if (opts.reviewReply) return { agent: "claude", ...opts.reviewReply(req) };
            const p = String(req.prompt ?? "");
            return { agent: "claude", text: isCoveragePrompt(p) ? coverageJson() : approveJson(manifestPaths(p)) };
          }
        }) as never
    });
    activeServices.push(service);
    return service;
  };

  const service = makeService();
  const app = new Hono();
  registerAutoRunRoutes(app, service, { heartbeatMs: 1000 });
  registerFindingRoutes(app, db, service);

  const call = async (method: string, url: string, body?: object) => {
    const res = await app.request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { state?: AutoRunState } };
  };

  cleanups.push(async () => {
    for (const s of activeServices) await s.shutdown(500);
    db.close();
    fs.rmSync(repoDir, { recursive: true, force: true });
  });

  return { repoDir, stateDir, db, m, service, makeService, app, call, pushes, agyInputs, claudeInputs, codexInputs, reviewReqs };
}

describe("self-starting auto-run dispatcher (ADR 0065 slice 2)", () => {
  it("starts a job automatically when added and never double-starts on simultaneous wakes", async () => {
    const env = createDispatchEnv();
    await env.service.start();

    const add = await env.call("POST", "/api/findings/friction", { note: "Composer loses draft on reload", route: "/thread" });
    expect(add.status).toBe(201);
    const id = (add.body.finding as { id: number }).id;

    // Hammer the dispatcher with 10 simultaneous wakes while the first run claims/runs.
    await Promise.all(Array.from({ length: 10 }, () => env.service.dispatcher.wake("job_added")));
    await env.service.dispatcher.idle();

    expect(env.service.runner.ledger.runs()).toHaveLength(1);
    expect(env.service.runner.ledger.runs()[0]).toMatchObject({ status: "merged", slot: CLAUDE_SLOT });
    expect(env.db.findings.get(id)).toMatchObject({ status: "resolved", end: "merged" });
  });

  it("obeys per-job picks (including Opus reviewed by Sonnet, Codex with switch off, and Row 11 wait without swap)", async () => {
    const env = createDispatchEnv({ codexConfigured: true, agySlots: [1] });
    await env.service.start();

    // 1. Pick Claude Opus High: runs on Opus High, reviewed by Sonnet (never Opus!).
    const p1 = await env.call("POST", "/api/findings/friction", {
      note: "Thread list jumps when switching workspaces",
      route: "/thread",
      pick: { agent: "claude", model: "opus", effort: "high" }
    });
    expect(p1.status).toBe(201);
    await env.service.dispatcher.idle();
    expect(env.claudeInputs).toHaveLength(1);
    expect(env.claudeInputs[0]).toMatchObject({ model: "opus", effort: "high" });
    expect(env.reviewReqs[0]).toMatchObject({ model: "sonnet" });

    // 2. Pick Codex even when codexSeat switch is OFF; meanwhile Auto job never touches Codex.
    expect(env.service.runner.codexSeat()).toEqual({ available: true, on: false });
    await env.call("POST", "/api/findings/friction", {
      note: "Codex picked fix for parser boundary",
      route: "/",
      pick: { agent: "codex" }
    });
    await env.service.dispatcher.idle();
    expect(env.codexInputs).toHaveLength(1);
    expect(env.service.runner.ledger.runs().at(-1)).toMatchObject({ slot: CODEX_SLOT, status: "merged", model: laneEngine(CODEX_SLOT).model });

    // 3. Pick Antigravity specifically when A1 is paused: waits for Gemini instead of swapping to Claude (Row 11).
    env.service.runner.ledger.pause(1, 2, "luka");
    const p3 = await env.call("POST", "/api/findings/friction", {
      note: "Sticky header overlaps mobile drawer on Gemini check",
      route: "/thread",
      pick: { agent: "antigravity" }
    });
    expect(p3.status).toBe(201);
    await env.service.dispatcher.idle();
    expect(env.claudeInputs).toHaveLength(1);
    expect(env.agyInputs).toHaveLength(0);
    expect(env.service.state().waiting).toMatchObject({ kind: "picked-wait", agent: "Gemini", sentence: expect.stringMatching(/^Waits for Gemini until /) });
  });

  it("sends unproven claims to a different engine family for a second opinion (Rows 3 & 4)", async () => {
    const env = createDispatchEnv({
      agySlots: [1],
      claudeTurn: (input) => {
        writes({ outcome: "cant-reproduce", body: "Claude could not reproduce it.", notice: "Could not make it happen." }, null)(input);
        return {};
      },
      agyTurn: (input) => {
        writes({ outcome: "cant-reproduce", body: "Gemini also could not reproduce it.", notice: "Still could not make it happen." }, null)(input);
        return {};
      }
    });
    await env.service.start();

    const added = await env.call("POST", "/api/findings/friction", { note: "Rare sidebar flicker after switching spaces", route: "/" });
    const id = (added.body.finding as { id: number }).id;
    await env.service.dispatcher.idle();

    const runs = env.service.runner.ledger.runs();
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ slot: CLAUDE_SLOT, end: { kind: "second-opinion" } });
    expect(runs[1]).toMatchObject({ slot: 1, end: { kind: "cant-reproduce", sentence: "Two agents couldn't make it happen." } });
    expect(env.agyInputs[0].prompt).toContain("Earlier tries on this finding");
    expect(env.db.findings.get(id)).toMatchObject({ status: "needs-luka", end: "cant-reproduce", attempts: 2 });
  });

  it("waits for the reviewer's reset instead of starting the same job again at once (Row 10)", async () => {
    const reset = inHours(2);
    const env = createDispatchEnv({
      claudeConfigured: false,
      agySlots: [1],
      claudeResetsAt: reset,
      agyTurn: (input) => {
        writes({ outcome: "already-fixed", fixedBy: "1234abc", body: "It was fixed before.", notice: "Already fixed." })(input);
        return {};
      },
      shell: (cmd, args) => {
        if (cmd !== "git") return undefined;
        const last = args[args.length - 1];
        if (args[0] === "diff" && args.includes("--numstat")) return { code: 0, stdout: testOnly };
        if (args[0] === "rev-parse" && args.includes("--verify") && last === "1234abc^{commit}") return { code: 0, stdout: "1234abcdef0\n" };
        if (args[0] === "rev-parse" && args.includes("--verify") && last === "1234abcdef0^") return { code: 0, stdout: "parent0\n" };
        return undefined;
      },
      reviewReply: () => ({ error: "You've hit your 5-hour limit", usage: { status: "rate_limited", code: "quota_exceeded", label: "Limit" } })
    });
    await env.service.start();

    const added = await env.call("POST", "/api/findings/friction", { note: "Resume is below the fold", route: "/" });
    const id = (added.body.finding as { id: number }).id;
    await env.service.dispatcher.idle();
    await env.service.dispatcher.wake("timer");
    await env.service.dispatcher.idle();

    const runs = env.service.runner.ledger.runs();
    expect(runs).toHaveLength(1);
    expect(runs[0].end).toMatchObject({ kind: "waiting-usage", until: reset, waitsFor: "review" });
    expect(env.db.findings.get(id)).toMatchObject({ status: "queued", attempts: 0 });
    expect(env.service.dispatcher.waiting()).toMatchObject({ kind: "usage", until: reset, agent: "Claude" });

    // Luka asking for another try is his call: it starts at once.
    await env.call("POST", `/api/findings/${id}/requeue`);
    await env.service.dispatcher.idle();
    expect(env.service.runner.ledger.runs()).toHaveLength(2);
  });

  it("lets running jobs finish under Pause while blocking new starts until resumed (Decision 12)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const env = createDispatchEnv({
      claudeConfigured: false,
      agySlots: [1],
      agyTurn: async (input, n) => {
        if (n === 1) await gate;
        return writes()(input);
      }
    });
    await env.service.start();

    await env.call("POST", "/api/findings/friction", { note: "First job running before pause", route: "/" });
    await until(() => env.service.runner.ledger.runs().some((r) => r.status === "running"));

    const paused = await env.call("PUT", "/api/auto-runs/pause", { paused: true });
    expect(paused.status).toBe(200);
    expect(paused.body.paused).toBe(true);
    expect(paused.body.state?.waiting).toMatchObject({ kind: "paused", sentence: "Paused" });

    // Add second job while paused.
    const second = await env.call("POST", "/api/findings/friction", { note: "Second job added while paused", route: "/thread" });
    const id2 = (second.body.finding as { id: number }).id;

    // Release first job: it merges cleanly, while second stays queued.
    release();
    await env.service.dispatcher.idle();
    expect(env.service.runner.ledger.runs()).toHaveLength(1);
    expect(env.service.runner.ledger.runs()[0].status).toBe("merged");
    expect(env.db.findings.get(id2)?.status).toBe("queued");

    // Lift pause: second job self-starts and merges!
    const lifted = await env.call("PUT", "/api/auto-runs/pause", { paused: false });
    expect(lifted.body.paused).toBe(false);
    await env.service.dispatcher.idle();
    expect(env.service.runner.ledger.runs()).toHaveLength(2);
    expect(env.db.findings.get(id2)).toMatchObject({ status: "resolved", end: "merged" });
  });

  it("continues interrupted runs automatically after a hub restart without counting a try (Row 13)", async () => {
    const env = createDispatchEnv({ claudeConfigured: false, agySlots: [1] });
    const added = await env.call("POST", "/api/findings/friction", { note: "Restart recovery resumes cleanly", route: "/" });
    const id = (added.body.finding as { id: number }).id;

    // Simulate a prior run that crashed mid-flight on the ledger + finding claim.
    const claimed = env.db.findings.claim("a1-20261213-crash1", 1, new Date());
    expect(claimed?.id).toBe(id);
    expect(env.db.findings.get(id)?.attempts).toBe(1);
    env.service.runner.ledger.start({
      id: "a1-20261213-crash1",
      slot: 1,
      finding: { id, fence: claimed!.claim.fence, title: claimed!.title }
    });

    await env.service.start();
    await env.service.dispatcher.idle();

    const runs = env.service.runner.ledger.runs();
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ id: "a1-20261213-crash1", end: { kind: "interrupted" } });
    expect(runs[1]).toMatchObject({ slot: 1, status: "merged", end: { kind: "merged" } });
    expect(env.db.findings.get(id)).toMatchObject({ status: "resolved", attempts: 1 });
  });

  it("enforces daily cap 12 ('Starts tomorrow'), sign-in wait (Row 12), duplicate join (Row 21), and QA approval gate (Decision 13)", async () => {
    expect(DEFAULT_DAILY_CAP).toBe(12);

    // 1. Daily cap 12 -> 13th job waits for tomorrow (Row 20).
    const capEnv = createDispatchEnv({ claudeConfigured: false, agySlots: [1] });
    for (let i = 0; i < 12; i += 1) {
      capEnv.service.runner.ledger.start({ id: `a1-cap-${i}`, slot: 1 });
      capEnv.service.runner.ledger.update(`a1-cap-${i}`, { status: "merged" });
    }
    await capEnv.service.start();
    await capEnv.call("POST", "/api/findings/friction", { note: "Thirteenth run waits for tomorrow", route: "/" });
    await capEnv.service.dispatcher.idle();
    expect(capEnv.service.runner.ledger.runs()).toHaveLength(12);
    expect(capEnv.service.state().waiting).toMatchObject({ kind: "cap", sentence: "Starts tomorrow" });

    // 2. Duplicate joining (Row 21) + QA separation (Decision 13) + nobody signed in (Row 12).
    const emptyAuth = createDispatchEnv({ claudeConfigured: false, agySlots: [] });
    await emptyAuth.service.start();
    const q1 = await emptyAuth.call("POST", "/api/findings/friction", { note: "Modal backdrop stays dark on iPhone after closing sheet", route: "/" });
    const q2 = await emptyAuth.call("POST", "/api/findings/friction", { note: "Modal backdrop stays dark on iPhone after closing sheet", route: "/thread" });
    const q3 = await emptyAuth.call("POST", "/api/findings/friction", { note: "modal backdrop stays dark on iphone after closing the sheet", route: "/" });
    expect(q1.status).toBe(201);
    expect(q2.body).toMatchObject({ created: false, joined: true, message: "Already working on it" });
    expect(q3.body).toMatchObject({ created: false, joined: true, message: "Already working on it" });
    expect((q3.body.finding as { frequency: number }).frequency).toBe(3);

    await emptyAuth.service.dispatcher.idle();
    expect(emptyAuth.service.state().waiting).toMatchObject({ kind: "sign-in", sentence: "Sign in to start runs" });

    // QA-kit findings do NOT auto-start on an active hub until approved.
    const qaEnv = createDispatchEnv({ claudeConfigured: false, agySlots: [1] });
    await qaEnv.service.start();
    const qaObs = qaEnv.db.findings.observe(
      {
        source: "qa-kit",
        journey: "/",
        action: "overflow on mobile",
        stateClass: "phone",
        invariant: "no-horizontal-overflow",
        title: "Horizontal overflow on / at 390px",
        route: "/",
        evidence: "scrollWidth 410 > 390",
        proofKind: "browser",
        impact: 3,
        confidence: 5,
        effort: 2
      },
      new Date()
    );
    expect(qaObs.finding.autoStart).toBe(false);
    qaEnv.service.findingsChanged();
    await new Promise((r) => setTimeout(r, 30));
    await qaEnv.service.dispatcher.idle();
    expect(qaEnv.service.runner.ledger.runs()).toHaveLength(0);
    expect(qaEnv.service.state().findings.qaFound).toHaveLength(1);

    const approved = await qaEnv.call("POST", "/api/findings/approve-qa");
    expect(approved.status).toBe(200);
    await qaEnv.service.dispatcher.idle();
    expect(qaEnv.service.runner.ledger.runs()).toHaveLength(1);
    expect(qaEnv.service.runner.ledger.runs()[0]).toMatchObject({ status: "merged" });
    expect(qaEnv.service.state().findings.qaFound).toHaveLength(0);
  });

  it("repairs red GitHub CI up to 2 times (Row 15)", async () => {
    let viewCount = 0;
    const ciPassEnv = createDispatchEnv({
      claudeConfigured: false,
      agySlots: [1],
      shell: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view" && !args.includes("--jq")) {
          viewCount += 1;
          const ciConclusion = viewCount <= 2 ? "FAILURE" : "SUCCESS";
          return {
            code: 0,
            stdout: JSON.stringify({
              number: 7,
              state: "OPEN",
              isDraft: false,
              baseRefName: "main",
              headRefOid: "abc",
              mergeable: "MERGEABLE",
              labels: [{ name: "auto-run" }],
              files: [{ path: "apps/web/src/App.tsx", additions: 1, deletions: 1 }],
              statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: ciConclusion }]
            })
          };
        }
        return undefined;
      }
    });
    await ciPassEnv.service.start();
    await ciPassEnv.call("POST", "/api/findings/friction", { note: "CI repair fixes lint failure", route: "/" });
    await ciPassEnv.service.dispatcher.idle();
    const ciRun = ciPassEnv.service.runner.ledger.runs()[0];
    expect(ciRun.status).toBe("merged");
    expect(ciRun.repairs?.filter((r) => r.kind === "ci")).toHaveLength(2);
    expect(ciPassEnv.agyInputs[1].prompt).toContain("GitHub's checks (`verify`) failed");
  });

  it("retries transient GitHub errors with growing pauses (Row 16) and prunes 7-day worktrees keeping commits (Decision 8)", async () => {
    expect(isTransientGitHubError("fatal: unable to access: Could not resolve host: github.com")).toBe(true);
    let pushCalls = 0;
    const netEnv = createDispatchEnv({
      claudeConfigured: false,
      agySlots: [1],
      shell: (cmd, args) => {
        if (cmd === "git" && args[0] === "push" && !args.includes("--delete")) {
          pushCalls += 1;
          if (pushCalls <= 2) return { code: 1, stderr: "error: Could not resolve host: github.com (503)" };
        }
        return undefined;
      }
    });
    await netEnv.service.start();
    await netEnv.call("POST", "/api/findings/friction", { note: "Push survives temporary DNS outage", route: "/" });
    await netEnv.service.dispatcher.idle();
    expect(pushCalls).toBe(3);
    expect(netEnv.service.runner.ledger.runs()[0].status).toBe("merged");

    let ghDown = true;
    const outageEnv = createDispatchEnv({
      claudeConfigured: false,
      agySlots: [1],
      githubBackoffMs: [350, 700],
      githubRetryDelaysMs: [5],
      shell: (cmd, args) => {
        if (cmd === "git" && args[0] === "push" && !args.includes("--delete") && ghDown) {
          return { code: 128, stderr: "fatal: 503 Service Unavailable" };
        }
        return undefined;
      }
    });
    await outageEnv.service.start();
    await outageEnv.call("POST", "/api/findings/friction", { note: "Outage backoff waits then merges", route: "/" });
    await until(() => outageEnv.service.state().waiting?.kind === "github", 5000);
    expect(outageEnv.service.state().waiting?.sentence).toBe("Waiting for GitHub");
    ghDown = false;
    await until(() => outageEnv.service.runner.ledger.runs().some((r) => r.status === "merged"), 5000);

    const retentionEnv = createDispatchEnv({ claudeConfigured: false, agySlots: [1] });
    const oldWt = path.join(retentionEnv.service.runner.autoRunDir, "worktrees", "a1-old");
    const newWt = path.join(retentionEnv.service.runner.autoRunDir, "worktrees", "a1-new");
    fs.mkdirSync(oldWt, { recursive: true });
    fs.mkdirSync(newWt, { recursive: true });
    const oldDate = new Date(Date.now() - 8 * 86_400_000).toISOString();
    const recentDate = new Date(Date.now() - 2 * 86_400_000).toISOString();
    retentionEnv.service.runner.ledger.start({ id: "a1-old", slot: 1, branch: "fix/auto-old", worktree: oldWt });
    retentionEnv.service.runner.ledger.update("a1-old", { status: "stopped", finishedAt: oldDate });
    retentionEnv.service.runner.ledger.start({ id: "a1-new", slot: 1, branch: "fix/auto-new", worktree: newWt });
    retentionEnv.service.runner.ledger.update("a1-new", { status: "stopped", finishedAt: recentDate });

    const pruned = await retentionEnv.service.runner.sweepExpiredWorktrees();
    expect(pruned).toEqual(["a1-old"]);
    expect(fs.existsSync(oldWt)).toBe(false);
    expect(fs.existsSync(newWt)).toBe(true);
    expect(retentionEnv.service.runner.ledger.get("a1-old")?.worktree).toBeUndefined();
    expect(retentionEnv.m.calls.some((c) => c.cmd === "git" && c.args[0] === "branch" && c.args[1] === "-D" && c.args.includes("fix/auto-old"))).toBe(false);
  });

  it("STOP GATE: 50 fake jobs with random endings and 5 simulated hub restarts leave 0 lost jobs, 0 double starts, and 0 unowned folders", async () => {
    const rand = mulberry32(20261213);
    type Scenario = "merged" | "already-fixed" | "second-then-fix" | "two-cant" | "protected" | "decision" | "triple-fail";
    const scenarios: Scenario[] = [
      "merged",
      "merged",
      "merged",
      "already-fixed",
      "second-then-fix",
      "two-cant",
      "protected",
      "decision",
      "triple-fail"
    ];

    const jobScenario = new Map<number, Scenario>();
    const activeByFinding = new Map<number, number>();
    const doubleStarts: { fid: number; promptHead: string }[] = [];
    const fakeCommit = "1234567";

    let svc!: AutoRunService;
    const scenarioOf = (input: AgentTurnInput): { findingId: number; scenario: Scenario } => {
      const runDir = input.addDirs[0];
      const runId = runDir ? path.basename(runDir) : "";
      const rec = runId ? svc.runner.ledger.get(runId) : undefined;
      const fid = rec?.finding?.id ?? 0;
      return { findingId: fid, scenario: jobScenario.get(fid) ?? "merged" };
    };

    const runScenarioTurn = async (input: AgentTurnInput): Promise<Partial<AgentTurnResult>> => {
      const { findingId, scenario } = scenarioOf(input);
      const liveNow = (activeByFinding.get(findingId) ?? 0) + 1;
      if (liveNow > 1) doubleStarts.push({ fid: findingId, promptHead: input.prompt.slice(0, 120) });
      activeByFinding.set(findingId, liveNow);
      try {
        await new Promise((r) => setTimeout(r, 4 + Math.floor(rand() * 8)));
        const hasEarlier = input.prompt.includes("Earlier tries on this finding");
        if (scenario === "merged") return writes()(input);
        if (scenario === "already-fixed") {
          return writes({ outcome: "already-fixed", fixedBy: fakeCommit, body: "Fixed earlier.", notice: "Already fixed." }, goodProof)(input);
        }
        if (scenario === "second-then-fix") {
          if (!hasEarlier) return writes({ outcome: "cant-reproduce", body: "Try 1 could not see it.", notice: "Could not make it happen." }, null)(input);
          return writes()(input);
        }
        if (scenario === "two-cant") {
          return writes({ outcome: "cant-reproduce", body: "Still could not reproduce.", notice: "Could not make it happen." }, null)(input);
        }
        if (scenario === "protected") {
          return writes({ outcome: "protected", paths: ["apps/server/src/autoRun/runner.ts"], body: "Needs runner edit.", notice: "In protected path." }, null)(input);
        }
        if (scenario === "decision") {
          return writes({ outcome: "decision", question: "Keep old or new behavior?", body: "Needs Luka call.", notice: "Needs your call." }, null)(input);
        }
        // triple-fail
        return { errors: ["simulated agent crash"] };
      } finally {
        activeByFinding.set(findingId, Math.max(0, (activeByFinding.get(findingId) ?? 1) - 1));
      }
    };

    let simNowMs = Date.now();
    const env = createDispatchEnv({
      agySlots: [1, 3],
      cap: 15,
      now: () => new Date(simNowMs),
      agyTurn: runScenarioTurn,
      claudeTurn: runScenarioTurn,
      shell: (cmd, args, sOpts) => {
        const wt = sOpts.cwd;
        const resFile = wt ? path.join(path.dirname(path.dirname(wt)), "runs", path.basename(wt), "result.json") : "";
        const raw = resFile && fs.existsSync(resFile) ? fs.readFileSync(resFile, "utf8") : "";
        if (cmd === "git" && args[0] === "rev-parse" && args.some((a) => a.includes("^{commit}"))) {
          return { code: 0, stdout: `${fakeCommit}\n` };
        }
        if (cmd === "git" && args[0] === "rev-list" && args.includes("origin/main..HEAD") && !args.includes("--count")) {
          return { code: 0, stdout: "c1\nc2\n" };
        }
        if (cmd === "git" && args[0] === "diff" && args[1] === "--numstat" && args.includes("origin/main...HEAD")) {
          if (raw.includes('"already-fixed"')) return { code: 0, stdout: "5\t0\tapps/web/test/fix.test.ts\n" };
          return { code: 0, stdout: "5\t1\tapps/web/src/App.tsx\n" };
        }
        if (cmd === "git" && args[0] === "rev-list" && args.includes("--count")) {
          return { code: 0, stdout: raw.includes('"type"') ? "1\n" : "0\n" };
        }
        if (cmd === "git" && args[0] === "status" && args.includes("--porcelain")) {
          return { code: 0, stdout: "" };
        }
        return undefined;
      }
    });
    svc = env.service;
    env.service.setCap(15);

    // Seed 5 QA-kit findings that must NEVER auto-start.
    for (let q = 1; q <= 5; q += 1) {
      env.db.findings.observe(
        {
          source: "qa-kit",
          journey: `/qa-${q}`,
          action: `qa issue number ${q}`,
          stateClass: "phone",
          invariant: "no-horizontal-overflow",
          title: `QA find ${q}`,
          route: `/qa-${q}`,
          evidence: `qa evidence ${q}`,
          proofKind: "browser",
          impact: 2,
          confidence: 4,
          effort: 2
        },
        new Date(simNowMs)
      );
    }

    await svc.start();

    const lukaIds: number[] = [];
    // Add 50 unique jobs in 5 waves with concurrent wake storms and 5 simulated hub restarts!
    for (let wave = 0; wave < 5; wave += 1) {
      for (let j = 0; j < 10; j += 1) {
        const idx = wave * 10 + j + 1;
        const sc = scenarios[Math.floor(rand() * scenarios.length)];
        const obs = env.db.findings.observe(
          {
            source: "luka",
            journey: `/stress-${idx}`,
            action: `stress problem alpha-${idx} unique-${idx}`,
            stateClass: "any",
            invariant: "friction",
            title: `Stress job ${idx}: fix isolated component ${idx}`,
            route: `/stress-${idx}`,
            evidence: `Luka: fix isolated component ${idx}`,
            proofKind: "vitest",
            impact: 4,
            confidence: 5,
            effort: 2
          },
          new Date(simNowMs)
        );
        expect(obs.created).toBe(true);
        jobScenario.set(obs.finding.id, sc);
        lukaIds.push(obs.finding.id);
      }
      // Fire concurrent wakes like multiple events arriving at once.
      void svc.dispatcher.wake("job_added");
      void svc.dispatcher.wake("usage_reset");
      await new Promise((r) => setTimeout(r, 15));

      // Simulated hub restart mid-flight (5 restarts total):
      await svc.shutdown(2000);
      // Inject an orphaned "running" ledger entry if all happened to settle quickly so restart recovery is exercised every time!
      const unfinishedId = lukaIds.find((id) => {
        const f = env.db.findings.get(id);
        return f?.status === "queued";
      });
      if (unfinishedId !== undefined) {
        const orphanId = `a1-orphan-r${wave}`;
        const claim = env.db.findings.claim(orphanId, 1, new Date(simNowMs), undefined, unfinishedId);
        if (claim) {
          svc.runner.ledger.start({ id: orphanId, slot: 1, finding: { id: unfinishedId, fence: claim.claim.fence, title: claim.title }, owner: { pid: 999_991, kind: "cli" } });
        }
      }
      svc = env.makeService();
      await svc.start();
    }

    await svc.dispatcher.idle(400);
    // Advance across simulated local days whenever today's daily cap (15) fills up until all 50 jobs finish.
    for (let day = 0; day < 10; day += 1) {
      if (lukaIds.every((id) => ["resolved", "needs-luka"].includes(env.db.findings.get(id)!.status))) break;
      simNowMs += 26 * 3_600_000;
      await svc.dispatcher.wake("timer");
      await svc.dispatcher.idle(400);
    }

    // Assert 0 double starts.
    expect(doubleStarts).toEqual([]);

    // Assert all 50 Luka jobs reached a terminal state (0 lost jobs, 0 stuck in queued/claimed/building).
    const unfinished = lukaIds.filter((id) => !["resolved", "needs-luka"].includes(env.db.findings.get(id)!.status));
    expect(unfinished).toEqual([]);

    // Nobody pressed Stop, so no job may be parked as stopped (a restart is not a Stop), and
    // every job ends the way its scenario says, whatever the restarts cut off on the way.
    const wanted: Record<Scenario, { status: string; end: string[] }> = {
      merged: { status: "resolved", end: ["merged"] },
      "already-fixed": { status: "resolved", end: ["already-fixed"] },
      "second-then-fix": { status: "resolved", end: ["merged"] },
      "two-cant": { status: "needs-luka", end: ["cant-reproduce"] },
      protected: { status: "needs-luka", end: ["protected"] },
      decision: { status: "needs-luka", end: ["decision"] },
      "triple-fail": { status: "needs-luka", end: ["tries-used"] }
    };
    const wrong = lukaIds
      .map((id) => ({ id, scenario: jobScenario.get(id)!, f: env.db.findings.get(id)! }))
      .filter((x) => x.f.status !== wanted[x.scenario].status || !wanted[x.scenario].end.includes(String(x.f.end)))
      .map((x) => `F${x.id} ${x.scenario}: ${x.f.status}/${x.f.end}`);
    expect(wrong).toEqual([]);

    // Assert QA-kit findings were never claimed or run.
    const qaRows = env.db.findings.list({ limit: 100 }).filter((f) => f.source === "qa-kit");
    expect(qaRows).toHaveLength(5);
    for (const q of qaRows) {
      expect(q.status).toBe("queued");
      expect(q.attempts).toBe(0);
    }

    // Assert 0 unowned folders on disk in worktrees/ or proof-trees/.
    const allRuns = svc.runner.ledger.runs();
    const ownedWorktrees = new Set(allRuns.filter((r) => r.worktree && r.status !== "merged").map((r) => path.resolve(r.worktree as string)));
    const wtRoot = path.join(env.stateDir, "auto-run", "worktrees");
    const wtEntries = fs.existsSync(wtRoot) ? fs.readdirSync(wtRoot).map((name) => path.resolve(wtRoot, name)) : [];
    for (const dir of wtEntries) {
      expect(ownedWorktrees.has(dir), `Unowned worktree directory: ${dir}`).toBe(true);
    }
    const proofRoot = path.join(env.stateDir, "auto-run", "proof-trees");
    const proofEntries = fs.existsSync(proofRoot) ? fs.readdirSync(proofRoot) : [];
    expect(proofEntries).toEqual([]);

    // Merged and already-fixed runs have no leftover worktree field.
    for (const r of allRuns) {
      if (r.status === "merged" || r.end?.kind === "already-fixed") {
        expect(r.worktree).toBeUndefined();
      }
    }
  }, 30_000);
});

describe("slice 2, checked before the card was built on it (ADR 0065)", () => {
  it("a hub that shuts down in the middle of a run does not park the job: it runs again by itself, not counted as a try (Row 13)", async () => {
    let n = 0;
    const env = createDispatchEnv({
      claudeConfigured: false,
      agySlots: [1],
      agyTurn: (input) => {
        n += 1;
        return n === 1 ? untilKilled(input) : writes()(input);
      }
    });
    await env.service.start();
    const added = await env.call("POST", "/api/findings/friction", { note: "Sidebar forgets its width after a restart", route: "/" });
    const id = (added.body.finding as { id: number }).id;
    await until(() => env.agyInputs.length === 1);

    // SIGTERM (launchd, the Mac app quitting, a restart by hand): `index.ts` calls shutdown.
    await env.service.shutdown(2000);
    const first = env.service.runner.ledger.runs()[0];
    expect(first.end).toMatchObject({ kind: "interrupted" });
    expect(env.db.findings.get(id)).toMatchObject({ status: "queued", attempts: 0 });

    const next = env.makeService();
    await next.start();
    await next.dispatcher.idle();
    expect(next.runner.ledger.runs()).toHaveLength(2);
    expect(env.db.findings.get(id)).toMatchObject({ status: "resolved", end: "merged", attempts: 1 });
  });

  it("a job Luka stopped stays stopped through restarts, every wake-up and the next day (Row 17)", async () => {
    let simNowMs = Date.now();
    const env = createDispatchEnv({ agySlots: [1, 3], now: () => new Date(simNowMs), claudeTurn: untilKilled, agyTurn: untilKilled });
    await env.service.start();
    const added = await env.call("POST", "/api/findings/friction", { note: "Search forgets my last filter", route: "/" });
    const id = (added.body.finding as { id: number }).id;
    await until(() => env.claudeInputs.length + env.agyInputs.length === 1);
    const runId = env.service.runner.ledger.runs()[0].id;
    expect((await env.call("POST", `/api/auto-runs/${runId}/stop`)).status).toBe(200);
    await until(() => env.service.runner.ledger.get(runId)?.status === "stopped");
    expect(env.db.findings.get(id)).toMatchObject({ status: "needs-luka", end: "stopped" });

    let svc = env.service;
    for (let i = 0; i < 5; i += 1) {
      for (const reason of ["job_added", "run_ended", "usage_reset", "pause_lifted", "hub_start", "timer", "qa_approved"] as const) void svc.dispatcher.wake(reason);
      await svc.dispatcher.idle();
      await env.call("PUT", "/api/auto-runs/pause", { paused: true });
      await env.call("PUT", "/api/auto-runs/pause", { paused: false });
      simNowMs += 26 * 3_600_000;
      await svc.shutdown(500);
      svc = env.makeService();
      await svc.start();
      await svc.dispatcher.idle();
    }
    expect(svc.runner.ledger.runs()).toHaveLength(1);
    expect(env.db.findings.get(id)).toMatchObject({ status: "needs-luka", end: "stopped", attempts: 1 });
    // The same note added again joins the stopped job and still starts nothing by itself.
    await env.call("POST", "/api/findings/friction", { note: "Search forgets my last filter", route: "/" });
    await svc.dispatcher.idle();
    expect(svc.runner.ledger.runs()).toHaveLength(1);
  });

  it("the old Start path never swaps a picked agent and never starts a find Luka has not accepted", async () => {
    const env = createDispatchEnv({ agySlots: [1], claudeLeft: 0, claudeResetsAt: inHours(2) });
    await env.service.start();
    // Picked for Claude while Claude is out of usage: it waits for Claude.
    const picked = await env.call("POST", "/api/findings/friction", { note: "Picked for Claude, which is out of usage", route: "/", pick: { agent: "claude" } });
    const pickedId = (picked.body.finding as { id: number }).id;
    const qa = env.db.findings.observe(
      { source: "qa-kit", journey: "/", action: "overflow on mobile", stateClass: "phone", invariant: "no-horizontal-overflow", title: "Horizontal overflow on / at 390px", route: "/", evidence: "scrollWidth 410 > 390", proofKind: "browser", impact: 3, confidence: 5, effort: 2 },
      new Date()
    );
    await env.service.dispatcher.idle();
    expect(env.service.runner.ledger.runs()).toHaveLength(0);

    // `npm run auto-run`, and the restart at a usage reset, go through the batch Start.
    await env.call("POST", "/api/auto-runs/start", { accounts: [1] });
    await env.call("POST", "/api/auto-runs/start", { max: 1 });
    await env.service.runner.settle(3000);
    await env.service.dispatcher.idle();
    expect(env.agyInputs).toHaveLength(0);
    expect(env.service.runner.ledger.runs()).toHaveLength(0);
    expect(env.db.findings.get(pickedId)).toMatchObject({ status: "queued", attempts: 0 });
    expect(env.db.findings.get(qa.finding.id)).toMatchObject({ status: "queued", attempts: 0 });
  });
});
