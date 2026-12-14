import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePdf } from "../../../ops/qa/documentFixtures.mjs";
import { pngClaiming } from "../../../ops/qa/imageFixtures.mjs";
import { AccountsService } from "../src/accounts.js";
import type { ImageTools } from "../src/attachments/images.js";
import { receiptsOf, startServer, until } from "./helpers/attachmentHub.js";

interface WallView {
  waitNote: string | null;
  prompts: Record<string, string>;
  wait: { id: string; state: string; result: string | null };
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.parse("2026-12-13T09:00:00.000Z");
const LIMIT = "Claude AI usage limit reached. Your limit resets 11am.";

describe("a request that waits for a usage reset keeps its files (PR 9)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });
  const roots: string[] = [];
  afterEach(async () => {
    vi.useRealTimers();
    await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  /** A hub whose reset clock runs, like the live one. */
  async function hub(from?: string, imageTools: ImageTools | null = null) {
    const rootDir = from ?? (await fs.mkdtemp(path.join(os.tmpdir(), "luka-att-reset-")));
    if (!from) roots.push(rootDir);
    const stateDir = path.join(rootDir, "hub", ".hub");
    await fs.mkdir(stateDir, { recursive: true });
    const accounts = new AccountsService({ stateDir, claudeEnv: () => ({ CLAUDE_CONFIG_DIR: "/home/someone/.claude-personal" }) });
    const s = await startServer({ rootDir, accounts, attachmentsStorage: { imageTools } });
    accounts.startResetChecks(s.db, () => false, { resume_request: s.resumeAfterReset });
    const call = async (method: string, url: string) => {
      const res = await fetch(`${s.baseUrl}${url}`, { method });
      return { status: res.status, json: (await res.json()) as WallView };
    };
    const stop = async () => {
      for (const check of accounts.resetChecks) check.stop();
      await s.stop();
    };
    return { ...s, accounts, call, stop };
  }

  /** Two files without a word, stopped by the limit. */
  async function stopped(prompt = "", selection?: { pageRange?: string; resizePreset?: string }, imageTools?: ImageTools) {
    const s = await hub(undefined, imageTools);
    const files = imageTools
      ? [await s.upload("crash.png", pngClaiming(1170, 2532), { mimeType: "image/png" })]
      : selection
      ? [await s.upload("plan.pdf", makePdf(["bravo page", "delta page", "echo page"]), { mimeType: "application/pdf" })]
      : [await s.upload("z.ts", "const z = 1;"), await s.upload("a.txt", "alpha")];
    s.claude.fails = LIMIT;
    s.claude.onFail = () =>
      s.accounts.recordClaudeRateLimit({
        observedAt: new Date().toISOString(),
        windows: [{ window: "5h", usedFraction: 1, resetsAt: new Date(T0 + HOUR).toISOString(), status: "rejected" }]
      });
    await s.stream({ prompt, attachments: files.map((f) => ({ attachmentId: f.id, ...(selection ? { selection } : {}) })) });
    await until(() => s.refs(files[0]!.id).join() === "message");
    const failed = s.db.listMessages(s.t1.id).at(-1)!;
    expect(failed.metadata?.error).toBe(LIMIT);
    return { s, files, wall: `/api/threads/${s.t1.id}/quota-wall/${failed.id}` };
  }

  const atReset = (s: Awaited<ReturnType<typeof hub>>) => {
    vi.setSystemTime(T0 + HOUR + MIN);
    s.accounts.quotaClock!.reconcileWake();
  };

  it("waits with files alone, holds them, and sends them once, in order", async () => {
    const { s, files, wall } = await stopped();
    const view = (await s.call("GET", wall)).json;
    expect(view.waitNote).toBeNull();
    expect(view.prompts.codex.endsWith("The request:\nThe attached files. They were sent without words.")).toBe(true);
    const wait = (await s.call("POST", `${wall}/wait`)).json.wait;
    expect((await s.call("POST", `${wall}/wait`)).json.wait.id).toBe(wait.id);
    for (const file of files) expect(s.refs(file.id)).toEqual(["message", "scheduled_retry"]);

    atReset(s);
    await until(() => s.claude.requests.length === 2 && s.db.listMessages(s.t1.id).at(-1)!.content === "claude read it");
    expect(s.claude.requests[1]).toMatchObject({ promptOverStdin: true });
    expect(s.claude.requests[1]!.prompt).toMatch(/The limit has reset[\s\S]*z\.ts[\s\S]*const z = 1;[\s\S]*a\.txt[\s\S]*alpha/);
    const asked = s.userMessages().at(-1)!;
    expect(asked.content).not.toContain("const z");
    expect(asked.metadata).toMatchObject({ sentAfterReset: { agent: "claude" } });
    expect(receiptsOf(asked).map((f) => f.filename)).toEqual(["z.ts", "a.txt"]);
    await until(() => s.refs(files[0]!.id).join() === "message,message");
    expect((await s.call("GET", wall)).json.wait).toMatchObject({ state: "done" });
    s.accounts.quotaClock!.reconcileWake();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(s.claude.requests).toHaveLength(2);
    await s.stop();
  });

  it("sends only the picked pages again (PR 11)", async () => {
    const { s, files, wall } = await stopped("read it", { pageRange: "2" });
    await s.call("POST", `${wall}/wait`);
    atReset(s);
    await until(() => s.claude.requests.length === 2);
    const again = s.claude.requests[1]!.prompt;
    expect(again).toContain("delta page");
    expect(again).not.toMatch(/bravo page|echo page/);
    await until(() => s.db.listMessages(s.t1.id).at(-1)!.content === "claude read it");
    expect(receiptsOf(s.userMessages().at(-1)!)[0]).toMatchObject({ selection: { pageRange: "2" }, document: { sentPages: "2" } });
    await until(() => s.refs(files[0]!.id).join() === "message,message");
    await s.stop();
  });

  it("keeps the size choice of a picture, and waits for its text when the reader starts cold (PR 12)", async () => {
    let cold = false;
    const read = { ok: true as const, width: 1170, height: 2532, animated: false, found: [{ text: "Error: request timed out", sure: 1, x: 0, y: 0, w: 300, h: 30 }] };
    const tools: ImageTools = {
      names: { ocr: "Fake text", decode: "Fake pictures" },
      prepare: async () => ({ ok: false, reason: "unavailable" }),
      readText: async () => {
        if (cold) await new Promise((resolve) => setTimeout(resolve, 150));
        return read;
      },
      wake: async () => undefined
    };
    const { s, files, wall } = await stopped("read it", { resizePreset: "compact" }, tools);
    expect(s.claude.requests[0]!.prompt).toContain("request timed out");
    await s.call("POST", `${wall}/wait`);
    // The kept text is gone, so it is read again at the reset, and this time slowly.
    const derived = path.join(s.hubDir, ".hub", "attachments", "derived");
    for (const name of await fs.readdir(derived)) await fs.rm(path.join(derived, name));
    cold = true;
    atReset(s);
    await until(() => s.claude.requests.length === 2);
    expect(s.claude.requests[1]!.prompt).toContain("request timed out");
    await until(() => s.db.listMessages(s.t1.id).at(-1)!.content === "claude read it");
    expect(receiptsOf(s.userMessages().at(-1)!)[0]).toMatchObject({ kind: "image", deliveryMode: "inline_text", selection: { resizePreset: "compact" } });
    await until(() => s.refs(files[0]!.id).join() === "message,message");
    await s.stop();
  });

  it("lets go of them on cancel, when the thread moves on, and when the thread is deleted", async () => {
    const { s, files, wall } = await stopped("read both");
    const held = () => s.refs(files[0]!.id).includes("scheduled_retry");
    await s.call("POST", `${wall}/wait`);
    expect(held()).toBe(true);
    expect((await s.call("DELETE", `${wall}/wait`)).json.wait.state).toBe("cancelled");
    expect(held()).toBe(false);

    // Continue on another engine: the same request, with its files, and the wait is over.
    await s.call("POST", `${wall}/wait`);
    const prompt = (await s.call("GET", wall)).json.prompts.codex as string;
    await s.stream({ agent: "codex", switchAgent: true, prompt, attachments: files.map((f) => ({ attachmentId: f.id })) });
    expect(s.codex.requests[0]!.prompt).toMatch(/Claude ran out of usage[\s\S]*read both[\s\S]*const z = 1;[\s\S]*alpha/);
    expect(held()).toBe(false);
    expect((await s.call("GET", wall)).json.wait.state).toBe("cancelled");
    await s.stop();

    const other = await stopped();
    await other.s.call("POST", `${other.wall}/wait`);
    await other.s.call("DELETE", `/api/threads/${other.s.t1.id}`);
    expect(other.s.refs(other.files[0]!.id)).toEqual([]);
    atReset(other.s);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(other.s.claude.requests).toHaveLength(1);
    await other.s.stop();
  });

  it("lets go of them when the hub refuses to send at the reset", async () => {
    const { s, files, wall } = await stopped();
    await s.call("POST", `${wall}/wait`);
    s.db.addMessage({ threadId: s.t1.id, role: "system", agent: "hub", content: "Something else happened" });
    atReset(s);
    await until(() => !s.refs(files[0]!.id).includes("scheduled_retry"));
    await until(() => s.accounts.quotaClock!.waiting("resume_request").length === 0);
    expect((await s.call("GET", wall)).json.wait.result).toBe("The thread moved on before the reset, so this was not sent.");
    expect(s.claude.requests).toHaveLength(1);
    await s.stop();
  });

  it("keeps waiting over a restart, and lets go after a crash in the middle of the send", async () => {
    const { s, files, wall } = await stopped();
    await s.call("POST", `${wall}/wait`);
    await s.stop();
    const second = await hub(s.rootDir);
    expect(second.refs(files[0]!.id)).toContain("scheduled_retry");
    await second.cleanupAfter(48);
    expect(second.exists(files[0]!.id)).toBe(true);
    // The hub stops after the claim and before the turn: the request is never sent by itself again.
    second.raw.prepare(`UPDATE quota_jobs SET state = 'running'`).run();
    await second.stop();
    const third = await hub(s.rootDir);
    expect(third.refs(files[0]!.id)).toEqual(["message"]);
    atReset(third);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(third.claude.requests).toHaveLength(0);
    await third.stop();
  });

  it("lets go of a request the Mac slept past", async () => {
    const { s, files, wall } = await stopped();
    await s.call("POST", `${wall}/wait`);
    vi.setSystemTime(T0 + 3 * HOUR);
    s.accounts.quotaClock!.reconcileWake();
    expect((await s.call("GET", wall)).json.wait.state).toBe("missed");
    s.db.releaseSettledResetFiles();
    expect(s.refs(files[0]!.id)).toEqual(["message"]);
    await s.stop();
  });
});
