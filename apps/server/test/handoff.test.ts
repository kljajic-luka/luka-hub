import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AgentAdapter, AgentEvent, AgentRequest, AgentResponse } from "@luka-ai-hub/core";
import { afterEach, expect, it } from "vitest";
import { createAppServer } from "../src/server.js";
import type { HandoffSeamPayload } from "../src/handoff/types.js";

/** A plan long enough that the old 1,500-token brief could not carry it, ending in a question card. */
const PLAN = Array.from({ length: 120 }, (_, i) => `Plan step ${i + 1}: change module ${i + 1} and run its checks.`).join("\n");
const PLAN_REPLY = `${PLAN}\n\n\`\`\`hub-questions\n${JSON.stringify([{
  question: "Which slice first?",
  options: [{ label: "Server first", recommended: true }, { label: "Web first" }]
}])}\n\`\`\``;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hub-handoff-http-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const hub = path.join(dir, "hub");
  const repo = path.join(dir, "repo");
  await Promise.all([mkdir(repo), mkdir(hub)]);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-b", "main");
  git("config", "user.name", "Handoff Test");
  git("config", "user.email", "handoff@example.invalid");
  await writeFile(path.join(repo, "index.ts"), "export const version = 1;\n");
  await writeFile(path.join(repo, ".gitignore"), ".hub/\n");
  git("add", ".");
  git("commit", "-m", "base");
  const requests: [string, AgentRequest][] = [];
  const adapters: AgentAdapter[] = ["claude", "antigravity", "codex"].map((id) => {
    const send = async (req: AgentRequest): Promise<AgentResponse> => {
      requests.push([id, req]);
      if (req.prompt === "Fail") return { agent: id, text: "", error: "Full failure trace\n" + "stack frame\n".repeat(600) };
      return {
        agent: id, text: req.prompt === "Anchor" ? "OUTGOING RATIONALE" : req.prompt === "Plan" ? PLAN_REPLY : `Completed by ${id}`,
        conversationId: req.conversationId ?? `${id}-${requests.length}`,
        contextUsage: { usedTokens: 23_000, source: id }
      };
    };
    return {
      id, displayName: id, capabilities: ["code"], mode: "cli", stub: false,
      available: async () => true, send,
      async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
        const response = await send(req);
        yield { ...response, type: response.error ? "error" : "done" };
      },
      handoff: async () => ({ agent: id, text: "" })
    };
  });
  const dbPath = path.join(hub, "test.sqlite");
  const { db, server } = createAppServer({ adapters, hubDir: hub, brainDir: hub, projectsRoot: dir, dbPath });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Missing server address");
  const url = `http://127.0.0.1:${addr.port}`;
  const ws = db.upsertWorkspace({ id: "repo", kind: "repo", name: "Fixture", path: repo });
  const thread = db.createThread({ workspaceId: ws.id, title: "Handoff fixture", activeAgent: "claude" });
  const post = (route: string, body: object) => fetch(url + route, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const chat = async (agent: string, prompt: string, opts = {}) => {
    const response = await post("/api/chat", { threadId: thread.id, agent, prompt, ...opts });
    return { status: response.status, ...(await response.json()) } as { status: number; handoff?: HandoffSeamPayload };
  };
  const threadUrl = `/api/threads/${thread.id}`;
  const preview = async (to: string, intent?: string) => {
    const res = await fetch(`${url}${threadUrl}/handoff-preview?to=${to}${intent ? `&intent=${intent}` : ""}`);
    expect(res.status).toBe(200);
    return await res.json() as HandoffSeamPayload;
  };
  /** Answers the newest question card and sends the turn, as the card's Send does. */
  const answer = async (agent: string, pick: string, opts = {}) => {
    const cardMessage = db.listMessages(thread.id).findLast((m) => Array.isArray(m.metadata?.questions))!;
    const [question] = cardMessage.metadata!.questions as Array<{ id: string; question: string }>;
    const res = await post("/api/chat/stream", {
      threadId: thread.id, agent, prompt: `${question!.question} ${pick}`,
      questionReply: { messageId: cardMessage.id, answers: { [question!.id]: pick } }, ...opts
    });
    return { status: res.status, sse: await res.text() };
  };
  return { db, dbPath, hub, repo, git, thread, threadUrl, requests, chat, post, preview, answer, url };
}

it("hands off fresh to Antigravity and returns warm to Claude after a commit and dirty edit", async () => {
  const f = await fixture();
  await f.chat("claude", "Implement version");
  expect(f.db.handoffs.cursor(f.thread.id, "claude")?.lastSeenTurnSeq).toBe(1);
  const switched = await f.chat("antigravity", "Continue");
  expect(switched.handoff).toMatchObject({ syncMode: "fresh_ledger", decisionReason: "antigravity_requires_fresh" });
  expect(f.requests.at(-1)?.[1]).toMatchObject({ conversationId: undefined, addDirs: [path.join(f.hub, ".hub", "threads", f.thread.id)] });
  await writeFile(path.join(f.repo, "index.ts"), "export const version = 2;\n");
  f.git("commit", "-am", "bump version");
  await writeFile(path.join(f.repo, "dirty.ts"), "export const dirty = true;\n");
  const copy = await f.preview("claude");
  expect(copy).toMatchObject({ syncMode: "resume_delta", decisionReason: "claude_warm_delta", invalidatedFiles: ["index.ts", "dirty.ts"] });
  const res = await f.post("/api/chat/stream", { threadId: f.thread.id, agent: "claude", prompt: "Finish" });
  const sse = await res.text();
  expect(sse.indexOf("event: route")).toBeLessThan(sse.indexOf("event: handoff.seam.prepared"));
  expect(sse.indexOf("event: handoff.seam.prepared")).toBeLessThan(sse.indexOf("event: done"));
  expect(f.requests.at(-1)?.[1].conversationId).toBe("claude-1");
  expect(f.requests.at(-1)?.[1].context).toContain("INVALIDATED FILES — RE-READ BEFORE EDITING");
  expect(f.git("status", "--short")).toBe("?? dirty.ts");

  const again = await f.chat("antigravity", "Recheck");
  expect(again.handoff?.decisionReason).toBe("antigravity_requires_fresh");
  expect(f.requests.at(-1)?.[1].conversationId).toBeUndefined();
  f.git("reset", "--hard", "HEAD~1");
  expect((await f.preview("claude")).decisionReason).toBe("git_branch_changed_or_reset");
  f.git("checkout", "-b", "other");
  expect((await f.preview("claude")).decisionReason).toBe("git_branch_changed_or_reset");
});

it("suggests Unstick, preserves the full failure, strips Critique prose, and audits an edited override", async () => {
  const f = await fixture();
  await f.chat("claude", "Audit the version");
  await f.chat("antigravity", "Anchor");
  const critique = await f.preview("claude", "critique");
  expect(critique.editableBriefMarkdown).toContain("Independent audit");
  expect(critique.editableBriefMarkdown).not.toContain("OUTGOING RATIONALE");
  const applied = await f.chat("claude", "Review", { handoffIntent: "critique", handoffOverrideMarkdown: "Focus on version parsing." });
  expect(applied.handoff).toMatchObject({ decisionReason: "critique_requires_fresh", intent: "critique" });
  expect(f.requests.at(-1)?.[1].context).toContain("Focus on version parsing.");
  const audit = new DatabaseSync(f.dbPath, { readOnly: true });
  try {
    expect(audit.prepare("SELECT user_edited_override FROM turn_handoff_events WHERE turn_seq = 3").get()).toMatchObject({ user_edited_override: 1 });
  } finally {
    audit.close();
  }
  const priorAgyCursor = f.db.handoffs.cursor(f.thread.id, "antigravity");
  expect((await f.chat("antigravity", "Fail")).status).toBe(502);
  const unstick = await f.preview("claude");
  expect(unstick.suggestedIntent).toBe("unstick");
  expect(unstick.editableBriefMarkdown).toContain("turn_error");
  const pointer = f.db.handoffs.ledger(f.thread.id)?.data.lastError?.pointer;
  expect(await readFile(pointer!.path, "utf8")).toBe("Full failure trace\n" + "stack frame\n".repeat(600));
  expect(f.db.handoffs.cursor(f.thread.id, "antigravity")).toBeUndefined();
  expect(priorAgyCursor?.lastSeenTurnSeq).toBe(2);

  const before = f.requests.length;
  const compact = await f.post(`${f.threadUrl}/compact`, { agent: "claude" });
  expect(await compact.json()).toMatchObject({ method: "deterministic" });
  expect(f.requests).toHaveLength(before);
  expect(f.db.handoffs.cursor(f.thread.id, "claude")).toBeUndefined();
});

it("falls back when the Claude cursor is cold and clears it on reset", async () => {
  const f = await fixture();
  await f.chat("claude", "Do thesis");
  await f.chat("antigravity", "Check thesis");
  const editor = new DatabaseSync(f.dbPath);
  try {
    editor.prepare("UPDATE agent_session_cursors SET last_active_at_ms = 0 WHERE agent_key = 'claude'").run();
  } finally {
    editor.close();
  }
  expect((await f.preview("claude")).decisionReason).toBe("cache_ttl_expired");
  expect((await f.post(`${f.threadUrl}/reset-session`, { agent: "claude" })).status).toBe(200);
  expect(f.db.handoffs.cursor(f.thread.id, "claude")).toBeUndefined();
  expect((await f.preview("claude")).decisionReason).toBe("no_cursor_session");
});


it("seeds a deterministic Git ledger for a legacy Antigravity account-resume fallback", async () => {
  const f = await fixture();
  f.db.addMessage({ threadId: f.thread.id, role: "user", content: "Preserve the existing session" });
  f.db.addMessage({ threadId: f.thread.id, role: "assistant", agent: "antigravity", content: "First change ready" });
  f.db.updateThread(f.thread.id, { agentSessions: { antigravity: "legacy-agy" } });
  await writeFile(path.join(f.repo, "index.ts"), "export const version = 3;\n");
  expect(f.db.handoffs.ledger(f.thread.id)).toBeUndefined();
  expect((await f.chat("antigravity", "Continue on the selected account")).status).toBe(200);
  const request = f.requests.at(-1)?.[1];
  expect(request?.conversationId).toBe("legacy-agy");
  expect(request?.resumeFallbackContext).toContain("Preserve the existing session");
  expect(request?.resumeFallbackContext).toContain('"index.ts" modified');
});

it("sends an answered card and continues on Codex with the whole plan, then returns warm with a delta", async () => {
  const f = await fixture();
  await f.chat("claude", "Plan");
  // "Send and continue on Codex": the answers, the engine and the turn in one request.
  const sent = await f.answer("codex", "Server first", { switchAgent: true });
  expect(sent.status).toBe(200);
  expect(sent.sse).toContain("event: handoff.seam.prepared");
  const [engine, toCodex] = f.requests.at(-1)!;
  expect(engine).toBe("codex");
  expect(toCodex.conversationId).toBeUndefined();
  expect(toCodex.context).toContain(PLAN);
  expect(toCodex.context).toContain("Which slice first?\n  Server first");
  expect(toCodex.context).toContain("## Goal\nPlan");
  expect(toCodex.context).toContain("Claude replied:");
  // The thread moved with the turn, and Claude kept its session.
  const moved = f.db.getThread(f.thread.id)!;
  expect(moved.activeAgent).toBe("codex");
  expect(moved.agentSessions).toMatchObject({ claude: "claude-1", codex: "codex-2" });
  expect(f.db.handoffs.cursor(f.thread.id, "claude")?.cliSessionId).toBe("claude-1");

  // The reply keeps the seam, and View brief returns the text Codex was given, to the letter.
  const reply = f.db.listMessages(f.thread.id).at(-1)!;
  expect(reply.metadata?.handoff).toMatchObject({
    syncMode: "fresh_ledger", decisionReason: "no_cursor_session", fromAgent: "claude", toAgent: "codex", turnSeq: 2
  });
  const brief = await (await fetch(`${f.url}${f.threadUrl}/handoffs/2`)).json() as { markdown: string; fromAgent: string; toAgent: string; estimatedTokens: number };
  expect(brief).toMatchObject({ fromAgent: "claude", toAgent: "codex" });
  expect(brief.markdown).toContain(PLAN);
  expect(brief.markdown).not.toContain("hub-questions");
  expect(toCodex.context).toContain(brief.markdown);
  expect(brief.estimatedTokens).toBeLessThanOrEqual(6000);
  expect((await fetch(`${f.url}${f.threadUrl}/handoffs/9`)).status).toBe(404);
  expect((await fetch(`${f.url}${f.threadUrl}/handoffs/x`)).status).toBe(400);

  // Back to Claude inside its window: the saved session, a delta, no goal and no old cards.
  await writeFile(path.join(f.repo, "index.ts"), "export const version = 2;\n");
  const back = await f.chat("claude", "Review what Codex did");
  expect(back.handoff).toMatchObject({ syncMode: "resume_delta", decisionReason: "claude_warm_delta", invalidatedFiles: ["index.ts"] });
  const toClaude = f.requests.at(-1)![1];
  expect(toClaude.conversationId).toBe("claude-1");
  expect(toClaude.context).toContain("INVALIDATED FILES — RE-READ BEFORE EDITING");
  expect(toClaude.context).toContain("Codex replied:\nCompleted by codex");
  // Claude asked the question and never saw the answer: the delta carries it.
  expect(toClaude.context).toContain("Which slice first?\n  Server first");
  expect(toClaude.context).not.toContain("## Goal");
  expect(toClaude.context).not.toContain(PLAN);

  // And back to Codex inside its window: Codex resumes too.
  const again = await f.chat("codex", "Continue");
  expect(again.handoff).toMatchObject({ syncMode: "resume_delta", decisionReason: "codex_warm_delta" });
  expect(f.requests.at(-1)![1].conversationId).toBe("codex-2");
  // Past Codex's 1,500 seconds it starts fresh with the brief.
  await f.chat("claude", "One more");
  const editor = new DatabaseSync(f.dbPath);
  try {
    editor.prepare("UPDATE agent_session_cursors SET last_active_at_ms = ? WHERE agent_key = 'codex'").run(Date.now() - 1_501_000);
  } finally {
    editor.close();
  }
  expect(await f.preview("codex")).toMatchObject({ syncMode: "fresh_ledger", decisionReason: "cache_ttl_expired" });
});

it("refuses switchAgent without an engine and leaves the thread where it was", async () => {
  const f = await fixture();
  const res = await f.post("/api/chat/stream", { threadId: f.thread.id, prompt: "Go", switchAgent: true });
  expect(res.status).toBe(400);
  expect(f.db.getThread(f.thread.id)?.activeAgent).toBe("claude");
});

it("keeps a cursor warm when the hub renames the thread's own branch", async () => {
  const f = await fixture();
  await f.chat("claude", "Implement version");
  await f.chat("antigravity", "Continue");
  f.db.updateThread(f.thread.id, { worktreePath: f.repo });
  f.git("branch", "-m", "feat/named-by-the-hub");
  expect((await f.preview("claude")).decisionReason).toBe("git_branch_changed_or_reset");
  f.db.handoffs.renameBranch(f.repo, "main", "feat/named-by-the-hub");
  expect((await f.preview("claude")).decisionReason).toBe("claude_warm_delta");
});
