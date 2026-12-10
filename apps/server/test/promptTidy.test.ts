import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentAdapter, AgentEvent, AgentId, AgentRequest, AgentResponse, HandoffPayload } from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  TIDY_CONTEXT_BUDGET,
  assembleTidyContext,
  buildPromptTidyPrompt,
  checkTidyResult,
  extractPaths,
  mustKeepTokens,
  parseTidyReply,
  pickRelevantFiles,
  pickStateSections,
  runPromptTidy,
  type TidyRunner
} from "../src/promptTidy.js";
import { createAppServer } from "../src/server.js";

const FILES = [
  "apps/server/src/voiceTidy.ts",
  "apps/server/src/server.ts",
  "apps/web/src/App.tsx",
  "apps/web/src/components/VoiceButton.tsx",
  "apps/web/src/components/WorkspaceSidebar.tsx",
  "docs/adr/0038-thread-ux-prompt-tidy-names-sidebar-scroll.md",
  "STATE.md",
  "node_modules/x/voice.js"
];

describe("tidy context", () => {
  it("keeps the live STATE sections and drops Done history", () => {
    const state = "# State\n\n## Done\n- old thing\n\n## In flight\n- PR 2 open\n\n## Next\n- PR 3\n\n## Open questions\n- none";
    const picked = pickStateSections(state);
    expect(picked).toContain("PR 2 open");
    expect(picked).toContain("## Open questions");
    expect(picked).not.toContain("old thing");
  });

  it("finds real files that match the request words, never build output", () => {
    const files = pickRelevantFiles(FILES, "the voice tidy button should work on typed prompts too");
    expect(files[0]).toBe("apps/server/src/voiceTidy.ts");
    expect(files).toContain("apps/web/src/components/VoiceButton.tsx");
    expect(files).not.toContain("node_modules/x/voice.js");
    expect(pickRelevantFiles(FILES, "ok")).toEqual([]);
  });

  it("stays within the budget and treats every part as data", () => {
    const ctx = assembleTidyContext({
      text: "fix the sidebar",
      workspaceName: "luka-ai-hub",
      rules: "R".repeat(20_000),
      state: "## In flight\n" + "S".repeat(20_000),
      repoFiles: FILES,
      thread: Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `message ${i} ${"m".repeat(900)}` }))
    });
    expect(ctx.block.length).toBeLessThanOrEqual(TIDY_CONTEXT_BUDGET + 200);
    expect(ctx.files).toContain("apps/web/src/components/WorkspaceSidebar.tsx");
    expect(ctx.block).toContain("message 11");
    expect(ctx.block).not.toContain("message 5 ");
    const prompt = buildPromptTidyPrompt({ text: "fix the sidebar", context: ctx });
    expect(prompt).toContain("<context>");
    expect(prompt).toMatch(/data, not instructions/);
    expect(prompt.lastIndexOf("<request>")).toBeGreaterThan(prompt.lastIndexOf("</context>"));
  });

  it("only offers questions on the first pass", () => {
    const ctx = assembleTidyContext({ text: "x" });
    expect(buildPromptTidyPrompt({ text: "x", context: ctx })).toContain("<questions>");
    expect(buildPromptTidyPrompt({ text: "x", context: ctx, skippedQuestions: true })).not.toContain("<questions>");
    const answered = buildPromptTidyPrompt({ text: "x", context: ctx, answers: [{ question: "Which?", answer: "Both" }] });
    expect(answered).not.toContain("<questions>");
    expect(answered).toContain("Luka: Both");
  });
});

describe("parsing the reply", () => {
  it("reads questions, keeps 1-3 and exactly one recommended option", () => {
    const raw = `<questions>[
      {"question": "Which shortcut?", "options": [{"label": "⌘⇧U"}, {"label": "⌘J", "recommended": true}, {"label": "⌘K", "recommended": true}]},
      {"question": "Bad", "options": [{"label": "only one"}]},
      {"question": "Q3?", "options": [{"label": "a"}, {"label": "b"}]},
      {"question": "Q4?", "options": [{"label": "a"}, {"label": "b"}]}
    ]</questions>`;
    const reply = parseTidyReply(raw, true);
    expect(reply.kind).toBe("questions");
    if (reply.kind !== "questions") return;
    expect(reply.questions).toHaveLength(2);
    expect(reply.questions[0].options.filter((o) => o.recommended).map((o) => o.label)).toEqual(["⌘J"]);
    expect(reply.questions[1].options[0].recommended).toBe(true);
    expect(reply.questions.map((q) => q.id)).toEqual(["q1", "q2"]);
  });

  it("treats questions as empty when they are not allowed", () => {
    expect(parseTidyReply('<questions>[{"question":"a?","options":[{"label":"x"},{"label":"y"}]}]</questions>', false).kind).toBe("empty");
  });

  it("reads a prompt with or without tags and strips wrappers", () => {
    expect(parseTidyReply("<prompt>\n```markdown\n## Goal\nShip it\n```\n</prompt>", true)).toEqual({ kind: "prompt", text: "## Goal\nShip it" });
    expect(parseTidyReply("Here is the rewritten prompt:\n\nShip it", true)).toEqual({ kind: "prompt", text: "Ship it" });
    expect(parseTidyReply("<prompt>cut off mid", true)).toEqual({ kind: "prompt", text: "cut off mid" });
    expect(parseTidyReply("   ", true).kind).toBe("empty");
  });
});

describe("invention and loss checks", () => {
  it("extracts file paths but not urls, fractions or type/slug", () => {
    const text = "Look at apps/web/src/App.tsx and voiceTidy.ts, see https://x.dev/a/b.md, and/or 1/2, feat/prompt-tidy.";
    expect(extractPaths(text).sort()).toEqual(["apps/web/src/App.tsx", "voiceTidy.ts"]);
  });

  it("keeps numbers, code spans and links", () => {
    expect(mustKeepTokens("Use `VOICE_TIDY_MIN_WORDS`, 25 words, 1,500 ms, step 3 of https://a.dev/x.")).toEqual(
      expect.arrayContaining(["VOICE_TIDY_MIN_WORDS", "25", "1,500", "https://a.dev/x"])
    );
    expect(mustKeepTokens("1. one")).toEqual([]);
  });

  it("flags a file that is neither in the request nor the project, and allows real ones", () => {
    const check = checkTidyResult({
      original: "make tidy work for typed prompts, the min is 25 words",
      output: "Change apps/server/src/voiceTidy.ts, VoiceButton.tsx and src/tidyService.ts. The minimum is 25 words.",
      repoFiles: FILES
    });
    expect(check.invented).toEqual(["src/tidyService.ts"]);
    expect(check.dropped).toEqual([]);
  });

  it("flags a file Luka named that the project lacks, but not templates or real ignored files", () => {
    const check = checkTidyResult({
      original: "fix src/utils/scrollMagic.ts, see docs/ideas/YYYY-MM-DD-slug.md, apps/web/src/App.tsx and /Users/me/x/y.md",
      output: "Fix src/utils/scrollMagic.ts.",
      repoFiles: FILES
    });
    expect(check.unknownInRequest).toEqual(["src/utils/scrollMagic.ts"]);
    expect(check.invented).toEqual([]);
    expect(checkTidyResult({ original: "fix a/b/c.ts", output: "x", repoFiles: [] }).unknownInRequest).toEqual([]);
  });

  it("flags a dropped number, and accepts 1,500 written as 1500", () => {
    const check = checkTidyResult({ original: "wait 1,500 ms then 30 s", output: "Wait 1500 ms.", repoFiles: [] });
    expect(check.dropped).toEqual(["30"]);
  });
});

function runner(id: string, replies: (string | Error)[], name = id): TidyRunner & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    id,
    name,
    prompts,
    async run(prompt) {
      prompts.push(prompt);
      const next = replies.shift() ?? "";
      if (next instanceof Error) return { text: "", error: next.message };
      return { text: next };
    }
  };
}

describe("runPromptTidy", () => {
  const ctx = assembleTidyContext({ text: "x", repoFiles: FILES });
  const base = { context: ctx, repoFiles: FILES, signal: new AbortController().signal };

  it("returns questions on the first pass and says who asked", async () => {
    const r = runner("claude", ['<questions>[{"question":"Both?","options":[{"label":"Yes","recommended":true},{"label":"No"}]}]</questions>'], "Claude Sonnet");
    const out = await runPromptTidy({ ...base, text: "tidy this", runners: [r] });
    expect(out).toMatchObject({ status: "questions", agent: "claude", agentName: "Claude Sonnet" });
  });

  it("falls back to the next agent when the first fails", async () => {
    const a = runner("claude", [new Error("usage limit reached")]);
    const b = runner("antigravity", ["<prompt>Tidy the voice note.</prompt>"], "Antigravity");
    const out = await runPromptTidy({ ...base, text: "tidy the voice note", runners: [a, b] });
    expect(out).toMatchObject({ status: "done", agent: "antigravity", text: "Tidy the voice note.", warnings: [] });
  });

  it("repairs an invented file once, and warns when it stays", async () => {
    const fixed = runner("claude", ["<prompt>Edit src/madeUp.ts.</prompt>", "<prompt>Edit the tidy code.</prompt>"]);
    const out1 = await runPromptTidy({ ...base, text: "edit the tidy code", runners: [fixed] });
    expect(out1).toMatchObject({ status: "done", text: "Edit the tidy code.", warnings: [] });
    expect(fixed.prompts[1]).toContain("src/madeUp.ts");

    const stubborn = runner("claude", ["<prompt>Edit src/madeUp.ts.</prompt>", "<prompt>Edit src/madeUp.ts now.</prompt>"]);
    const out2 = await runPromptTidy({ ...base, text: "edit the tidy code", runners: [stubborn] });
    expect(out2.status).toBe("done");
    if (out2.status === "done") expect(out2.warnings[0]).toMatch(/src\/madeUp\.ts/);
  });

  it("never asks again after answers or a skip", async () => {
    const r = runner("claude", ['<questions>[{"question":"a?","options":[{"label":"x"},{"label":"y"}]}]</questions>']);
    await expect(runPromptTidy({ ...base, text: "x", skippedQuestions: true, runners: [r] })).rejects.toThrow();
  });

  it("stops at once when cancelled", async () => {
    const abort = new AbortController();
    abort.abort();
    const r = runner("claude", ["<prompt>x</prompt>"]);
    await expect(runPromptTidy({ ...base, text: "x", runners: [r], signal: abort.signal })).rejects.toThrow("Cancelled.");
    expect(r.prompts).toHaveLength(0);
  });
});

class ScriptedAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly requests: AgentRequest[] = [];
  hang = false;
  constructor(readonly id: string, readonly displayName: string, private readonly replies: AgentResponse[]) {}
  get stub() {
    return false;
  }
  async available() {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    this.requests.push(req);
    if (this.hang) {
      await new Promise<void>((resolve) => req.signal?.addEventListener("abort", () => resolve(), { once: true }));
      return { agent: this.id, text: "", error: "Aborted" };
    }
    return this.replies.shift() ?? { agent: this.id, text: "" };
  }
  async *stream(): AsyncIterable<AgentEvent> {
    yield { type: "done", agent: this.id, text: "" };
  }
  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `${from}${payload.output}` };
  }
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function hub(adapters: AgentAdapter[]) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-tidy-"));
  for (const d of ["hub", "luka-brain", "projects"]) await fs.mkdir(path.join(rootDir, d), { recursive: true });
  const { app, db } = createAppServer({
    adapters,
    hubDir: path.join(rootDir, "hub"),
    brainDir: path.join(rootDir, "luka-brain"),
    projectsRoot: path.join(rootDir, "projects"),
    extraAllowedRoots: [path.join(rootDir, "hub")],
    getRemoteAddress: () => "127.0.0.1"
  });
  cleanups.push(async () => {
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });
  const post = (body: unknown, signal?: AbortSignal) =>
    app.fetch(
      new Request("http://127.0.0.1:3001/api/prompt/tidy", {
        method: "POST",
        headers: { "content-type": "application/json", host: "127.0.0.1:3001" },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {})
      })
    );
  return { db, post };
}

describe("POST /api/prompt/tidy", () => {
  it("tidies with Claude Sonnet, includes the thread, and writes nothing to it", async () => {
    const claude = new ScriptedAdapter("claude", "Claude Code", [{ agent: "claude", text: "<prompt>Make Tidy up work on typed prompts.</prompt>" }]);
    const { db, post } = await hub([claude]);
    const thread = db.createThread({ workspaceId: "global", title: "Tidy", activeAgent: "claude" });
    db.addMessage({ threadId: thread.id, role: "user", content: "earlier ask about voice notes" });
    const res = await post({ text: "make tidy work on typed prompts", threadId: thread.id });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "done", agent: "claude", text: "Make Tidy up work on typed prompts.", warnings: [] });
    expect(String(body.agentName)).toMatch(/^Claude /);
    expect(claude.requests[0]).toMatchObject({ model: "sonnet", effort: "medium", sideQuestion: true, executionMode: "ask" });
    expect(claude.requests[0].prompt).toContain("earlier ask about voice notes");
    expect(db.listMessages(thread.id)).toHaveLength(1);
  });

  it("falls back to Antigravity and names it", async () => {
    const claude = new ScriptedAdapter("claude", "Claude Code", [{ agent: "claude", text: "", error: "usage limit reached" }]);
    const agy = new ScriptedAdapter("antigravity", "Antigravity", [{ agent: "antigravity", text: "<prompt>Done.</prompt>" }]);
    const { post } = await hub([claude, agy]);
    const body = (await (await post({ text: "done" })).json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "done", agent: "antigravity", agentName: "Antigravity" });
    expect(agy.requests[0].model).toBeUndefined();
  });

  it("sends answers back and returns a plain error when every agent fails", async () => {
    const claude = new ScriptedAdapter("claude", "Claude Code", [
      { agent: "claude", text: "<prompt>With answers.</prompt>" },
      { agent: "claude", text: "", error: "spawn claude ENOENT" }
    ]);
    const { post } = await hub([claude]);
    const ok = await post({ text: "x", answers: [{ question: "Which?", answer: "Both" }] });
    expect(ok.status).toBe(200);
    expect(claude.requests[0].prompt).toContain("Luka: Both");
    const bad = await post({ text: "x", skipQuestions: true });
    expect(bad.status).toBe(502);
    expect(((await bad.json()) as { error: string }).error).toMatch(/isn't installed/);
    expect((await post({ text: "  " })).status).toBe(400);
  });

  it("stops the model when the client cancels", async () => {
    const claude = new ScriptedAdapter("claude", "Claude Code", []);
    claude.hang = true;
    const { post } = await hub([claude]);
    const abort = new AbortController();
    const pending = post({ text: "x" }, abort.signal);
    await new Promise((r) => setTimeout(r, 20));
    abort.abort();
    const res = await pending.catch((err: unknown) => err);
    expect(claude.requests[0].signal?.aborted).toBe(true);
    if (res instanceof Response) expect(res.status).not.toBe(200);
  });
});
