import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase, type MessageRecord } from "../src/db.js";
import { GrokDropPoller, type GitHubDirEntry, type GrokDropFetchLike } from "../src/grokDrop.js";
import { loadConfig, grokDropMode } from "../src/config.js";
import { buildResearchRepairPrompt, parseResearchBlock, researchReplyContext } from "../src/research/block.js";
import { BRIEF_HEADING, CONTRACT_HEADING, briefForPrompt, composeResearchPrompt, parseClaims } from "../src/research/contract.js";
import { ResearchDrop, parseStatusFile, type ResearchDropFiles, type WebhookFetch } from "../src/research/drop.js";
import { indexRowFor, installReportFolder, pickLedgerPrefix } from "../src/research/library.js";
import { handleResearchReply } from "../src/research/reply.js";
import { ResearchService, type ResearchEvent } from "../src/research/service.js";

/**
 * Research runs by the Gemini Grok Bot (ADR 0044, slice 1). Everything the bot writes comes
 * from recorded files in `fixtures/research/`; no test touches the network or a real webhook.
 */

const ROOT = path.resolve(import.meta.dirname, "../../..");
const FIXTURES = path.join(import.meta.dirname, "fixtures/research");
const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES, name));
const MINUTE = 60_000;

type Research = {
  checkLibrary(root?: string): string[];
  buildBrief(root?: string, opts?: { question?: string; today?: string }): string;
};
const loadResearchScript = async () =>
  (await import(pathToFileURL(path.join(ROOT, "ops/research/research.mjs")).href)) as Research;

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

function tmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const BLOCK = [
  "Here is the final prompt.",
  "",
  "````hub-research",
  '{ "title": "Premium motion feel: what makes a hybrid app feel native in 2026", "area": "ux", "topic": "premium-motion-feel", "depth": "standard", "parent": null }',
  "---",
  "Research what makes scrolling and springs in a hybrid app feel native on iOS in 2026.",
  "",
  "```ts",
  "const spring = { stiffness: 300 };",
  "```",
  "````"
].join("\n");

/** An in-memory `hub-drop`: the hub's writes are recorded, the bot's files come from fixtures. */
class FakeDrop implements ResearchDropFiles {
  readonly repo = "kljajic-luka/hub-drop";
  readonly files = new Map<string, Buffer>();
  readonly writes: Array<{ path: string; markdown: string }> = [];

  async writeResearchRequest(input: { id: string; markdown: string }) {
    const requestPath = `research/${input.id}/request.md`;
    this.writes.push({ path: requestPath, markdown: input.markdown });
    this.files.set(requestPath, Buffer.from(input.markdown));
    return { repo: this.repo, requestPath };
  }

  async readResearchFile(p: string) {
    return this.files.get(p) ?? null;
  }

  async listResearchDir(dir: string): Promise<GitHubDirEntry[]> {
    return [...this.files.keys()]
      .filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes("/"))
      .map((p) => ({ name: path.basename(p), path: p, type: "file" }));
  }

  /** The bot's commit: a recorded fixture under `research/<id>/<name>`. */
  bot(id: string, name: string, fixtureName = name) {
    const raw = fixture(fixtureName);
    const content = name === "status.json" ? Buffer.from(raw.toString("utf8").replace("{{id}}", id)) : raw;
    this.files.set(`research/${id}/${name}`, content);
  }
}

function fakeWebhook(opts: { fail?: boolean } = {}) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown>; raw: string }> = [];
  const fetchImpl: WebhookFetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown>, raw: init.body });
    return opts.fail ? { ok: false, status: 502, statusText: "Bad Gateway" } : { ok: true, status: 202, statusText: "Accepted" };
  };
  return { calls, fetchImpl };
}

function setup(opts: { repoRoot?: string | null; webhookFail?: boolean; buildBrief?: (root: string) => Promise<string> } = {}) {
  const db = new HubDatabase(":memory:");
  cleanups.push(() => db.close());
  db.upsertWorkspace({ id: "ws1", name: "luka-ai-hub", path: "/tmp/ws1", kind: "repo" });
  const thread = db.createThread({ workspaceId: "ws1", title: "Motion research" });
  const files = new FakeDrop();
  const hook = fakeWebhook({ fail: opts.webhookFail });
  const clock = { now: Date.parse("2026-12-14T09:00:00Z") };
  const events: Array<{ event: ResearchEvent; status: string }> = [];
  const stagingDir = tmpDir("research-staging-");
  const repoRoot = opts.repoRoot === undefined ? null : opts.repoRoot;
  const make = () =>
    new ResearchService({
      store: db.researchRuns,
      drop: new ResearchDrop({
        files,
        webhookUrl: "https://example.invalid/grok-gemini",
        webhookSecret: "shh",
        webhookAuthHeader: "hmac_t_v1",
        fetch: hook.fetchImpl,
        now: () => clock.now
      }),
      stagingDir,
      repoFor: () => (repoRoot ? { root: repoRoot, name: "luka-ai-hub" } : null),
      buildBrief: opts.buildBrief,
      onChange: (run, event) => events.push({ event, status: run.status }),
      now: () => clock.now
    });
  return { db, thread, files, hook, clock, events, stagingDir, service: make(), make };
}

function block() {
  const parsed = parseResearchBlock(BLOCK);
  if (!parsed.found || !parsed.ok) throw new Error("fixture block should parse");
  return parsed.block;
}

async function submitted(s: ReturnType<typeof setup>) {
  return s.service.submit({ block: block(), threadId: s.thread.id, workspaceId: "ws1", messageId: null, sentBy: "antigravity" });
}

/** A repo whose library has the hub's README (area list, index) and no reports yet. */
function emptyLibrary(): string {
  const root = tmpDir("research-repo-");
  const readme = fs.readFileSync(path.join(ROOT, "docs/research/README.md"), "utf8");
  const lines = readme.split("\n").filter((l) => !/^\| \[.*\]\(\d{4}-\d{2}-\d{2}-/.test(l));
  fs.mkdirSync(path.join(root, "docs/research"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs/research/README.md"), lines.join("\n"));
  return root;
}

describe("hub-research block", () => {
  it("parses a four-backtick block whose prompt holds a code fence", () => {
    const b = block();
    expect(b).toMatchObject({ area: "ux", topic: "premium-motion-feel", depth: "standard", parent: null });
    expect(b.prompt).toContain("```ts\nconst spring = { stiffness: 300 };\n```");
  });

  it("lists every problem in a bad block and asks for one repair", () => {
    const bad = BLOCK.replace('"area": "ux"', '"area": "design"').replace("premium-motion-feel", "motion").replace('"depth": "standard"', '"depth": "ultra"');
    const parsed = parseResearchBlock(bad);
    expect(parsed).toMatchObject({ found: true, ok: false });
    const errors = parsed.found && !parsed.ok ? parsed.errors : [];
    expect(errors.join("\n")).toMatch(/area must be one of/);
    expect(errors.join("\n")).toMatch(/topic must be 2 to 4 words/);
    expect(errors.join("\n")).toMatch(/depth must be "standard" or "max"/);
    expect(buildResearchRepairPrompt(errors)).toContain("Keep the same prompt, word for word");
    expect(parseResearchBlock(`${BLOCK}\n${BLOCK}`)).toMatchObject({ ok: false, errors: ["a reply may hold only one hub-research block"] });
    expect(parseResearchBlock("no block here")).toEqual({ found: false });
  });

  it("checks a deeper run against its parent's topic and the repo's own areas", () => {
    const deeper = BLOCK.replace('"topic": "premium-motion-feel"', '"topic": "premium-motion-feel-scroll"').replace(
      '"parent": null',
      '"parent": "2026-12-14-ux-premium-motion-feel"'
    );
    expect(parseResearchBlock(deeper)).toMatchObject({ ok: true, block: { parent: "2026-12-14-ux-premium-motion-feel" } });
    const unrelated = deeper.replace("premium-motion-feel-scroll", "haptics-feel");
    expect(parseResearchBlock(unrelated)).toMatchObject({ ok: false });
    expect(parseResearchBlock(BLOCK, { areas: ["growth"] })).toMatchObject({ ok: false });
  });

  it("knows a direct answer to Luka from a repair answer and an autonomous turn", () => {
    const msg = (id: string, role: string, extra: Partial<MessageRecord> = {}) =>
      ({ id, threadId: "t", role, agent: role === "assistant" ? "claude" : null, content: "", metadata: null, createdAt: "", ...extra }) as MessageRecord;
    expect(researchReplyContext([msg("u", "user"), msg("a", "assistant")], "a", "claude")).toBe("answer");
    expect(
      researchReplyContext([msg("u", "user"), msg("p", "assistant", { agent: "pm" }), msg("a", "assistant")], "a", "claude")
    ).toBe("autonomous");
    expect(
      researchReplyContext(
        [msg("u", "user"), msg("a1", "assistant"), msg("n", "system", { metadata: { researchRepair: true, speaker: "claude" } }), msg("a", "assistant")],
        "a",
        "claude"
      )
    ).toBe("repair");
  });
});

describe("output contract and claims", () => {
  it("puts the brief under its own heading before the contract", async () => {
    const brief = briefForPrompt((await loadResearchScript()).buildBrief(ROOT, { today: "2026-12-14" }));
    expect(brief).not.toContain("How to report back");
    // The approved prompt is the only question Gemini gets (2026-12-11 live run).
    expect(brief).not.toContain("What to research");
    expect(brief).not.toContain("next improvements worth making");
    expect(brief.startsWith("### The system")).toBe(true);
    expect(brief).toContain("### Already built (do not recommend these again)");
    const sent = composeResearchPrompt("Research motion.", brief);
    expect(sent.indexOf(`## ${BRIEF_HEADING}`)).toBeGreaterThan(0);
    expect(sent.indexOf(`## ${CONTRACT_HEADING}`)).toBeGreaterThan(sent.indexOf(`## ${BRIEF_HEADING}`));
    expect(sent).toContain("| ID | Claim or recommendation | Kind | Confidence | Sources |");
    expect(composeResearchPrompt("Research motion.")).not.toContain(BRIEF_HEADING);
  });

  it("reads the claims table and the ranked recommendations, skipping bad rows", () => {
    const parsed = parseClaims(fixture("report.md").toString("utf8"));
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.claims.map((c) => c.id)).toEqual(["C01", "C02", "C03", "C04", "C05"]);
    expect(parsed.claims[3]).toEqual({
      id: "C04",
      text: "Keep gesture handlers off the main thread | no sync layout",
      kind: "recommendation",
      confidence: "high",
      sources: [2, 3]
    });
    expect(parsed.skipped).toEqual(['C06: kind "opinion" is not fact, recommendation or risk']);
    expect(parsed.recommendations.map((r) => [r.rank, r.claimIds])).toEqual([
      [1, ["C01"]],
      [2, ["C02"]],
      [3, ["C04"]]
    ]);
  });

  it("returns a clear miss when the table is absent or has other columns", () => {
    expect(parseClaims(fixture("report-no-claims.md").toString("utf8"))).toMatchObject({ ok: false, reason: "the report has no claims table" });
    const renamed = fixture("report.md").toString("utf8").replace("| Kind | Confidence |", "| Type | Confidence |");
    expect(parseClaims(renamed)).toMatchObject({ ok: false, reason: expect.stringMatching(/the claims table has the columns/) });
  });
});

describe("research run", () => {
  it("Wake A writes the request with the contract and fires a signed research-start", async () => {
    const s = setup({ repoRoot: ROOT, buildBrief: async (root) => (await loadResearchScript()).buildBrief(root, { today: "2026-12-14" }) });
    const run = await submitted(s);
    expect(run.status).toBe("sent");
    expect(run.briefIncluded).toBe(true);
    expect(s.events).toEqual([{ event: "sent", status: "sent" }]);

    const request = s.files.writes[0];
    expect(request.path).toBe(`research/${run.id}/request.md`);
    expect(request.markdown).toContain("depth: standard");
    expect(request.markdown).toContain(`## ${CONTRACT_HEADING}`);
    expect(request.markdown).toContain(`## ${BRIEF_HEADING}`);
    expect(request.markdown.split("<!-- prompt -->").at(-1)!.trim()).toBe(run.sentPrompt.trim());

    expect(s.hook.calls).toHaveLength(1);
    const call = s.hook.calls[0];
    expect(call.url).toBe("https://example.invalid/grok-gemini");
    expect(call.body).toMatchObject({ kind: "research-start", request_id: run.id, request_path: request.path, depth: "standard" });
    expect(call.raw).not.toContain("Research what makes scrolling");
    const [t, v1] = call.headers["X-Hub-Webhook-Signature"].split(",");
    const ts = t.slice(2);
    expect(v1).toBe(`v1=${createHmac("sha256", "shh").update(`${ts}.${call.raw}`).digest("hex")}`);
  });

  it("keeps collecting while researching, then lands every file of a done run", async () => {
    const repoRoot = emptyLibrary();
    const s = setup({ repoRoot });
    const run = await submitted(s);

    s.clock.now += 5 * MINUTE;
    s.files.bot(run.id, "status.json", "status-researching.json");
    s.files.bot(run.id, "plan.md");
    await s.service.tick();
    let current = s.db.researchRuns.get(run.id)!;
    expect(current).toMatchObject({ status: "researching", planSeen: true, chatUrl: "https://gemini.google.com/app/1a2b3c4d5e6f" });
    expect(current.note).toContain("Researching 38 websites");
    expect(s.hook.calls).toHaveLength(1);

    s.clock.now += 10 * MINUTE; // +15: the first collect
    await s.service.tick();
    s.clock.now += 5 * MINUTE; // +20: not due yet
    await s.service.tick();
    s.clock.now += 5 * MINUTE; // +25: the second collect
    await s.service.tick();
    expect(s.hook.calls.map((c) => c.body.kind)).toEqual(["research-start", "research-collect", "research-collect"]);
    expect(s.hook.calls[1].body.chat_url).toBe("https://gemini.google.com/app/1a2b3c4d5e6f");

    s.files.bot(run.id, "report.md");
    s.files.bot(run.id, "sources.md");
    s.files.bot(run.id, "assets/fig-01-frame-drops.png", "assets/fig-01-frame-drops.png");
    s.files.bot(run.id, "status.json", "status-done.json");
    s.clock.now += 2 * MINUTE;
    await s.service.tick();

    current = s.db.researchRuns.get(run.id)!;
    expect(current).toMatchObject({ status: "ready", folder: "2026-12-14-ux-premium-motion-feel", claimsCount: 5, claimsError: null, ledgerPrefix: "P" });
    expect(s.events.map((e) => e.event)).toEqual(["sent", "researching", "ready"]);
    const dir = current.stagedPath!;
    expect(fs.readdirSync(dir).sort()).toEqual(["assets", "claims.json", "ledger.md", "plan.md", "prompt.md", "report.md", "run.json", "sources.md"]);
    const report = fs.readFileSync(path.join(dir, "report.md"), "utf8");
    expect(report.startsWith('---\ntitle: "Premium motion feel: what makes a hybrid app feel native in 2026"\ndate: 2026-12-14\narea: ux\n')).toBe(true);
    expect(report).toContain("engine: gemini-app/deep-research via grok-gemini\nsent_by: antigravity\n");
    expect(report).toContain(fixture("report.md").toString("utf8").trim());
    expect(fs.readFileSync(path.join(dir, "plan.md"))).toEqual(fixture("plan.md"));
    expect(fs.readFileSync(path.join(dir, "assets/fig-01-frame-drops.png"))).toEqual(fixture("assets/fig-01-frame-drops.png"));
    expect(fs.readFileSync(path.join(dir, "prompt.md"), "utf8")).toContain(run.sentPrompt.trim());
    const ledger = fs.readFileSync(path.join(dir, "ledger.md"), "utf8");
    expect(ledger).toContain("| P01 | Use the native scroll container for long lists | open | Report C01: recommendation, high confidence, sources 1, 2.");
    expect(ledger).toContain("| P04 | Keep gesture handlers off the main thread \\| no sync layout | open |");
    const runJson = JSON.parse(fs.readFileSync(path.join(dir, "run.json"), "utf8")) as Record<string, unknown>;
    expect(runJson).toMatchObject({ chat_url: "https://gemini.google.com/app/1a2b3c4d5e6f", sent_by: "antigravity", thread_id: s.thread.id });
    expect((runJson.wakes as unknown[]).length).toBe(3);

    // The folder passes the library check once it sits in a repo, as slice 2's docs PR puts it.
    installReportFolder(repoRoot, dir, indexRowFor(current, current.folder!, "2026-12-14"));
    expect((await loadResearchScript()).checkLibrary(repoRoot)).toEqual([]);
  });

  it("files a report without a readable claims table and leaves the ledger to the agent", async () => {
    const s = setup();
    const run = await submitted(s);
    s.files.bot(run.id, "report.md", "report-no-claims.md");
    s.files.bot(run.id, "status.json", "status-done.json");
    s.clock.now += 20 * MINUTE;
    await s.service.tick();
    const current = s.db.researchRuns.get(run.id)!;
    expect(current).toMatchObject({ status: "ready", claimsCount: 0, claimsError: "the report has no claims table" });
    const files = fs.readdirSync(current.stagedPath!);
    expect(files).not.toContain("claims.json");
    expect(fs.readFileSync(path.join(current.stagedPath!, "ledger.md"), "utf8")).toContain("drafts the rows by hand");
    // No sources.md from the bot: the report's own Sources section is used.
    expect(fs.readFileSync(path.join(current.stagedPath!, "sources.md"), "utf8")).toContain("Apple Human Interface Guidelines");
  });

  it("fails when nothing starts within 10 minutes", async () => {
    const s = setup();
    const run = await submitted(s);
    s.clock.now += 9 * MINUTE;
    await s.service.tick();
    expect(s.db.researchRuns.get(run.id)!.status).toBe("sent");
    s.clock.now += 1 * MINUTE;
    await s.service.tick();
    expect(s.db.researchRuns.get(run.id)).toMatchObject({ status: "failed", error: expect.stringMatching(/Nothing started 10 minutes/) });
  });

  it("fails when the report is not done 90 minutes after the start", async () => {
    const s = setup();
    const run = await submitted(s);
    s.files.bot(run.id, "status.json", "status-researching.json");
    for (let minute = 5; minute < 90; minute += 5) {
      s.clock.now = Date.parse("2026-12-14T09:00:00Z") + minute * MINUTE;
      await s.service.tick();
    }
    expect(s.db.researchRuns.get(run.id)!.status).toBe("researching");
    s.clock.now = Date.parse("2026-12-14T09:00:00Z") + 90 * MINUTE;
    await s.service.tick();
    expect(s.db.researchRuns.get(run.id)).toMatchObject({ status: "failed", error: expect.stringMatching(/not done 90 minutes/) });
    expect(s.events.at(-1)?.event).toBe("failed");
  });

  it("fails visibly when the bot reports a failure or the wake can't go out", async () => {
    const s = setup();
    const run = await submitted(s);
    s.files.bot(run.id, "status.json", "status-failed.json");
    await s.service.tick();
    expect(s.db.researchRuns.get(run.id)).toMatchObject({ status: "failed", error: expect.stringMatching(/Deep Research is unavailable/) });

    const down = setup({ webhookFail: true });
    const failed = await submitted(down);
    expect(failed).toMatchObject({ status: "failed", error: expect.stringMatching(/Couldn't wake the Gemini Grok Bot: .*502/) });
  });

  it("a restarted hub picks up a run in the middle and lands it", async () => {
    const s = setup();
    const run = await submitted(s);
    s.files.bot(run.id, "status.json", "status-researching.json");
    s.clock.now += 3 * MINUTE;
    await s.service.tick();
    s.service.stop();

    // The hub restarts: a new service on the same database and drop.
    const restarted = s.make();
    s.files.bot(run.id, "report.md");
    s.files.bot(run.id, "status.json", "status-done.json");
    s.clock.now += 30 * MINUTE;
    restarted.start();
    await restarted.tick();
    restarted.stop();
    expect(s.db.researchRuns.get(run.id)).toMatchObject({ status: "ready", claimsCount: 5 });
  });
});

describe("a reply with a hub-research block", () => {
  function replyHarness(s: ReturnType<typeof setup>) {
    const notices: Array<{ content: string; metadata: Record<string, unknown> }> = [];
    const repairs: string[] = [];
    const reply = (text: string, context: "answer" | "repair" | "autonomous") => {
      const messages: MessageRecord[] = [];
      const base = { threadId: s.thread.id, metadata: null, createdAt: "" };
      messages.push({ ...base, id: "u", role: "user", agent: null, content: "send it" } as MessageRecord);
      if (context === "autonomous") messages.push({ ...base, id: "p", role: "assistant", agent: "pm", content: "" } as MessageRecord);
      if (context === "repair") {
        messages.push({ ...base, id: "n", role: "system", agent: "hub", content: "", metadata: notices.at(-1)?.metadata ?? null } as MessageRecord);
      }
      messages.push({ ...base, id: "m", role: "assistant", agent: "claude", content: text } as MessageRecord);
      return handleResearchReply({
        service: s.service,
        text,
        threadId: s.thread.id,
        workspaceId: "ws1",
        messageId: "m",
        agent: "claude",
        messages,
        addNotice: (content, metadata) => notices.push({ content, metadata }),
        requestRepair: async (prompt) => void repairs.push(prompt),
        now: new Date("2026-12-14T09:00:00Z")
      });
    };
    return { notices, repairs, reply };
  }

  it("a bad block gets one repair, then fails visibly", async () => {
    const s = setup();
    const h = replyHarness(s);
    const bad = BLOCK.replace('"area": "ux"', '"area": "design"');
    expect(await h.reply(bad, "answer")).toBe("repair");
    expect(h.repairs).toHaveLength(1);
    expect(h.repairs[0]).toContain("area must be one of");
    expect(h.notices[0].metadata).toMatchObject({ researchRepair: true, speaker: "claude" });

    expect(await h.reply(bad, "repair")).toBe("gave_up");
    expect(h.repairs).toHaveLength(1);
    expect(h.notices[1].content).toMatch(/still unreadable after one repair/);
    expect(s.db.researchRuns.listForThread(s.thread.id)).toEqual([]);
  });

  it("a repaired block is sent; a block from an autonomous turn is not", async () => {
    const s = setup();
    const h = replyHarness(s);
    expect(await h.reply(BLOCK, "autonomous")).toBe("not_sent");
    expect(s.hook.calls).toHaveLength(0);
    expect(await h.reply(BLOCK.replace('"area": "ux"', '"area": "design"'), "answer")).toBe("repair");
    expect(await h.reply(BLOCK, "repair")).toBe("sent");
    expect(s.db.researchRuns.listForThread(s.thread.id)).toHaveLength(1);
    expect(s.hook.calls).toHaveLength(1);
    expect(await h.reply("Just text.", "answer")).toBe("none");
  });
});

describe("switches and the drop client (ADR 0044 decision 13)", () => {
  function withEnv(env: Record<string, string | undefined>, fn: () => void) {
    const keys = ["HUB_GROK_BOT", "HUB_GROK_RESEARCH", "HUB_DROP_REPO", "HUB_DROP_GITHUB_TOKEN", "GROK_BOT_WEBHOOK_URL_GROK_GEMINI", "HUB_RESEARCH_COLLECT_FIRST_MINUTES", "HUB_RESEARCH_TIMEOUT_MINUTES"];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    for (const k of keys) delete process.env[k];
    Object.assign(process.env, env);
    try {
      fn();
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  }

  it("research has its own switch and the Grok personas stay off", () => {
    const cwd = tmpDir("research-config-");
    withEnv({ HUB_DROP_REPO: "kljajic-luka/hub-drop", HUB_DROP_GITHUB_TOKEN: "t" }, () => {
      const off = loadConfig(cwd);
      expect(off.grokResearchEnabled).toBe(false);
      expect(grokDropMode(off)).toBeNull();
    });
    withEnv(
      {
        HUB_GROK_RESEARCH: "on",
        HUB_DROP_REPO: "kljajic-luka/hub-drop",
        HUB_DROP_GITHUB_TOKEN: "t",
        GROK_BOT_WEBHOOK_URL_GROK_GEMINI: "https://example.invalid/g",
        HUB_RESEARCH_COLLECT_FIRST_MINUTES: "20",
        HUB_RESEARCH_TIMEOUT_MINUTES: "120"
      },
      () => {
        const on = loadConfig(cwd);
        expect(on.grokBotEnabled).toBe(false);
        expect(on.grokResearchEnabled).toBe(true);
        expect(on.grokGeminiWebhookUrl).toBe("https://example.invalid/g");
        expect([on.researchCollectFirstMinutes, on.researchCollectEveryMinutes, on.researchTimeoutMinutes]).toEqual([20, 10, 120]);
        expect(grokDropMode(on)).toEqual({ personas: false, research: true });
      }
    );
    withEnv({ HUB_GROK_BOT: "on", HUB_DROP_REPO: "kljajic-luka/hub-drop", HUB_DROP_GITHUB_TOKEN: "t" }, () => {
      expect(grokDropMode(loadConfig(cwd))).toEqual({ personas: true, research: false });
    });
  });

  it("a research-only drop client never reads replies/, and only touches research/", async () => {
    const db = new HubDatabase(":memory:");
    cleanups.push(() => db.close());
    db.upsertWorkspace({ id: "ws1", name: "hub", path: "/tmp/ws1", kind: "repo" });
    db.createGrokRequest({
      id: "old-1",
      workspaceId: "ws1",
      personaId: "grok-pm",
      personaHandle: "@grok-pm",
      personaRole: "PM",
      prompt: "left over from before #87",
      packedPrompt: "",
      resultPath: "replies/old-1.md"
    });
    const urls: string[] = [];
    const status = Buffer.from(fixture("status-researching.json").toString("utf8").replace("{{id}}", "r1")).toString("base64");
    const fetchImpl: GrokDropFetchLike = async (url, init) => {
      urls.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
      const ok = (body: unknown) => ({ status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
      if (url.endsWith("/research/r1/status.json")) return ok({ type: "file", encoding: "base64", content: status });
      if (init?.method === "PUT") return ok({});
      return { status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
    };
    const poller = new GrokDropPoller({ repo: "kljajic-luka/hub-drop", token: "t", db, replies: false, fetch: fetchImpl, onReply: async () => undefined });
    expect(await poller.pollOnce({ force: true })).toMatchObject({ polled: false });
    poller.start();
    expect(poller.status().running).toBe(false);

    const files = new ResearchDrop({ files: poller });
    const read = await files.readStatus("r1");
    expect(read).toMatchObject({ ok: true, status: { state: "researching" } });
    await poller.writeResearchRequest({ id: "r1", markdown: "# request" });
    await expect(poller.readResearchFile("replies/old-1.md")).rejects.toThrow(/Invalid research file path/);
    await expect(poller.readResearchFile("research/r1/../../replies/x.md")).rejects.toThrow(/Invalid research file path/);
    await expect(poller.writeResearchRequest({ id: "../x", markdown: "" })).rejects.toThrow(/Invalid research run id/);
    expect(urls.some((u) => u.includes("/replies"))).toBe(false);
    expect(urls).toContain("PUT /repos/kljajic-luka/hub-drop/contents/research/r1/request.md");
  });

  it("keeps only a Gemini chat link from status.json", () => {
    const parsed = parseStatusFile(JSON.stringify({ state: "researching", chat_url: "https://evil.example/x", note: "a\nb" }));
    expect(parsed).toMatchObject({ ok: true, status: { chatUrl: null, note: "a b" } });
    expect(parseStatusFile("{")).toMatchObject({ ok: false });
    expect(parseStatusFile(JSON.stringify({ state: "thinking" }))).toMatchObject({ ok: false });
  });

  it("picks a ledger prefix no other ledger uses", () => {
    expect(pickLedgerPrefix(["S", "M", "R", "B", "H"], "ux", "premium-motion-feel")).toBe("P");
    expect(pickLedgerPrefix(["S", "M", "R", "B", "H", "P"], "ux", "premium-motion-feel")).toBe("U");
    expect(pickLedgerPrefix(["P", "M", "F", "U"], "ux", "premium-motion-feel")).toBe("PU");
  });
});
