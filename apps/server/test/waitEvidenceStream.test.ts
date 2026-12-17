import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type AgentAdapter, type AgentEvent, GrokBotAdapter } from "@luka-ai-hub/core";
import { afterEach, expect, it } from "vitest";
import { createAppServer } from "../src/server.js";

/** ADR 0077: what the thread may call a wait, from the engine's events to the saved reply. */

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0)) await clean();
});

async function turn(events: AgentEvent[]) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "luka-waits-"));
  const dirs = { hubDir: path.join(root, "hub"), brainDir: path.join(root, "brain"), projectsRoot: path.join(root, "projects") };
  for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true });
  const adapter: AgentAdapter = {
    id: "claude", displayName: "Claude", capabilities: ["code", "chat"], mode: "mock", stub: false,
    available: async () => true,
    send: async () => ({ agent: "claude", text: "" }),
    async *stream() { yield* events; },
    handoff: async () => ({ agent: "claude", text: "" })
  };
  const asked: string[] = [];
  const grok = new GrokBotAdapter({ hubDir: dirs.hubDir, webhookUrl: "" });
  const { app, db } = createAppServer({
    ...dirs, adapters: [adapter, grok], grokBotAdapter: grok, extraAllowedRoots: [dirs.hubDir], getRemoteAddress: () => "127.0.0.1",
    prRunner: async (bin, args) => { asked.push([bin, ...args].join(" ")); return { stdout: "", stderr: "no", exitCode: 1 }; }
  });
  cleanups.push(async () => { db.close(); await fs.rm(root, { recursive: true, force: true }); });
  const res = await app.fetch(new Request("http://127.0.0.1:3001/api/chat/stream", {
    method: "POST", headers: { host: "127.0.0.1:3001", "content-type": "application/json" },
    body: JSON.stringify({ agent: "claude", prompt: "Go", workspaceId: "global" })
  }));
  const frames = (await res.text()).split("\n\n").flatMap((frame) => {
    const type = /^event: ?(.*)$/m.exec(frame)?.[1];
    const data = /^data: ?(.*)$/m.exec(frame)?.[1];
    return type && data ? [{ type, data: JSON.parse(data) as Record<string, unknown> }] : [];
  });
  return { of: (type: string) => frames.filter((frame) => frame.type === type).map((frame) => frame.data), asked };
}

const agent = "claude";

it("says it waits for jobs only after an answer, and only while the engine says they are open", async () => {
  const { of } = await turn([
    { type: "start", agent },
    { type: "background", agent, openTasks: 2 },
    { type: "delta", agent, text: "Started both." },
    { type: "done", agent, text: "Started both." },
    { type: "background", agent, openTasks: 1 },
    { type: "delta", agent, text: " One is ready." },
    { type: "background", agent, openTasks: 1 },
    { type: "background", agent, openTasks: 0 },
    { type: "done", agent, text: "Started both. One is ready." }
  ]);
  expect(of("background").map((data) => data.waiting)).toEqual([2, 1]);
});

it("follows CI only for a command that waits for it, and keeps the last reading in the reply", async () => {
  const run = (toolId: string, toolCommand: string): AgentEvent[] => [
    { type: "tool", agent, text: "Bash", toolId, toolCommand, toolStatus: "running" },
    { type: "tool", agent, text: "Bash", toolId, toolStatus: "done" }
  ];
  const end: AgentEvent = { type: "done", agent, text: "Done." };
  const other = await turn([{ type: "start", agent }, ...run("a", "npm test"), end]);
  expect(other.of("ci")).toEqual([]);
  const wait = await turn([{ type: "start", agent }, ...run("b", "gh pr checks 12 --watch"), end]);
  expect(wait.of("ci")[0]).toMatchObject({ toolId: "b", state: "unknown", checks: [] });
  expect(wait.of("done").at(-1)).toMatchObject({ ci: { toolId: "b", state: "unknown", ended: true } });
});
