import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  BRAINSTORM_HEADER,
  HEALTH_REPORT_PATH,
  renderProvisionalRecord,
  type AgentAdapter,
  type AgentEvent,
  type AgentRequest,
  type AgentResponse,
  type ProvisionalRecord
} from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { BrainCaptureService } from "../src/brainCapture.js";
import { BrainReviewService, LINT_REPORT_PATH } from "../src/brainReview.js";
import type { LocalChatModel, LocalChatRequest } from "../src/localModel.js";
import { createAppServer } from "../src/server.js";
import type { SayBackCard } from "../src/walkCaptureStore.js";

/** Remembers the context each turn got, so a test can see what the engine was told. */
class ContextAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly contexts: Array<string | undefined> = [];
  constructor(
    readonly id: string,
    readonly displayName: string
  ) {}
  get stub(): boolean {
    return false;
  }
  async available(): Promise<boolean> {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    this.contexts.push(req.context);
    return { agent: this.id, text: "ok" };
  }
  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    this.contexts.push(req.context);
    yield { type: "start", agent: this.id };
    yield { type: "done", agent: this.id, text: "ok" };
  }
}

/** Extraction answers for walks, resolver answers for the Stage 5 prompt. */
class TwoPartModel implements LocalChatModel {
  readonly resolverCalls: LocalChatRequest[] = [];
  constructor(private readonly resolve: (user: string) => string) {}
  status() {
    return { available: true, running: false, model: "fake.gguf" };
  }
  async chat(req: LocalChatRequest): Promise<string> {
    if (req.system.includes("keep Luka's personal second brain consistent")) {
      this.resolverCalls.push(req);
      return this.resolve(req.user);
    }
    return JSON.stringify({
      candidates: [
        { type: "principle", stance: "confirmed", title: "Subscriptions over paid APIs", statement: "I use my subscriptions, not paid APIs.", quote: "I never pay for an API when my own subscription can do the job", turn: "T1", confidence: 0.92, sensitive: false },
        { type: "goal", stance: "exploring", title: "Grok Bot runs research", statement: "Maybe the Grok Bot runs research.", quote: "whether the Grok Bot could run research on its own computer", turn: "T1", confidence: 0.8, sensitive: false }
      ]
    });
  }
  close(): void {}
}

const SPOKEN =
  "Here's the rule. I never pay for an API when my own subscription can do the job. " +
  "I wonder whether the Grok Bot could run research on its own computer.";

const CORE = [
  "<!-- core | last verified 2026-12-12 -->",
  "## 4. Taste",
  "- [pr-2026-001 | 2026-12] Pay for an API whenever it saves an hour.",
  "- [pr-2026-004 | 2026-12] Calm speed makes premium UI.",
  ""
].join("\n");

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: os.tmpdir() } }).trim();
}

async function tempBrain(root: string, core = CORE): Promise<string> {
  const brainDir = path.join(root, "luka-brain");
  await fs.mkdir(brainDir, { recursive: true });
  git(brainDir, "init", "-q", "-b", "main");
  git(brainDir, "config", "user.name", "Test Owner");
  git(brainDir, "config", "user.email", "owner@example.com");
  await fs.writeFile(path.join(brainDir, "core.md"), core);
  await fs.writeFile(path.join(brainDir, ".gitignore"), "generated/\nprivate/*\n");
  git(brainDir, "add", "-A");
  git(brainDir, "commit", "-q", "-m", "seed");
  return brainDir;
}

async function hub(opts: { model?: LocalChatModel; fileProvisional?: boolean } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "luka-review-"));
  const hubDir = path.join(root, "hub");
  const projectsRoot = path.join(root, "projects");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });
  const brainDir = await tempBrain(root);
  const claude = new ContextAdapter("claude", "Claude Code");
  const model = opts.model ?? new TwoPartModel(() => JSON.stringify({ class: "EXP", target: "", reason: "New." }));
  const { app, db } = createAppServer({
    adapters: [claude, new ContextAdapter("antigravity", "Antigravity")],
    hubDir,
    brainDir,
    projectsRoot,
    extraAllowedRoots: [hubDir],
    brainCapture: { model, modelName: "fake", fileProvisional: opts.fileProvisional },
    getRemoteAddress: () => "127.0.0.1"
  });
  cleanups.push(async () => {
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const req = (pathname: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("host", "127.0.0.1:3001");
    if (init?.body) headers.set("content-type", "application/json");
    return app.fetch(new Request(`http://127.0.0.1:3001${pathname}`, { ...init, headers }));
  };
  const post = (pathname: string, body: unknown) => req(pathname, { method: "POST", body: JSON.stringify(body) });
  const newThread = async () =>
    ((await (await post("/api/threads", { workspaceId: "global", title: "Walk", mode: "ask" })).json()) as { thread: { id: string } }).thread.id;
  const send = async (threadId: string, prompt: string, provenance?: string) => {
    const res = await post("/api/chat/stream", { threadId, prompt, agent: "claude", explicitTarget: true, ...(provenance ? { provenance } : {}) });
    expect(res.status).toBe(200);
    await res.text();
  };
  const sayBack = async (id: string): Promise<SayBackCard> => {
    expect((await post(`/api/threads/${id}/say-back`, {})).status).toBe(202);
    for (let i = 0; i < 100; i++) {
      const { card } = (await (await req(`/api/threads/${id}/say-back`)).json()) as { card: SayBackCard };
      if (card.status !== "running") return card;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("Say-Back never finished");
  };
  return { db, root, brainDir, claude, model, req, post, newThread, send, sayBack };
}

describe("Brainstorm partner mode in the turn context", () => {
  it("reaches brainstorm threads only, with the turn number and whether it was spoken", async () => {
    const h = await hub();
    const walk = await h.newThread();
    await h.send(walk, "Thinking out loud about the hub.", "owner_voice");
    await h.send(walk, "And a typed follow-up.", "owner_text");
    const coding = await h.newThread();
    await h.send(coding, "Fix the failing test.", "owner_text");

    const [first, second, third] = h.claude.contexts;
    expect(first).toContain(BRAINSTORM_HEADER);
    expect(first).toContain("(Brainstorm turn 1 from Luka; spoken on a walk: 120 words or fewer; listen first");
    expect(second).toContain("(Brainstorm turn 2 from Luka; typed; listen first");
    // Coding turns follow the brain quietly (ADR 0042 decision 2).
    expect(third ?? "").not.toContain(BRAINSTORM_HEADER);
    expect(third ?? "").not.toContain("Brainstorm turn");
  });
});

describe("Stage 5 in the Say-Back", () => {
  it("classes each record before filing: a clash is filed with its class, a chore is not filed", async () => {
    const model = new TwoPartModel((user) =>
      user.includes("Subscriptions over paid APIs")
        ? JSON.stringify({ class: "CON", target: "pr-2026-001", reason: "Core says to pay for APIs." })
        : JSON.stringify({ class: "DROP", target: "", reason: "Too vague to act on." })
    );
    const h = await hub({ model, fileProvisional: true });
    const walk = await h.newThread();
    await h.send(walk, SPOKEN, "owner_voice");
    const card = await h.sayBack(walk);

    expect(model.resolverCalls).toHaveLength(2);
    // The core's records are what the resolver compares with.
    expect(model.resolverCalls[0]?.user).toContain("[pr-2026-001] (core, confirmed, 2026-12) Pay for an API whenever it saves an hour.");
    const [principle, question] = card.items;
    expect(principle?.resolution).toEqual({ class: "CON", target: "pr-2026-001", reason: "Core says to pay for APIs.", escalate: true });
    expect(principle?.filed).toBeDefined();
    expect(question?.resolution?.class).toBe("DROP");
    expect(question?.filed).toBeUndefined();
    const text = await fs.readFile(path.join(h.brainDir, principle!.filed!.relPath), "utf8");
    expect(text).toContain("resolution: CON");
    expect(text).toContain("resolves: pr-2026-001");
  });

  it("files as before when the model gives no class", async () => {
    const model = new TwoPartModel(() => "I am not sure.");
    const h = await hub({ model, fileProvisional: true });
    const walk = await h.newThread();
    await h.send(walk, SPOKEN, "owner_voice");
    const card = await h.sayBack(walk);
    expect(card.items.every((i) => i.filed && !i.resolution)).toBe(true);
  });
});

describe("the Say-Back starts by itself after 10 quiet minutes", () => {
  it("starts once per quiet walk, only for spoken brainstorms with nothing running", async () => {
    const h = await hub();
    const walk = await h.newThread();
    await h.send(walk, SPOKEN, "owner_voice");
    const typed = await h.newThread();
    await h.send(typed, "A typed thought.", "owner_text");
    h.db.setThreadKind(typed, "brainstorm");

    const lastUser = h.db.listMessages(walk).filter((m) => m.role === "user").at(-1)!;
    const now = { t: new Date() };
    const capture = new BrainCaptureService({ db: h.db, model: h.model, quietMinutes: 10, now: () => now.t });
    expect(capture.autoAt(walk)).toBe(new Date(new Date(lastUser.createdAt).getTime() + 10 * 60_000).toISOString());
    expect(capture.autoAt(typed)).toBeUndefined();
    expect(capture.sweepQuiet()).toEqual([]);

    now.t = new Date(Date.now() + 11 * 60_000);
    expect(capture.sweepQuiet()).toEqual([walk]);
    expect(capture.get(walk)?.status).toMatch(/running|ready/);
    // A Say-Back after the last turn settles it: no second run.
    expect(capture.sweepQuiet()).toEqual([]);
    expect(capture.autoAt(walk)).toBeUndefined();

    // Off unless set.
    expect(new BrainCaptureService({ db: h.db, model: h.model, now: () => now.t }).sweepQuiet()).toEqual([]);
  });

  it("never wraps up a walk that went quiet more than a day ago", async () => {
    const h = await hub();
    const walk = await h.newThread();
    await h.send(walk, SPOKEN, "owner_voice");
    const later = new Date(Date.now() + 25 * 60 * 60_000);
    expect(new BrainCaptureService({ db: h.db, model: h.model, quietMinutes: 10, now: () => later }).sweepQuiet()).toEqual([]);
  });
});

function record(overrides: Partial<ProvisionalRecord> = {}): ProvisionalRecord {
  const id = overrides.id ?? "pv-20261225-ship-small";
  return {
    id,
    status: "provisional",
    relPath: `topics/provisional/${id}.md`,
    type: "principle",
    stance: "confirmed",
    title: "Ship small slices",
    statement: "I ship one small slice per session.",
    quote: "one small slice per session",
    created: "2026-12-25",
    expires: "2027-01-15",
    sensitivity: "cloud_safe",
    sourceThread: "thread-1",
    sourceTurn: "m1",
    confidence: 0.9,
    quoteMatch: 1,
    ...overrides
  };
}

async function reviewBrain(records: ProvisionalRecord[], core = CORE) {
  const h = await hub();
  const brainDir = await tempBrain(await fs.mkdtemp(path.join(h.root, "b-")), core);
  for (const r of records) {
    await fs.mkdir(path.dirname(path.join(brainDir, r.relPath)), { recursive: true });
    await fs.writeFile(path.join(brainDir, r.relPath), renderProvisionalRecord(r));
  }
  git(brainDir, "add", "-A");
  git(brainDir, "commit", "-q", "-m", "records");
  const clock = { t: new Date("2026-12-27T09:00:00") };
  const capture = new BrainCaptureService({ db: h.db, brainDir, fileProvisional: true, now: () => clock.t });
  const review = new BrainReviewService({ db: h.db, capture, brainDir, write: true, now: () => clock.t });
  const log = () => git(brainDir, "log", "--format=%s").split("\n");
  const read = (rel: string) => fs.readFile(path.join(brainDir, rel), "utf8");
  const exists = (rel: string) => fs.stat(path.join(brainDir, rel)).then(() => true, () => false);
  return { h, brainDir, review, clock, log, read, exists };
}

describe("the Sunday digest", () => {
  it("shows by itself on Sunday morning only, and on any day when asked", async () => {
    const b = await reviewBrain([record()]);
    expect((await b.review.view()).visible).toBe(true);
    b.clock.t = new Date("2026-12-28T09:00:00");
    expect((await b.review.view()).visible).toBe(false);
    expect((await b.review.view({ force: true })).visible).toBe(true);
  });

  it("accepts, edits, drops and undoes, one commit each", async () => {
    const b = await reviewBrain([record(), record({ id: "pv-edit", title: "Edit me" }), record({ id: "pv-drop", title: "Drop me" })]);
    b.review.markSeen(3);

    let view = await b.review.act("pv-20261225-ship-small", "accept");
    expect(await b.exists("topics/provisional/pv-20261225-ship-small.md")).toBe(false);
    const accepted = await b.read("topics/records/pv-20261225-ship-small.md");
    expect(accepted).toContain("status: confirmed");
    expect(accepted).not.toContain("expires:");

    view = await b.review.act("pv-edit", "edit", { statement: "  In my own   words. " });
    expect(await b.read("topics/records/pv-edit.md")).toContain("\nIn my own words.\n");

    view = await b.review.act("pv-drop", "drop");
    expect(await b.exists("topics/provisional/pv-drop.md")).toBe(false);
    expect(await b.exists("topics/records/pv-drop.md")).toBe(false);
    expect(view.cards).toEqual([]);
    expect(view.finishedAt).toBeDefined();
    expect(view.done.map((d) => [d.recordId, d.action])).toEqual([
      ["pv-20261225-ship-small", "accept"],
      ["pv-edit", "edit"],
      ["pv-drop", "drop"]
    ]);
    expect(b.log().slice(0, 3)).toEqual([
      "brain: drop pv-drop in the Sunday digest",
      "brain: confirm pv-edit in the Sunday digest",
      "brain: confirm pv-20261225-ship-small in the Sunday digest"
    ]);

    view = await b.review.undo(view.done[2]!.actionId);
    expect(await b.exists("topics/provisional/pv-drop.md")).toBe(true);
    expect(view.cards.map((c) => c.id)).toEqual(["pv-drop"]);
    expect(view.finishedAt).toBeUndefined();
    expect(b.log()[0]).toBe("brain: undo drop of pv-drop (Sunday digest)");
    expect(git(b.brainDir, "status", "--porcelain")).toBe("");

    const weeks = b.h.db.brainDigest.recentWeeks();
    expect(weeks[0]).toMatchObject({ week: "2026-12-27", shown: 3, accepted: 2, dropped: 0 });
  });

  it("rewrites the core line on a cloud-safe revision, and refuses one that breaks the cap", async () => {
    const rev = record({ id: "pv-rev", statement: "Calm speed and no decoration make premium UI.", resolution: { class: "REV", target: "pr-2026-004", reason: "Sharper." } });
    const b = await reviewBrain([rev]);
    const view = await b.review.view();
    expect(view.cards[0]).toMatchObject({ editsCore: "pr-2026-004", needsClick: true, prior: { text: "Calm speed makes premium UI." } });
    await b.review.act("pv-rev", "accept");
    const core = await b.read("core.md");
    expect(core).toContain("- [pr-2026-004 | 2026-12] Calm speed and no decoration make premium UI.");
    expect(core).not.toContain("Calm speed makes premium UI.");
    expect(await b.read("topics/records/pv-rev.md")).toContain("supersedes: pr-2026-004");
    expect(b.log()[0]).toBe("brain: confirm pv-rev in the Sunday digest (core.md pr-2026-004)");

    const full = await reviewBrain([{ ...rev, statement: "x".repeat(380) }], `${CORE}- filler ${"y".repeat(5300)}\n`);
    await expect(full.review.act("pv-rev", "accept")).rejects.toThrow(/over its cap/);
    expect(await full.exists("topics/provisional/pv-rev.md")).toBe(true);
  });

  it("will not undo over a later edit, and refuses to write on a read-only hub", async () => {
    const b = await reviewBrain([record()]);
    const view = await b.review.act("pv-20261225-ship-small", "accept");
    await fs.appendFile(path.join(b.brainDir, "topics/records/pv-20261225-ship-small.md"), "\nLuka's own note.\n");
    await expect(b.review.undo(view.done[0]!.actionId)).rejects.toThrow(/changed since/);

    const capture = new BrainCaptureService({ db: b.h.db, brainDir: b.brainDir });
    const readOnly = new BrainReviewService({ db: b.h.db, capture, brainDir: b.brainDir, now: () => b.clock.t });
    expect((await readOnly.view()).writable).toBe(false);
    await expect(readOnly.act("anything", "drop")).rejects.toThrow(/off on this hub/);
  });
});

describe("the Sunday lint", () => {
  it("runs once each Sunday from 6:00, writes review/lint-report.md and commits it", async () => {
    const b = await reviewBrain([record({ id: "pv-old", expires: "2026-12-20" })]);
    b.clock.t = new Date("2026-12-27T05:00:00");
    expect(await b.review.lintIfDue()).toBe(false);
    b.clock.t = new Date("2026-12-27T07:00:00");
    expect(await b.review.lintIfDue()).toBe(true);
    expect(await b.review.lintIfDue()).toBe(false);
    const report = await b.read(LINT_REPORT_PATH);
    expect(report).toContain("## Expired provisional records (1)");
    expect(report).toContain("pv-old");
    expect(b.log()[0]).toBe("brain: Sunday lint and health report (2026-12-27)");
    // The 3-number health check rides in the same commit (ADR 0042 decision 14).
    expect(await b.read(HEALTH_REPORT_PATH)).toContain("# Brain health (2026-12-27)");
    // Read-only: the records themselves are untouched.
    expect(await b.exists("topics/provisional/pv-old.md")).toBe(true);
    expect((await b.review.view()).lint).toMatchObject({ expired: 1 });
  });
});

describe("Slice 5: re-explanation flag, brain hits and the health line", () => {
  it("counts cited brain ids per reply, keeps the one-tap flag, and puts both on the Home line", async () => {
    const h = await hub();
    // The engine's reply cites ids; Luka's own turn does not count.
    const thread = await h.newThread();
    h.db.addMessage({ threadId: thread, role: "user", content: "Remember pr-2026-001?" });
    h.db.addMessage({ threadId: thread, role: "assistant", content: "Per pr-2026-001 and pr-2026-001 again. [Brain tension: go-2026-002, 2026-12]" });
    h.db.addMessage({ threadId: thread, role: "assistant", content: "Still pr-2026-001." });
    const hits = Object.fromEntries(h.db.brainHits.list().map((x) => [x.id, x.citedCount]));
    expect(hits).toEqual({ "pr-2026-001": 2, "go-2026-002": 1 });

    const patch = (body: unknown) => h.req(`/api/threads/${thread}`, { method: "PATCH", body: JSON.stringify(body) });
    const marked = (await (await patch({ preferenceCorrection: true })).json()) as { thread: { preferenceCorrectionAt: string | null } };
    expect(marked.thread.preferenceCorrectionAt).toMatch(/^\d{4}-/);
    expect(h.db.recentSessionCorrections().at(-1)).toMatchObject({ threadId: thread, corrected: true });

    const view = (await (await h.req("/api/brain/digest")).json()) as { health?: { line: string; alarm: boolean } };
    expect(view.health?.line).toContain("Re-explained 1/1");
    // CORE defines pr-2026-001 and pr-2026-004; one of the two was cited.
    expect(view.health?.line).toContain("hygiene 50%");

    const cleared = (await (await patch({ preferenceCorrection: false })).json()) as { thread: { preferenceCorrectionAt: string | null } };
    expect(cleared.thread.preferenceCorrectionAt).toBeNull();
  });
});
