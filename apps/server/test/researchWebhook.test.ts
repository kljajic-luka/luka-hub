import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { grokWebhookHeaders } from "@luka-ai-hub/core";
import { loadConfig } from "../src/config.js";
import { HubDatabase } from "../src/db.js";
import type { GitHubDirEntry } from "../src/grokDrop.js";
import { parseResearchBlock } from "../src/research/block.js";
import {
  ResearchDrop,
  redactWebhookUrl,
  webhookUrlProblem,
  type ResearchDropFiles,
  type WebhookFetch
} from "../src/research/drop.js";
import { buildResearchGuidanceHint } from "../src/research/guidance.js";
import { ResearchService } from "../src/research/service.js";

/**
 * The webhook setting for the Gemini Grok Bot (ADR 0044). Reproduces the first live run
 * on 2026-12-11: `.env` held placeholder text, the hub wrote `request.md` to hub-drop,
 * counted the run, and failed with Node's "Failed to parse URL from <…>", echoing the
 * setting into the card. A real webhook URL carries its key in the path.
 */

const PLACEHOLDER = "<the Gemini automation's webhook URL>";
const REAL = "https://api2.cursor.sh/automations/webhook/SECRETPATH123";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

class FakeDrop implements ResearchDropFiles {
  readonly repo = "kljajic-luka/hub-drop";
  readonly files = new Map<string, Buffer>();
  readonly writes: string[] = [];
  async writeResearchRequest(input: { id: string; markdown: string }) {
    const requestPath = `research/${input.id}/request.md`;
    this.writes.push(requestPath);
    this.files.set(requestPath, Buffer.from(input.markdown));
    return { repo: this.repo, requestPath };
  }
  async readResearchFile(p: string) {
    return this.files.get(p) ?? null;
  }
  async listResearchDir(): Promise<GitHubDirEntry[]> {
    return [];
  }
}

type Answer = { status: number } | { throws: (url: string) => Error };

const ROOT = path.resolve(import.meta.dirname, "../../..");

function setup(initialUrl: string | undefined, opts: { brief?: { text: string } } = {}) {
  const db = new HubDatabase(":memory:");
  cleanups.push(() => db.close());
  db.upsertWorkspace({ id: "ws1", name: "luka-ai-hub", path: "/tmp/ws1", kind: "repo" });
  const thread = db.createThread({ workspaceId: "ws1", title: "Webhook test" });
  const files = new FakeDrop();
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const env = { url: initialUrl, answer: { status: 202 } as Answer };
  const fetchImpl: WebhookFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
    if ("throws" in env.answer) throw env.answer.throws(url);
    const { status } = env.answer;
    return { ok: status < 300, status, statusText: status === 401 ? "Unauthorized" : "Accepted" };
  };
  const clock = { now: Date.parse("2026-12-11T13:01:19Z") };
  /** A hub started with whatever `.env` says right now. */
  const make = () =>
    new ResearchService({
      store: db.researchRuns,
      drop: new ResearchDrop({ files, webhookUrl: env.url, webhookSecret: "shh", webhookAuthHeader: "hmac_t_v1", fetch: fetchImpl, now: () => clock.now }),
      stagingDir: fs.mkdtempSync(path.join(os.tmpdir(), "research-webhook-")),
      repoFor: () => (opts.brief ? { root: ROOT, name: "luka-ai-hub" } : null),
      ...(opts.brief ? { buildBrief: async () => opts.brief!.text } : {}),
      now: () => clock.now
    });
  const parsed = parseResearchBlock(
    [
      "````hub-research",
      '{ "title": "Cloud agent browsers: can a Cursor automation keep a Google sign-in?", "area": "agents", "topic": "cloud-agent-google-signin", "depth": "standard", "parent": null }',
      "---",
      "How do cloud coding-agent automations handle persistent browser sessions?",
      "````"
    ].join("\n")
  );
  if (!parsed.found || !parsed.ok) throw new Error("block should parse");
  const block = parsed.block;
  const submit = (service: ResearchService) =>
    service.submit({ block, threadId: thread.id, workspaceId: "ws1", messageId: null, sentBy: "claude" });
  return { db, files, calls, env, make, submit };
}

describe("the Gemini bot's webhook setting", () => {
  it("names what is wrong with the setting, and accepts only an https URL", () => {
    expect(webhookUrlProblem(undefined)).toMatch(/GROK_BOT_WEBHOOK_URL_GROK_GEMINI is not set/);
    expect(webhookUrlProblem("  ")).toMatch(/is not set/);
    expect(webhookUrlProblem(PLACEHOLDER)).toMatch(/is not a URL \(it still holds placeholder text\)/);
    expect(webhookUrlProblem("api2.cursor.sh/automations/webhook/x")).toMatch(/is not a URL: paste/);
    expect(webhookUrlProblem("http://api2.cursor.sh/automations/webhook/x")).toMatch(/must be an https:\/\/ URL/);
    expect(webhookUrlProblem(REAL)).toBeNull();
  });

  it("the placeholder stops the run before hub-drop: nothing written, nothing counted (the 2026-12-11 failure)", async () => {
    const s = setup(PLACEHOLDER);
    const service = s.make();
    expect(service.problem).toMatch(/placeholder/);
    const run = await s.submit(service);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/^Not sent: GROK_BOT_WEBHOOK_URL_GROK_GEMINI in \.env is not a URL/);
    expect(run.error).toMatch(/no Gemini usage was spent.*Collect again/);
    expect(run.error).not.toContain("Failed to parse URL");
    expect(s.files.writes).toEqual([]);
    expect(s.calls).toEqual([]);
    expect(service.weeklyRunCount()).toBe(0);
  });

  it("after the fix and a relaunch, Collect again writes the request and wakes the bot once", async () => {
    const s = setup(PLACEHOLDER);
    const run = await s.submit(s.make());

    s.env.url = REAL;
    const fixed = s.make();
    expect(fixed.problem).toBeNull();
    const resent = await fixed.collectAgain(run.id);
    expect(resent).toMatchObject({ status: "sent", error: null });
    expect(s.files.writes).toEqual([`research/${run.id}/request.md`]);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]).toMatchObject({ url: REAL, body: { kind: "research-start", request_id: run.id } });
    expect(fixed.weeklyRunCount()).toBe(1);
  });

  it("a run the bot never got is resent with today's brief, not the one stored when it stopped", async () => {
    const brief = { text: "# Research brief\n\n## What to research\n\nThe next improvements.\n\n## The system\n\nOld system line.\n" };
    const s = setup(PLACEHOLDER, { brief });
    const run = await s.submit(s.make());
    expect(run.sentPrompt).toContain("Old system line.");

    brief.text = "# Research brief\n\n## What to research\n\nThe next improvements.\n\n## The system\n\nNew system line.\n";
    s.env.url = REAL;
    const resent = await s.make().collectAgain(run.id);
    expect(resent.status).toBe("sent");
    expect(resent.sentPrompt).toContain("New system line.");
    expect(resent.sentPrompt).not.toContain("Old system line.");
    expect(resent.sentPrompt).not.toContain("What to research");
    expect(resent.sentPrompt.startsWith(run.agentPrompt)).toBe(true);
    const request = s.files.files.get(`research/${run.id}/request.md`)!.toString("utf8");
    expect(request).toContain("New system line.");
  });

  it("Collect again with the setting still broken fails the same clear way", async () => {
    const s = setup(undefined);
    const run = await s.submit(s.make());
    const again = await s.make().collectAgain(run.id);
    expect(again.error).toMatch(/^Not sent: GROK_BOT_WEBHOOK_URL_GROK_GEMINI is not set/);
    expect(s.calls).toEqual([]);
  });

  it("never shows the webhook's secret path in an error", async () => {
    const s = setup(REAL);
    s.env.answer = { throws: (url) => new TypeError(`fetch failed: connect ETIMEDOUT ${url}`) };
    const run = await s.submit(s.make());
    expect(run.status).toBe("failed");
    expect(run.error).toContain("https://api2.cursor.sh/…");
    expect(run.error).not.toContain("SECRETPATH123");
    expect(redactWebhookUrl(`bad ${PLACEHOLDER}`, PLACEHOLDER)).toBe("bad <webhook URL>");
  });

  it("a refused signature points at the bot's own webhook key", async () => {
    const s = setup(REAL);
    s.env.answer = { status: 401 };
    const run = await s.submit(s.make());
    expect(run.error).toMatch(/answered 401 Unauthorized: .*Copy auth header.*GROK_BOT_WEBHOOK_SECRET_GROK_GEMINI=/);
    expect(s.make().weeklyRunCount()).toBe(0);
  });

  it("sends the automation's own key as pasted from Copy auth header, never the shared HMAC signature", async () => {
    const pasted = "Authorization: Bearer crsr_abc123";
    expect(grokWebhookHeaders({ rawBody: "{}", secret: pasted, authHeader: "hmac_t_v1", nowMs: 0 }).headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer crsr_abc123"
    });
    expect(grokWebhookHeaders({ rawBody: "{}", secret: " bearer crsr_abc123 ", nowMs: 0 }).headers?.Authorization).toBe("Bearer crsr_abc123");
    // The personas' HMAC mode is untouched.
    expect(grokWebhookHeaders({ rawBody: "{}", secret: "shh", authHeader: "hmac_t_v1", nowMs: 0 }).headers).toHaveProperty("X-Hub-Webhook-Signature");

    const seen: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const drop = new ResearchDrop({
      files: new FakeDrop(),
      webhookUrl: REAL,
      webhookSecret: pasted,
      webhookAuthHeader: "hmac_t_v1",
      fetch: async (_url, init) => {
        seen.push({ headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
        return { ok: true, status: 200, statusText: "OK" };
      }
    });
    await drop.wakeCheck("check-2026-12-11-abcdef");
    expect(seen[0].headers.Authorization).toBe("Bearer crsr_abc123");
    expect(seen[0].headers).not.toHaveProperty("X-Hub-Webhook-Signature");
    // The automation hands `context` to its agent with the prompt.
    expect(seen[0].body.context).toMatch(/connection check check-2026-12-11-abcdef.*never start research/);
  });

  it("the connection check wakes the bot without a request or a run, and reads its answer", async () => {
    const s = setup(REAL);
    const service = s.make();
    const check = await service.startCheck();
    expect(check).toMatchObject({ ok: true, error: null, id: expect.stringMatching(/^check-2026-12-11-[0-9a-f]{6}$/) });
    expect(s.calls[0].body).toMatchObject({ kind: "research-check", request_id: check.id, status_path: `research/${check.id}/status.json` });
    expect(s.files.writes).toEqual([]);
    expect(service.weeklyRunCount()).toBe(0);
    expect(await service.readCheck(check.id)).toBeNull();

    s.files.files.set(
      `research/${check.id}/status.json`,
      Buffer.from(JSON.stringify({ request_id: check.id, state: "done", chat_url: null, note: "Signed in. Deep Research offered.", updated_at: "2026-12-11T13:05:00Z" }))
    );
    expect(await service.readCheck(check.id)).toMatchObject({ ok: true, status: { state: "done", note: "Signed in. Deep Research offered." } });
    await expect(service.readCheck("../replies/x")).rejects.toThrow(/Invalid connection check id/);

    const broken = setup(PLACEHOLDER).make();
    expect(await broken.startCheck()).toMatchObject({ ok: false, error: expect.stringMatching(/placeholder/) });
  });

  it("tells the agent the setup isn't ready before it offers to send", () => {
    const base = { areas: ["agents"], repoHasLibrary: true, repoName: "luka-ai-hub" };
    expect(buildResearchGuidanceHint(base)).not.toContain("NOT READY");
    expect(buildResearchGuidanceHint({ ...base, problem: webhookUrlProblem(PLACEHOLDER) })).toMatch(/NOT READY: .*placeholder/);
  });

  it("the Gemini bot can have its own webhook key, else it shares the personas' one", () => {
    const keys = ["GROK_BOT_WEBHOOK_SECRET_GROK_GEMINI", "GROK_BOT_WEBHOOK_AUTH_HEADER_GROK_GEMINI"];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "research-webhook-config-"));
    try {
      for (const k of keys) delete process.env[k];
      expect(loadConfig(cwd)).toMatchObject({ grokGeminiWebhookSecret: undefined, grokGeminiWebhookAuthHeader: undefined });
      process.env.GROK_BOT_WEBHOOK_SECRET_GROK_GEMINI = " own-key ";
      process.env.GROK_BOT_WEBHOOK_AUTH_HEADER_GROK_GEMINI = "Authorization";
      expect(loadConfig(cwd)).toMatchObject({ grokGeminiWebhookSecret: "own-key", grokGeminiWebhookAuthHeader: "Authorization" });
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });
});
