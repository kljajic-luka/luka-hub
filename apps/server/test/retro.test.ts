import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  GrokBotAdapter,
  type AgentAdapter,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import type { AccountsService } from "../src/accounts.js";
import type { MessageRecord } from "../src/db.js";
import {
  extractFrictionSignals,
  isCorrection,
  isRetroDue,
  parseRetroProposals,
  retroGate
} from "../src/retro.js";
import { createAppServer } from "../src/server.js";
import { appendAgentsRule } from "../src/workspaceMap.js";

class ScriptedAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly calls: AgentRequest[] = [];

  constructor(
    readonly id: string,
    private readonly reply: (req: AgentRequest) => string
  ) {}

  get displayName(): string {
    return this.id;
  }
  get stub(): boolean {
    return false;
  }
  async available(): Promise<boolean> {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    this.calls.push(req);
    return { agent: this.id, text: this.reply(req) };
  }
  async *stream(req: AgentRequest) {
    const res = await this.send(req);
    yield { type: "done" as const, agent: this.id, text: res.text };
  }
  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}): ${payload.output}` };
  }
}

let seq = 0;
function msg(role: MessageRecord["role"], content: string, metadata: Record<string, unknown> | null = null): MessageRecord {
  seq += 1;
  return {
    id: `msg-${seq}`,
    threadId: "t",
    role,
    agent: role === "assistant" ? "claude" : null,
    content,
    metadata,
    createdAt: new Date(Date.UTC(2026, 11, 8, 10, 0, seq)).toISOString()
  };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function createTestApp(opts: {
  claude: ScriptedAdapter;
  antigravity: ScriptedAdapter;
  claudeLeft?: { left: number; resetsAt: string | null } | null;
}) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-retro-"));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "luka-brain");
  const projectsRoot = path.join(rootDir, "projects");
  await Promise.all([hubDir, brainDir, projectsRoot].map((d) => fs.mkdir(d, { recursive: true })));

  const accounts = {
    claudeFiveHourLeft: () => opts.claudeLeft ?? null,
    guardHubTurn: () => ({ ok: true }),
    modelCatalog: async () => ({
      models: [{ id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", efforts: ["low", "high"] }],
      selection: {}
    }),
    getSelection: () => ({})
  } as unknown as AccountsService;

  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { app, db } = createAppServer({
    adapters: [opts.claude, opts.antigravity, grok],
    grokBotAdapter: grok,
    hubDir,
    brainDir,
    projectsRoot,
    extraAllowedRoots: [hubDir],
    getRemoteAddress: () => "127.0.0.1",
    accounts
  });
  cleanups.push(async () => {
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  const req = (pathname: string, init?: RequestInit) =>
    app.fetch(
      new Request(`http://127.0.0.1:3001${pathname}`, {
        ...init,
        headers: { host: "127.0.0.1:3001", ...(init?.headers ?? {}) }
      })
    );

  const thread = db.createThread({ workspaceId: "global", title: "Retro test" });
  db.addMessage({ threadId: thread.id, role: "user", content: "Add the settings screen" });
  db.addMessage({
    threadId: thread.id,
    role: "assistant",
    agent: "claude",
    content: "Done, added it.",
    metadata: {
      activity: [
        { kind: "tool", title: "npm test", status: "error", outputPreview: "1 failed" },
        { kind: "tool", title: "npm test", status: "error", outputPreview: "1 failed" }
      ]
    }
  });
  db.addMessage({ threadId: thread.id, role: "user", content: "No, you forgot to run the typecheck again" });
  db.addMessage({ threadId: thread.id, role: "assistant", agent: "claude", content: "Ran it, fixed." });

  return { req, db, thread };
}

describe("friction extraction (ADR 0025)", () => {
  it("finds corrections, folds repeat failures, and ignores quota noise", () => {
    const messages = [
      msg("user", "Build the login form"),
      msg("assistant", "Done", {
        activity: [
          { kind: "tool", title: "npm run lint", status: "error" },
          { kind: "tool", title: "npm run lint", status: "error" },
          { kind: "tool", title: "npm run build", status: "error", outputPreview: "TS2322" },
          { kind: "tool", title: "npx vitest run", status: "done", outputPreview: "1 failed" }
        ]
      }),
      msg("user", "Actually, that's the wrong file"),
      msg("assistant", "Error: rate limited", { error: "rate_limit: 429" }),
      msg("user", "thanks, looks great")
    ];
    const signals = extractFrictionSignals(messages);
    const kinds = signals.map((s) => s.kind);
    expect(kinds).toContain("correction");
    expect(kinds).toContain("repeat_failure");
    expect(kinds).toContain("tool_error");
    expect(kinds).not.toContain("run_error");
    expect(signals.find((s) => s.kind === "repeat_failure")?.summary).toMatch(/Failed 2×: npm run lint/);
    expect(signals.map((s) => s.id)).toEqual(signals.map((_, i) => `s${i + 1}`));
  });

  it("does not count the opening request as a correction", () => {
    expect(extractFrictionSignals([msg("user", "No rush, but add dark mode")])).toEqual([]);
    expect(isCorrection("Still failing on CI")).toBe(true);
    expect(isCorrection("Looks good, ship it")).toBe(false);
  });

  it("gates short, frictionless sessions for free", () => {
    const short = [msg("user", "hi"), msg("assistant", "hello")];
    expect(retroGate(short, []).pass).toBe(false);
    const two = [msg("user", "a"), msg("assistant", "b"), msg("user", "c"), msg("assistant", "d")];
    expect(retroGate(two, []).pass).toBe(false);
    expect(retroGate(two, [{ id: "s1", kind: "correction", messageId: "x", summary: "" }]).pass).toBe(true);
  });
});

describe("parseRetroProposals: lesson lines", () => {
  const messages = [msg("user", "Ship it"), msg("assistant", "Done")];
  const signals = [{ id: "s1", kind: "correction" as const, messageId: messages[0]!.id, summary: "Luka: no" }];
  const prose = (trigger: string, rule: string, receipts: string[], form = "lesson") => ({
    mistake: trigger, receipts, rung: "prose", whyNotCheck: "Judgement, not a pattern.", lesson: { trigger, rule, why: "w", form }
  });

  it("keeps only receipted, new lessons and caps at three", () => {
    const lessons = parseRetroProposals(
      {
        proposals: [
          prose("When touching UI", "Screenshot it", ["s1"], "agents-rule"),
          prose("When no receipt", "Dropped", []),
          prose("When duplicate", "Existing rule", ["s1"]),
          prose("When message receipt", "Use m ids", ["m2"]),
          prose("When third", "Kept", ["S1"]),
          prose("When fourth", "Capped", ["s1"])
        ]
      },
      { signals, messages, existingLessons: [{ mistake: "When duplicate", rule: "Existing rule" }], isRepo: true, surfaces: [] }
    );
    expect(lessons.map((l) => l.lesson.trigger)).toEqual(["When touching UI", "When message receipt", "When third"]);
    expect(lessons[0]!.lesson.form).toBe("agents-rule");
    expect(lessons[1]!.receipts[0]).toMatchObject({ kind: "message", messageId: messages[1]!.id });
  });

  it("only allows the AGENTS.md rung for repos", () => {
    const [lesson] = parseRetroProposals(
      { proposals: [prose("When x", "Do y", ["s1"], "agents-rule")] },
      { signals, messages, existingLessons: [], isRepo: false, surfaces: [] }
    );
    expect(lesson!.lesson.form).toBe("lesson");
  });
});

describe("session retro cascade", () => {
  it("triages on Gemini, writes on Sonnet medium, and queues receipted lessons once", async () => {
    const antigravity = new ScriptedAdapter("antigravity", () =>
      JSON.stringify({ worthIt: true, reason: "Repeated missed typecheck.", focus: ["s1"] })
    );
    const claude = new ScriptedAdapter("claude", (req) => {
      expect(req.prompt).toContain("team playbook");
      expect(req.prompt).toContain("Check surfaces this project already has:");
      return JSON.stringify({
        proposals: [
          {
            mistake: "Said done without running the typecheck",
            receipts: ["s1", "s2"],
            // The global workspace has no check surfaces, so this check drops to a lesson line.
            rung: "check",
            check: { kind: "preflight", surface: "ops/qa/preflight.mjs", rule: "r", message: "m", plantedBug: { input: "i", expect: "e" } },
            whyNotDesign: "The agent decides when it is done.",
            lesson: { trigger: "When finishing a change", rule: "Run typecheck before saying done", why: "Luka had to ask twice.", form: "lesson" }
          }
        ]
      });
    });
    const { req, thread, db } = await createTestApp({ claude, antigravity });

    const res = await req(`/api/threads/${thread.id}/retro`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      retro: { status: string; lessonCount: number; signals: unknown[] };
      items: Array<{ kind: string; payload: Record<string, unknown>; proposedBy: string }>;
    };
    expect(body.retro.status).toBe("done");
    expect(body.retro.lessonCount).toBe(1);
    expect(body.items[0]!.payload).toMatchObject({
      source: "retro", form: "lesson", rule: "Run typecheck before saying done", rung: "prose", demotedFrom: "check", check: null
    });
    expect((body.items[0]!.payload.receipts as unknown[]).length).toBe(2);
    expect(body.items[0]!.proposedBy).toMatch(/Sonnet/);

    expect(antigravity.calls[0]).toMatchObject({ sideQuestion: true, model: "gemini-4-hydrogen", effort: "low" });
    expect(claude.calls[0]).toMatchObject({ sideQuestion: true, model: "sonnet", effort: "medium" });

    // Nothing new since: End session again returns the same retro without model calls.
    const again = (await (await req(`/api/threads/${thread.id}/retro`, { method: "POST" })).json()) as {
      items: unknown[];
    };
    expect(again.items).toEqual([]);
    expect(claude.calls).toHaveLength(1);
    expect(db.listReviewItems({ threadId: thread.id })).toHaveLength(1);

    const latest = (await (await req(`/api/threads/${thread.id}/retro`)).json()) as { retro: { status: string } };
    expect(latest.retro.status).toBe("done");
  });

  it("stops at triage when nothing is playbook-grade", async () => {
    const antigravity = new ScriptedAdapter("antigravity", () => JSON.stringify({ worthIt: false, reason: "Routine." }));
    const claude = new ScriptedAdapter("claude", () => "{}");
    const { req, thread } = await createTestApp({ claude, antigravity });
    const body = (await (await req(`/api/threads/${thread.id}/retro`, { method: "POST" })).json()) as {
      retro: { status: string; reason: string };
    };
    expect(body.retro).toMatchObject({ status: "skipped", reason: "Routine." });
    expect(claude.calls).toHaveLength(0);
  });

  it("waits for capacity instead of spending Claude's last 30%", async () => {
    const antigravity = new ScriptedAdapter("antigravity", () => JSON.stringify({ worthIt: true, reason: "Yes." }));
    const claude = new ScriptedAdapter("claude", () => "{}");
    // Relative to now: a fixed date turns this test red once that moment has passed.
    const resetMs = Date.now() + 2 * 60 * 60_000;
    const resetsAt = new Date(resetMs).toISOString();
    const { req, thread, db } = await createTestApp({ claude, antigravity, claudeLeft: { left: 0.12, resetsAt } });
    const body = (await (await req(`/api/threads/${thread.id}/retro`, { method: "POST" })).json()) as {
      retro: { status: string; retryAfter: string };
    };
    expect(body.retro).toMatchObject({ status: "waiting_capacity", retryAfter: resetsAt });
    expect(claude.calls).toHaveLength(0);

    const due = (now: string) =>
      isRetroDue({ db, thread, hasActiveRun: false, now: new Date(now), idleMs: 0, maxAgeMs: Number.MAX_SAFE_INTEGER });
    expect(due(new Date(resetMs - 60_000).toISOString())).toBe(false);
    expect(due(new Date(resetMs + 60_000).toISOString())).toBe(true);
  });
});

describe("isRetroDue", () => {
  it("waits for idle, skips running threads, and fires again only on new messages", async () => {
    const antigravity = new ScriptedAdapter("antigravity", () => JSON.stringify({ worthIt: false, reason: "No." }));
    const claude = new ScriptedAdapter("claude", () => "{}");
    const { req, thread, db } = await createTestApp({ claude, antigravity });
    const lastAt = Date.parse(db.listMessages(thread.id).at(-1)!.createdAt);
    const at = (minutes: number) => new Date(lastAt + minutes * 60_000);
    const base = { db, thread, idleMs: 20 * 60_000, maxAgeMs: 24 * 60 * 60_000 };

    expect(isRetroDue({ ...base, hasActiveRun: false, now: at(5) })).toBe(false);
    expect(isRetroDue({ ...base, hasActiveRun: true, now: at(30) })).toBe(false);
    expect(isRetroDue({ ...base, hasActiveRun: false, now: at(30) })).toBe(true);
    expect(isRetroDue({ ...base, hasActiveRun: false, now: at(60 * 25) })).toBe(false);

    await req(`/api/threads/${thread.id}/retro`, { method: "POST" });
    expect(isRetroDue({ ...base, hasActiveRun: false, now: at(30) })).toBe(false);

    // Auto-run threads never enter retro scheduling or manual retro
    const autoThread = db.createThread({ workspaceId: thread.workspaceId, title: "Auto", autoRunId: "a1-run" });
    db.addMessage({ threadId: autoThread.id, role: "assistant", agent: "claude", content: "done" });
    expect(isRetroDue({ ...base, thread: autoThread, hasActiveRun: false, now: at(60) })).toBe(false);
    const manualAutoRes = await req(`/api/threads/${autoThread.id}/retro`, { method: "POST" });
    expect(manualAutoRes.status).toBe(409);
  });
});

describe("appendAgentsRule", () => {
  it("adds a Learned rules section once and appends under it", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "luka-agents-"));
    cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
    const file = path.join(root, "AGENTS.md");
    await fs.writeFile(file, "# Rules\n\n- Be kind\n\n## Other\n\ntext\n");

    const lesson = (rule: string) => ({ date: "2026-12-08", mistake: "When shipping", rule });
    expect((await appendAgentsRule({ root, lesson: lesson("Run typecheck first") })).appended).toBe(true);
    expect((await appendAgentsRule({ root, lesson: lesson("Screenshot UI changes") })).appended).toBe(true);
    expect((await appendAgentsRule({ root, lesson: lesson("Run typecheck first") })).appended).toBe(false);

    const text = await fs.readFile(file, "utf8");
    expect(text.match(/## Learned rules/g)).toHaveLength(1);
    expect(text).toContain(
      "## Learned rules\n\n- Run typecheck first _(learned 2026-12-08: When shipping)_\n- Screenshot UI changes _(learned 2026-12-08: When shipping)_\n"
    );
    expect(text.startsWith("# Rules\n\n- Be kind\n\n## Other\n\ntext\n")).toBe(true);
  });
});
