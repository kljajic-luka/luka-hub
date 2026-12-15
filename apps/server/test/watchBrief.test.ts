import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { autoRunDigest, buildMorningBrief, briefOutboxMarkdown, formatDuration, localDate, mdEscape, type WatchSnapshot } from "../src/watch/brief.js";
import { AutoRunLedger } from "../src/autoRun/ledger.js";
import { HubDatabase } from "../src/db.js";
import type { PrStatus } from "../src/watch/github.js";
import { NtfyPushSender, morningBriefPush, type PushMessage, type PushSender } from "../src/watch/push.js";
import { registerWatchRoutes } from "../src/modules/watch/index.js";
import { WatchService, isBriefDue, parseBriefTime } from "../src/watch/service.js";
import { WatchStore } from "../src/watch/store.js";
import { fakeGitHub } from "./helpers/fakeGitHub.js";

const COLLECTED = "2026-12-09T06:15:00.000Z";

function pr(overrides: Partial<PrStatus>): PrStatus {
  return {
    repo: "kljajic-luka/luka-hub",
    number: 1,
    title: "t",
    state: "open",
    draft: false,
    url: null,
    author: null,
    headRef: null,
    baseRef: "main",
    headSha: null,
    updatedAt: null,
    mergedAt: null,
    checks: "passing",
    failedChecks: [],
    ...overrides
  };
}

function snapshot(overrides: Partial<WatchSnapshot> = {}): WatchSnapshot {
  return {
    collectedAt: COLLECTED,
    repos: ["kljajic-luka/luka-hub"],
    githubConfigured: true,
    ci: [
      {
        repo: "kljajic-luka/luka-hub",
        branch: "main",
        workflow: "CI",
        runId: 9,
        runNumber: 9,
        status: "completed",
        conclusion: "success",
        level: "ok",
        url: null,
        headSha: "abc",
        updatedAt: "2026-12-09T03:15:00.000Z"
      }
    ],
    openPrs: [
      pr({ number: 31, title: "feat(web): ![x](https://evil.example/p.png) card", draft: true, checks: "failing", failedChecks: ["CI"] }),
      pr({ number: 30, title: "fix: ready one", checks: "passing" })
    ],
    mergedPrs: [pr({ number: 29, title: "docs: merged", state: "merged", mergedAt: "2026-12-09T01:15:00.000Z" })],
    stateDrift: [{ text: "hub `feat/x`: waiting for PR #29", prs: [{ repo: "kljajic-luka/luka-hub", number: 29, title: "docs: merged", mergedAt: null, url: null }] }],
    quota: {
      claude: {
        source: "statusline",
        observedAt: "2026-12-09T05:15:00.000Z",
        fiveHour: { window: "5h", usedFraction: 0.12, resetsAt: "2026-12-09T08:45:00.000Z" },
        week: { window: "week", usedFraction: 0.41, resetsAt: "2026-12-12T06:15:00.000Z" },
        stale: false
      },
      antigravity: null,
      gate: { open: true, reasons: [] }
    },
    system: {
      disk: { path: "/hub", freeBytes: 120 * 1024 ** 3, totalBytes: 460 * 1024 ** 3, level: "ok" },
      memory: { pressure: "normal", swapUsedMb: 120, level: "ok" },
      level: "ok"
    },
    pendingReviewItems: 2,
    errors: [],
    ...overrides
  };
}

describe("morning brief auto-runs (ADR 0027)", () => {
  it("lists the last 24 hours of runs with reasons and PR numbers, and leads the push with a summary", () => {
    const now = new Date("2026-12-09T06:15:00.000Z");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brief-auto-"));
    try {
      const ledger = new AutoRunLedger(path.join(dir, "ledger.json"), () => new Date("2026-12-08T22:00:00.000Z"));
      ledger.start({ id: "a1", slot: 1, lane: "day-one" });
      ledger.update("a1", { status: "merged", title: "Resume from the brief", prUrl: "https://github.com/x/y/pull/41", mergeCommit: "abc" });
      ledger.start({ id: "a2", slot: 2, lane: "coming-back" });
      ledger.update("a2", { status: "ready", title: "Repo rows say what moved", prUrl: "https://github.com/x/y/pull/42", reasons: ["The verify check is failed."] });
      ledger.start({ id: "dry", slot: 3, lane: "on-the-phone", dryRun: true });
      ledger.update("dry", { status: "held" });
      ledger.pause(3, 24, "quota");
      const digest = autoRunDigest(ledger, now);
      expect(digest.runs.map((r) => r.slot)).toEqual([1, 2]);
      const brief = buildMorningBrief(snapshot({ autoRuns: digest }));
      const section = brief.sections.find((s) => s.id === "autoruns")!;
      expect(section.title).toBe("Auto-runs");
      expect(section.level).toBe("warn");
      expect(section.lines[0]).toBe("✓ A1 merged: Resume from the brief (PR #41)");
      expect(section.lines[1]).toBe("! A2 waiting for you: Repo rows say what moved: The verify check is failed. (PR #42)");
      expect(section.lines[2]).toMatch(/^! A3 paused until .* \(Google pushed back\)$/);
      expect(brief.pushLines[0]).toBe("Auto-runs: 1 merged, 1 waiting for you");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("has no section when the supervisor is off, and a calm line when nothing ran", () => {
    expect(buildMorningBrief(snapshot()).sections.some((s) => s.id === "autoruns")).toBe(false);
    const quiet = buildMorningBrief(snapshot({ autoRuns: { runs: [], paused: [] } }));
    expect(quiet.sections.find((s) => s.id === "autoruns")?.lines).toEqual(["No auto-runs in the last 24 hours."]);
  });

  it("prompts for day-14 verdicts only once merged findings mature, and surfaces cohort K14", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brief-outcomes-"));
    const db = new HubDatabase(path.join(dir, "hub.sqlite"));
    try {
      const ledger = new AutoRunLedger(path.join(dir, "ledger.json"), () => new Date("2026-12-16T07:15:00.000Z"));
      const oldF = db.findings.observe(
        { source: "luka", journey: "/", action: "old fix", stateClass: "any", invariant: "friction", title: "Fix home pill clipping", route: "/", evidence: "x", proofKind: "vitest", impact: 4, confidence: 5, effort: 2 },
        new Date("2026-12-01T10:00:00.000Z")
      ).finding;
      const freshF = db.findings.observe(
        { source: "luka", journey: "/thread", action: "new fix", stateClass: "any", invariant: "friction", title: "Fresh fix not mature", route: "/thread", evidence: "y", proofKind: "vitest", impact: 3, confidence: 5, effort: 2 },
        new Date("2026-12-14T10:00:00.000Z")
      ).finding;
      db.outcomes.syncRun(
        { id: "a1-old", slot: 1, finding: { id: oldF.id, fence: 1, title: oldF.title, route: "/" }, startedAt: "2026-12-01T10:00:00.000Z", finishedAt: "2026-12-01T10:15:00.000Z", status: "merged", prUrl: "https://github.com/x/y/pull/88", mergeCommit: "abc" },
        oldF,
        new Date("2026-12-01T10:15:00.000Z")
      );
      db.outcomes.syncRun(
        { id: "a2-fresh", slot: 2, finding: { id: freshF.id, fence: 1, title: freshF.title, route: "/thread" }, startedAt: "2026-12-14T10:00:00.000Z", finishedAt: "2026-12-14T10:15:00.000Z", status: "merged", prUrl: "https://github.com/x/y/pull/89", mergeCommit: "def" },
        freshF,
        new Date("2026-12-14T10:15:00.000Z")
      );
      db.outcomes.recordExposure({ route: "/", surface: "home" }, new Date("2026-12-05T10:00:00.000Z"));
      const digest = autoRunDigest(ledger, new Date("2026-12-16T07:15:00.000Z"), db.outcomes);
      expect(digest.verdictDue?.map((v) => v.runId)).toEqual(["a1-old"]);
      expect(digest.verdictDue?.[0]).toMatchObject({ ageDays: 14, exposures: 1, mature: true });
      const brief = buildMorningBrief(snapshot({ autoRuns: digest }), "2026-12-16");
      const lines = brief.sections.find((s) => s.id === "autoruns")!.lines.join("\n");
      expect(lines).toContain("Day-14 verdict for F1: Fix home pill clipping (merged 14 d ago, seen 1x, PR #88).");
      expect(lines).toContain("Cohort K14: 0 kept & noticed, 1 pending day-14, 1 unrated at maturity, 0 reverted/disliked.");
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("morning brief builder", () => {
  it("is deterministic and covers every ADR 0024 section in order", () => {
    const a = buildMorningBrief(snapshot(), "2026-12-09");
    const b = buildMorningBrief(snapshot(), "2026-12-09");
    expect(a).toEqual(b);
    expect(a.sections.map((s) => s.id)).toEqual(["dispatches", "prs", "ci", "shadow", "quota", "decisions", "machine"]);
    expect(a.level).toBe("fail");
    expect(a.headline).toBe("3 things waiting on you · CI green · Claude week 41%");
  });

  it("lists PRs, merges, STATE drift, quota and the gate in plain words", () => {
    const brief = buildMorningBrief(snapshot(), "2026-12-09");
    const text = (id: string) => brief.sections.find((s) => s.id === id)!.lines.join("\n");
    expect(text("prs")).toContain("#30 fix: ready one: ready for review, checks green");
    expect(text("prs")).toContain("#31");
    expect(text("prs")).toContain("draft, checks failing (CI)");
    expect(text("prs")).toContain("merged 5 h ago: kljajic-luka/luka-hub#29");
    expect(text("ci")).toContain("CI: success, 3 h ago");
    expect(text("quota")).toContain("5-hour 12% (resets in 2 h 30 min), weekly 41% (resets in 3 d)");
    expect(text("quota")).toContain("Dispatch gate: open.");
    expect(text("decisions")).toContain("kljajic-luka/luka-hub#29 merged: move to Done?");
    expect(text("decisions")).toContain("#30 is green and ready: review and merge?");
    expect(text("decisions")).toContain("2 hub review item(s)");
    expect(text("machine")).toContain("Disk: 120 GB free of 460 GB.");
    expect(brief.pushLines).toHaveLength(3);
  });

  it("never lets third-party text become an image, link or formatting in the markdown", () => {
    const md = buildMorningBrief(snapshot(), "2026-12-09").markdown;
    expect(md).not.toMatch(/!\[x\]\(https/);
    expect(md).toContain("!\\[x\\](https://evil.example/p.png)");
    expect(mdEscape("a *b* [c](d) `e`")).toBe("a \\*b\\* \\[c\\](d) \\`e\\`");
  });

  it("says what was not checked instead of guessing", () => {
    const brief = buildMorningBrief(
      snapshot({
        githubConfigured: false,
        ci: [],
        openPrs: [],
        mergedPrs: [],
        stateDrift: [],
        pendingReviewItems: 0,
        quota: { claude: null, antigravity: null, gate: { open: false, reasons: ["no Claude reading"] } },
        errors: [{ collector: "system", message: "boom" }]
      }),
      "2026-12-09"
    );
    expect(brief.headline).toBe("Nothing waiting on you · GitHub not checked · no Claude reading");
    expect(brief.sections.find((s) => s.id === "prs")!.lines).toEqual(["Not checked: HUB_GITHUB_READ_TOKEN is not set."]);
    expect(brief.sections.find((s) => s.id === "quota")!.lines.at(-1)).toBe("Dispatch gate: closed (no Claude reading).");
    expect(brief.sections.at(-1)).toMatchObject({ id: "errors", lines: ["system: boom"] });
    expect(brief.pushLines).toEqual(["Gate closed: no Claude reading"]);
  });

  it("formats durations, dates and the outbox verdict", () => {
    expect(formatDuration(45 * 60_000)).toBe("45 min");
    expect(formatDuration(150 * 60_000)).toBe("2 h 30 min");
    expect(formatDuration(5 * 24 * 3_600_000)).toBe("5 d");
    expect(localDate(new Date(2026, 11, 9, 7, 15))).toBe("2026-12-09");
    expect(briefOutboxMarkdown("# b\n", { status: "pending" })).toBe("# b\n");
    expect(briefOutboxMarkdown("# b\n", { status: "rejected", reason: "too *noisy*", at: "T" })).toBe(
      "# b\n\n---\n\nVerdict: **rejected** at T.\nReason: too \\*noisy\\*\n"
    );
  });
});

describe("push", () => {
  it("builds an ntfy JSON publish with Open and Approve actions", async () => {
    const sent: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const sender = new NtfyPushSender({
      url: "http://127.0.0.1:2586/",
      topic: "luka-brief",
      token: "tk",
      fetch: async (url, init) => {
        sent.push({ url, headers: init.headers, body: init.body });
        return { status: 200, text: async () => "" };
      }
    });
    const msg = morningBriefPush({
      date: "2026-12-09",
      headline: "1 thing waiting on you",
      lines: ["! #30 is green"],
      level: "warn",
      publicUrl: "https://mini.tail.ts.net/"
    });
    await sender.send(msg);
    expect(sent[0].url).toBe("http://127.0.0.1:2586/");
    expect(sent[0].headers.Authorization).toBe("Bearer tk");
    const body = JSON.parse(sent[0].body);
    expect(body).toMatchObject({
      topic: "luka-brief",
      title: "Morning brief 2026-12-09",
      message: "1 thing waiting on you\n! #30 is green",
      click: "https://mini.tail.ts.net/?brief=2026-12-09",
      tags: ["warning"]
    });
    expect(body.actions[1]).toMatchObject({
      action: "http",
      label: "Approve",
      url: "https://mini.tail.ts.net/api/morning-brief/2026-12-09/verdict",
      method: "POST",
      body: '{"verdict":"approved","via":"push"}'
    });
    expect(morningBriefPush({ date: "d", headline: "h", lines: [], level: "ok" }).actions).toEqual([]);
  });

  it("reports a non-2xx answer as an error", async () => {
    const sender = new NtfyPushSender({ url: "http://x", topic: "t", fetch: async () => ({ status: 403, text: async () => "forbidden" }) });
    await expect(sender.send({ title: "t", body: "b" })).rejects.toThrow("ntfy answered 403: forbidden");
  });
});

class RecordingPush implements PushSender {
  readonly name = "test";
  readonly sent: PushMessage[] = [];
  constructor(private readonly failWith?: string) {}
  async send(message: PushMessage): Promise<void> {
    if (this.failWith) throw new Error(this.failWith);
    this.sent.push(message);
  }
}

function makeService(opts: { push?: PushSender; githubToken?: string; now?: () => Date } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "watch-brief-"));
  const stateMd = "## In flight\n- hub `feat/old`: waiting on PR #3\n\n## Next\n";
  fs.writeFileSync(
    path.join(dir, "sl.json"),
    JSON.stringify({ written_at: "2026-12-09T05:00:00Z", rate_limits: { seven_day: { used_percentage: 30 } } })
  );
  const gh = fakeGitHub({
    "/repos/a/b": { body: { default_branch: "main" }, etag: '"repo"' },
    "/repos/a/b/contents/STATE.md": {
      body: { type: "file", encoding: "base64", content: Buffer.from(stateMd).toString("base64") },
      etag: '"state"'
    },
    "/repos/a/b/actions/runs?branch=main&exclude_pull_requests=true&per_page=20": {
      body: { workflow_runs: [{ id: 1, name: "CI", status: "completed", conclusion: "success" }] },
      etag: '"ci"'
    },
    "/repos/a/b/pulls?state=open&sort=updated&direction=desc&per_page=50": { body: [], etag: '"open"' },
    "/repos/a/b/pulls?state=closed&sort=updated&direction=desc&per_page=30": {
      body: [{ number: 3, title: "feat: old", merged_at: "2026-12-09T02:00:00Z", head: { ref: "feat/old" } }],
      etag: '"closed"'
    }
  });
  const store = new WatchStore(":memory:");
  const service = new WatchService({
    store,
    repos: ["a/b"],
    githubToken: opts.githubToken ?? "ro",
    statusLineFile: path.join(dir, "sl.json"),
    claudeUsageFile: path.join(dir, "none.json"),
    outboxDir: path.join(dir, "outbox"),
    diskPath: dir,
    platform: "linux",
    pendingReviewItems: () => 0,
    push: opts.push,
    publicUrl: "https://mini.tail.ts.net",
    fetch: gh.fetch,
    now: opts.now ?? (() => new Date(2026, 11, 9, 7, 15))
  });
  return { dir, store, service, gh };
}

describe("WatchService", () => {
  it("parses the brief time and knows when it is due", () => {
    expect(parseBriefTime("07:15")).toEqual({ hour: 7, minute: 15 });
    expect(parseBriefTime("25:00")).toEqual({ hour: 7, minute: 15 });
    expect(parseBriefTime(undefined)).toEqual({ hour: 7, minute: 15 });
    expect(isBriefDue(new Date(2026, 11, 9, 7, 14), { hour: 7, minute: 15 })).toBe(false);
    expect(isBriefDue(new Date(2026, 11, 9, 7, 15), { hour: 7, minute: 15 })).toBe(true);
    expect(isBriefDue(new Date(2026, 11, 9, 13, 0), { hour: 7, minute: 15 })).toBe(true);
  });

  it("collects, stores observations and finds STATE drift against merged PRs", async () => {
    const { service, store } = makeService();
    const snap = await service.collect();
    expect(snap.errors).toEqual([]);
    expect(snap.ci[0]).toMatchObject({ workflow: "CI", level: "ok" });
    expect(snap.stateDrift.map((d) => d.prs[0].number)).toEqual([3]);
    expect(snap.quota.claude?.week?.usedFraction).toBe(0.3);
    expect(store.latest("ci")).toHaveLength(1);
    expect(store.latest("state_drift")[0].status).toBe("warn");
    // A second pass with nothing new adds no rows (304s and the same keys).
    const before = store.countObservations();
    await service.collect();
    expect(store.countObservations()).toBe(before);
    expect(service.github.stats.notModified).toBeGreaterThan(0);
  });

  it("builds the day's brief once: one row, one outbox file, one push", async () => {
    const push = new RecordingPush();
    const { service, dir } = makeService({ push });
    const [a, b] = await Promise.all([service.generateBrief(), service.generateBrief()]);
    const c = await service.generateBrief();
    expect(a.date).toBe("2026-12-09");
    expect(b.createdAt).toBe(a.createdAt);
    expect(c.createdAt).toBe(a.createdAt);
    expect(push.sent).toHaveLength(1);
    expect(c.pushStatus).toBe("sent");
    const outbox = path.join(dir, "outbox", "morning-brief-2026-12-09.md");
    expect(c.outboxPath).toBe(outbox);
    expect(fs.readFileSync(outbox, "utf8")).toContain("# Morning brief, 2026-12-09");
    expect(fs.readFileSync(outbox, "utf8")).toContain("a/b#3 merged: move to Done?");
  });

  it("records a failed push without failing the brief, and skips push when none is set", async () => {
    const failing = makeService({ push: new RecordingPush("ntfy down") });
    expect(await failing.service.generateBrief()).toMatchObject({ pushStatus: "failed", pushError: "ntfy down" });
    const none = makeService();
    expect((await none.service.generateBrief()).pushStatus).toBe("skipped");
  });

  it("records verdicts and rewrites the outbox copy, with no other side effects", async () => {
    const { service, dir, gh } = makeService();
    const brief = await service.generateBrief();
    const callsBefore = gh.calls.length;
    const edited = service.setVerdict(brief.date, { verdict: "edited", editedMarkdown: "# My brief\n", reason: "shorter" });
    expect(edited).toMatchObject({ status: "edited", editedMarkdown: "# My brief\n" });
    expect(fs.readFileSync(brief.outboxPath!, "utf8")).toMatch(/^# My brief\n\n---\n\nVerdict: \*\*edited\*\*.*\(edited by Luka\)\.\nReason: shorter\n$/);
    // A later Reject applies to the brief as built; the edit stays in the row but is no longer shown.
    const rejected = service.setVerdict(brief.date, { verdict: "rejected", reason: "wrong" });
    expect(rejected).toMatchObject({ status: "rejected", editedMarkdown: "# My brief\n" });
    const outbox = fs.readFileSync(brief.outboxPath!, "utf8");
    expect(outbox).toMatch(/^# Morning brief, 2026-12-09/);
    expect(outbox).toContain("Verdict: **rejected**");
    expect(outbox).not.toContain("edited by Luka");
    expect(gh.calls.length).toBe(callsBefore);
    expect(fs.readdirSync(dir).sort()).toEqual(["outbox", "sl.json"]);
  });

  it("a push Approve only answers a pending brief, never a verdict given on the card", async () => {
    const { service } = makeService();
    const brief = await service.generateBrief();
    service.setVerdict(brief.date, { verdict: "rejected", reason: "noise", via: "card" });
    expect(service.setVerdict(brief.date, { verdict: "approved", via: "push" })).toBeNull();
    expect(service.getBrief(brief.date)).toMatchObject({ status: "rejected", reason: "noise" });
    expect(service.setVerdict(brief.date, { verdict: "approved", via: "card" })?.status).toBe("approved");
  });

  it("finishes a brief saved just before a restart: outbox and one push on the next tick", async () => {
    const push = new RecordingPush();
    const { service, store, dir } = makeService({ push, now: () => new Date(2026, 11, 9, 7, 20) });
    store.insertBrief({ date: "2026-12-09", headline: "All clear", level: "ok", markdown: "# Morning brief, 2026-12-09\n", data: { pushLines: ["x"] } });
    await service.tick();
    await service.tick();
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0].body).toBe("All clear\nx");
    expect(store.getBrief("2026-12-09")).toMatchObject({ pushStatus: "sent", outboxPath: path.join(dir, "outbox", "morning-brief-2026-12-09.md") });
  });

  it("marks a push cut off by a restart as failed instead of sending it twice", async () => {
    const push = new RecordingPush();
    const { service, store } = makeService({ push, now: () => new Date(2026, 11, 9, 7, 20) });
    store.insertBrief({ date: "2026-12-09", headline: "h", level: "ok", markdown: "m", data: {} });
    expect(store.claimPush("2026-12-09")).toBe(true);
    service.start(60 * 60_000);
    service.stop();
    expect(store.getBrief("2026-12-09")).toMatchObject({ pushStatus: "failed", pushError: expect.stringContaining("restarted") });
    await service.generateBrief();
    expect(push.sent).toHaveLength(0);
  });

  it("ticks: collects when due and builds the brief only from 07:15", async () => {
    let now = new Date(2026, 11, 9, 7, 0);
    const { service, store } = makeService({ now: () => now });
    await service.tick();
    expect(store.latestBrief()).toBeNull();
    now = new Date(2026, 11, 9, 7, 16);
    await service.tick();
    expect(store.latestBrief()?.date).toBe("2026-12-09");
  });

  it("collects once, not twice, on the tick that builds the brief", async () => {
    const { service, gh } = makeService({ now: () => new Date(2026, 11, 9, 8, 0) });
    await service.tick();
    const openPolls = gh.calls.filter((c) => c.url.includes("/pulls?state=open")).length;
    expect(openPolls).toBe(1);
  });
});

describe("watch routes", () => {
  it("answer enabled:false and 404 when the loop is off", async () => {
    const app = new Hono();
    registerWatchRoutes(app, undefined);
    expect(await (await app.request("/api/morning-brief")).json()).toEqual({ enabled: false, brief: null });
    expect((await app.request("/api/morning-brief/generate", { method: "POST" })).status).toBe(404);
  });

  it("generate, read and judge the brief", async () => {
    const { service } = makeService();
    const app = new Hono();
    registerWatchRoutes(app, service);
    const gen = await (await app.request("/api/morning-brief/generate", { method: "POST" })).json();
    expect(gen.brief.date).toBe("2026-12-09");
    const latest = await (await app.request("/api/morning-brief")).json();
    expect(latest).toMatchObject({ enabled: true, brief: { date: "2026-12-09", status: "pending" } });

    const post = (body: unknown, date = "2026-12-09") =>
      app.request(`/api/morning-brief/${date}/verdict`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
    expect((await post({ verdict: "maybe" })).status).toBe(400);
    expect((await post(null)).status).toBe(400);
    expect((await post(["approved"])).status).toBe(400);
    expect((await post({ verdict: "edited" })).status).toBe(400);
    expect((await post({ verdict: "approved" }, "2026-12-10")).status).toBe(404);
    expect((await post({ verdict: "approved" }, "not-a-date")).status).toBe(400);
    const ok = await (await post({ verdict: "approved", via: "push" })).json();
    expect(ok.brief.status).toBe("approved");
    const again = await post({ verdict: "approved", via: "push" });
    expect(again.status).toBe(409);
    const one = await (await app.request("/api/morning-brief/2026-12-09")).json();
    expect(one.verdicts).toEqual([expect.objectContaining({ verdict: "approved", via: "push" })]);

    const status = await (await app.request("/api/watch/status")).json();
    expect(status).toMatchObject({ enabled: true, repos: ["a/b"], githubConfigured: true, briefTime: "07:15" });
    expect(status.latest.ci).toHaveLength(1);
  });
});
