import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentAdapter, AgentEvent, AgentRequest, AgentResponse } from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { createAppServer } from "../src/server.js";

// ADR 0075 F34: a plan card names where the plan was saved only once the hub wrote it there.
// Before, every card said "Saved to STATE.md", also when the write was skipped or failed.

const KICKOFF_REPLY = `### 1. Done for a first version
A **single-page** site for the bakery with today's menu.

### 2. First three steps
1. **Start here:** Scaffold the page and \`menu.json\`.
2. Add the pickup order form.
3. Test one order end to end.`;

const IDENTITY = { personalGitName: "Luka Test", personalGitEmail: "luka@example.com" };
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "hub-kickoff-saved-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  const hubDir = path.join(root, "hub");
  const brainDir = path.join(root, "brain");
  const projectsRoot = path.join(root, "projects");
  await Promise.all([hubDir, brainDir].map((d) => fs.mkdir(d, { recursive: true })));
  const send = async (req: AgentRequest): Promise<AgentResponse> => ({ agent: "claude", text: KICKOFF_REPLY, conversationId: `c-${req.threadId}` });
  const claude: AgentAdapter = {
    id: "claude", displayName: "Claude", capabilities: ["code"], mode: "cli", stub: false,
    available: async () => true, send,
    async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
      const response = await send(req);
      yield { type: "delta", agent: "claude", text: response.text };
      yield { ...response, type: "done" };
    },
    handoff: async () => ({ agent: "claude", text: "" })
  };
  const { app, db } = createAppServer({
    adapters: [claude], hubDir, brainDir, projectsRoot, extraAllowedRoots: [hubDir],
    getRemoteAddress: () => "127.0.0.1", ...IDENTITY
  });
  cleanups.push(async () => db.close());
  const call = (url: string, body: unknown) =>
    app.fetch(new Request(`http://127.0.0.1:3001${url}`, {
      method: "POST",
      headers: { host: "127.0.0.1:3001", "content-type": "application/json" },
      body: JSON.stringify(body)
    }));
  const res = await call("/api/projects", { intention: "Sell sourdough from a tiny bakery site", defaultAgent: "claude" });
  expect(res.status).toBe(201);
  const project = (await res.json()) as { workspace: { path: string }; thread: { id: string }; kickoffPrompt: string };
  const turn = async (prompt: string) => {
    const stream = await call("/api/chat/stream", { threadId: project.thread.id, agent: "claude", prompt });
    expect(stream.status).toBe(200);
    return stream.text();
  };
  const lastPlan = () =>
    db.listMessages(project.thread.id).findLast((m) => m.role === "assistant")?.metadata?.kickoffPlan as
      | { startingStep: string | null; savedTo?: string }
      | undefined;
  return { project, turn, lastPlan };
}

describe("where a kickoff plan was saved (ADR 0075 F34)", () => {
  it("is recorded after the plan lands in STATE.md, in the saved card and the done event", async () => {
    const f = await fixture();
    const sse = await f.turn(f.project.kickoffPrompt);
    const plan = f.lastPlan();
    expect(plan?.startingStep).toBe("Scaffold the page and `menu.json`.");
    expect(plan?.savedTo).toBe("STATE.md");
    const state = await fs.readFile(path.join(f.project.workspace.path, "STATE.md"), "utf8");
    expect(state).toContain("Kickoff plan drafted");
    expect(state).toContain("Scaffold the page");
    // The live card is right too, before any reload.
    expect(sse).toMatch(/"kickoffPlan":\{[^}]*"savedTo":"STATE.md"/);
  });

  it("is left out when nothing was written, so the card claims no save", async () => {
    const f = await fixture();
    await f.turn(f.project.kickoffPrompt);
    // STATE.md has moved past its seed: a second plan in the thread is not written anywhere.
    const sse = await f.turn("Plan it again with a smaller first step.");
    const plan = f.lastPlan();
    expect(plan?.startingStep).toBeTruthy();
    expect(plan?.savedTo).toBeUndefined();
    expect(sse).not.toContain("savedTo");
  });
});
