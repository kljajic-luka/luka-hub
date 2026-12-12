import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentAdapter, AgentEvent, AgentRequest, AgentResponse } from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { wantsCodexAhead } from "../src/codexAhead.js";
import { createAppServer } from "../src/server.js";

const CARD = { questions: [{ id: "q1", question: "Which day?", options: [] }] };

describe("wantsCodexAhead", () => {
  const reply = (metadata: Record<string, unknown> | null) => [{ role: "user" }, { role: "assistant", metadata }];

  it("wants a child for a thread on Codex", () => {
    expect(wantsCodexAhead({ activeAgent: "codex" }, [])).toBe(true);
  });

  it("wants one while an open card's Send menu lists Codex", () => {
    expect(wantsCodexAhead({ activeAgent: "claude" }, reply(CARD))).toBe(true);
    expect(wantsCodexAhead({ activeAgent: "antigravity" }, reply(CARD))).toBe(true);
  });

  it("wants none once the card is answered or replaced, or without a card", () => {
    expect(wantsCodexAhead({ activeAgent: "claude" }, reply({ ...CARD, questionAnswers: { q1: "Monday" } }))).toBe(false);
    expect(wantsCodexAhead({ activeAgent: "claude" }, reply({ ...CARD, questionSupersededBy: "m9" }))).toBe(false);
    expect(wantsCodexAhead({ activeAgent: "claude" }, reply({ questions: [] }))).toBe(false);
    expect(wantsCodexAhead({ activeAgent: "claude" }, reply(null))).toBe(false);
    // Only the last reply counts: an older open card is not what the page offers now.
    expect(wantsCodexAhead({ activeAgent: "claude" }, [...reply(CARD), { role: "assistant", metadata: null }])).toBe(false);
  });

  it("wants none for auto-run, archived or Grok threads", () => {
    expect(wantsCodexAhead({ activeAgent: "codex", autoRunId: "run-1" }, [])).toBe(false);
    expect(wantsCodexAhead({ activeAgent: "codex", archivedAt: "2026-12-12T00:00:00.000Z" }, [])).toBe(false);
    expect(wantsCodexAhead({ activeAgent: "grok" }, reply(CARD))).toBe(false);
  });
});

const CARD_REPLY = `Plan.\n\n\`\`\`hub-questions\n${JSON.stringify([{
  question: "Which day does the week start on?",
  options: [{ label: "Monday", recommended: true }, { label: "Sunday" }]
}])}\n\`\`\``;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture(opts: { alwaysEdit?: boolean } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hub-codex-ahead-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const hub = path.join(dir, "hub");
  const repo = path.join(dir, "repo");
  await Promise.all([mkdir(repo), mkdir(hub)]);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-b", "main");
  git("config", "user.name", "Ahead Test");
  git("config", "user.email", "ahead@example.invalid");
  await writeFile(path.join(repo, "index.ts"), "export const version = 1;\n");
  await writeFile(path.join(repo, ".gitignore"), ".hub/\n");
  git("add", ".");
  git("commit", "-m", "base");

  const requests: [string, AgentRequest][] = [];
  /** Every `startAhead` call the fake Codex got, and the threads it holds a child for. */
  const ahead: Array<Parameters<NonNullable<AgentAdapter["startAhead"]>>[0]> = [];
  const waiting = new Set<string>();
  const adapters: AgentAdapter[] = ["claude", "codex"].map((id) => {
    const send = async (req: AgentRequest): Promise<AgentResponse> => {
      requests.push([id, req]);
      if (id === "codex" && req.threadId) waiting.delete(req.threadId);
      return { agent: id, text: req.prompt === "Plan" ? CARD_REPLY : `Done by ${id}`, conversationId: `${id}-${requests.length}` };
    };
    return {
      id, displayName: id, capabilities: ["code"], mode: "cli", stub: false,
      available: async () => true, send,
      async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
        const response = await send(req);
        yield { ...response, type: "done" };
      },
      handoff: async () => ({ agent: id, text: "" }),
      ...(id === "codex"
        ? {
            startAhead: (inputs: Parameters<NonNullable<AgentAdapter["startAhead"]>>[0]) => {
              ahead.push(inputs);
              if (inputs.threadId) waiting.add(inputs.threadId);
              return true;
            },
            hasAhead: (threadId: string) => waiting.has(threadId)
          }
        : {})
    };
  });
  const { db, server } = createAppServer({
    adapters, hubDir: hub, brainDir: hub, projectsRoot: dir, dbPath: path.join(hub, "test.sqlite"),
    ...(opts.alwaysEdit ? { alwaysEdit: true } : {})
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Missing server address");
  const url = `http://127.0.0.1:${addr.port}`;
  const ws = db.upsertWorkspace({ id: "repo", kind: "repo", name: "Fixture", path: repo });
  const thread = db.createThread({ workspaceId: ws.id, title: "Ahead fixture", activeAgent: "claude" });
  const stream = async (body: object) => {
    const res = await fetch(`${url}/api/chat/stream`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ threadId: thread.id, ...body })
    });
    expect(res.status).toBe(200);
    return res.text();
  };
  const open = async () => {
    const res = await fetch(`${url}/api/threads/${thread.id}`);
    expect(res.status).toBe(200);
  };
  const settle = async (count: number) => {
    for (let i = 0; i < 100 && ahead.length < count; i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 30));
  };
  return { db, repo, thread, requests, ahead, waiting, stream, open, settle };
}

describe("the hub starts Codex ahead", () => {
  it("at a card that offers Codex, on opening the thread and after a Codex turn, with the turn's own inputs", async () => {
    const f = await fixture();
    await f.open();
    await f.settle(0);
    expect(f.ahead).toEqual([]);

    // A Claude reply with a card: its Send menu lists Codex, so a child starts.
    await f.stream({ agent: "claude", prompt: "Plan" });
    await f.settle(1);
    expect(f.ahead).toEqual([{ threadId: f.thread.id, executionMode: "ask", cwd: f.repo }]);

    // Opening the thread again starts no second one while one waits.
    await f.open();
    await f.settle(2);
    expect(f.ahead).toHaveLength(1);

    // Send and continue on Codex: the turn runs with exactly the inputs the child was built from.
    const card = f.db.listMessages(f.thread.id).findLast((m) => Array.isArray(m.metadata?.questions))!;
    const [q] = card.metadata!.questions as Array<{ id: string }>;
    await f.stream({ agent: "codex", prompt: "Monday", switchAgent: true, questionReply: { messageId: card.id, answers: { [q!.id]: "Monday" } } });
    const [engine, req] = f.requests.at(-1)!;
    expect(engine).toBe("codex");
    expect({ threadId: req.threadId, executionMode: req.executionMode, cwd: req.cwd }).toEqual(f.ahead[0]);

    // After the Codex turn the next child starts again.
    await f.settle(2);
    expect(f.ahead).toHaveLength(2);
    expect(f.ahead[1]).toEqual(f.ahead[0]);

    // Opening a Codex thread with no child waiting starts one.
    f.waiting.clear();
    await f.open();
    await f.settle(3);
    expect(f.ahead).toHaveLength(3);
  });

  it("starts nothing after a reply without a card on another engine", async () => {
    const f = await fixture();
    await f.stream({ agent: "claude", prompt: "Hello" });
    await f.settle(1);
    expect(f.ahead).toEqual([]);
  });

  it("in Edit, waits for the thread's worktree and passes the same identity as the turn", async () => {
    const f = await fixture({ alwaysEdit: true });
    f.db.updateThread(f.thread.id, { activeAgent: "codex" });
    // The first Edit turn has to create the worktree, so nothing can start before it.
    await f.open();
    await f.settle(1);
    expect(f.ahead).toEqual([]);

    await f.stream({ agent: "codex", prompt: "Edit something" });
    await f.settle(1);
    const [, req] = f.requests.at(-1)!;
    expect(req.executionMode).toBe("edit");
    expect(f.ahead).toEqual([{ threadId: f.thread.id, executionMode: "edit", cwd: req.cwd, gitIdentity: req.gitIdentity }]);

    await f.stream({ agent: "codex", prompt: "Edit again" });
    const [, next] = f.requests.at(-1)!;
    expect({ threadId: next.threadId, executionMode: next.executionMode, cwd: next.cwd, gitIdentity: next.gitIdentity }).toEqual(f.ahead[0]);
  });
});
