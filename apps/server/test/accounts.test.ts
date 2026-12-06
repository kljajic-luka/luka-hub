import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AccountsService, fitEffort, type CommandRunner } from "../src/accounts.js";
import { createAppServer } from "../src/server.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function tmpDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "acc-"));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

const AGY_USAGE = JSON.stringify({
  command: {
    data: {
      groups: [
        {
          name: "Gemini Models",
          description: "Models within this group: Gemini 4 Neon, Orchestrator (Neon)",
          buckets: [
            { window: "weekly", remaining_fraction: 0.8, reset_time: "2026-12-13T10:00:00Z" },
            { window: "5h", remaining_fraction: 0.25, reset_time: "2026-12-06T18:00:00Z" }
          ]
        },
        {
          name: "Claude and GPT models",
          description: "Models within this group: Claude Opus 5.5",
          buckets: [{ window: "5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" }]
        }
      ]
    }
  }
});
const AGY_MODELS = "Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-neon-low\tGemini 4 Neon (Low)\ngemini-pro-orchestrator-neon\tOrchestrator (Neon)\nclaude-opus-5-5-medium\tClaude Opus 5.5 (Medium)\n";
const AGY_MODEL_DEFAULT = JSON.stringify({ command: { data: { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)", effort: "high" } } });
const CLAUDE_MODEL = JSON.stringify({ result: "Current model: `Opus 5.5 (default)`\nUsage: /model <name>." });

function fakeRunner(calls: string[][]): CommandRunner {
  return async (bin, args, env) => {
    calls.push([bin, ...args]);
    if (bin === "claude") {
      expect(env.CLAUDE_CONFIG_DIR).toBe("/home/luka/.claude-personal");
      return { stdout: CLAUDE_MODEL, stderr: "", code: 0 };
    }
    if (args[0] === "usage") return { stdout: AGY_USAGE, stderr: "", code: 0 };
    if (args[0] === "models") return { stdout: AGY_MODELS, stderr: "", code: 0 };
    return { stdout: AGY_MODEL_DEFAULT, stderr: "", code: 0 };
  };
}

async function makeService(extra: Partial<ConstructorParameters<typeof AccountsService>[0]> = {}) {
  const stateDir = await tmpDir();
  const calls: string[][] = [];
  const service = new AccountsService({
    stateDir,
    run: fakeRunner(calls),
    claudeEnv: () => ({ CLAUDE_CONFIG_DIR: "/home/luka/.claude-personal" }),
    ...extra
  });
  return { service, calls, stateDir };
}

describe("AccountsService", () => {
  it("fits thinking levels to what a model supports", () => {
    expect(fitEffort("max", ["low", "medium", "high"])).toBe("high");
    expect(fitEffort("medium", ["high", "xhigh"])).toBe("high");
    expect(fitEffort("high", [])).toBeNull();
  });

  it("reports Antigravity quota live, with the selected model's group and agy's default pick", async () => {
    const { service } = await makeService();
    const snap = await service.snapshot("antigravity");
    expect(snap.quota.source).toBe("live");
    expect(snap.selection).toEqual({ model: "gemini-4-neon", effort: "high" });
    expect(snap.cliDefault?.model).toBe("gemini-4-neon");
    expect(snap.quota.activeGroup).toBe("Gemini Models");
    const five = snap.quota.groups[0].windows.find((w) => w.window === "5h");
    expect(five?.usedFraction).toBeCloseTo(0.75);
    expect(snap.models.find((m) => m.id === "claude-opus-5-5")?.quotaGroup).toBe("Claude and GPT models");
  });

  it("saves picks, fits effort, clears effort for fixed-level models and survives a restart", async () => {
    const { service, stateDir, calls } = await makeService();
    let snap = await service.setSelection("antigravity", { model: "claude-opus-5-5", effort: "max" });
    expect(snap.selection).toEqual({ model: "claude-opus-5-5", effort: "medium" });
    expect(snap.quota.activeGroup).toBe("Claude and GPT models");
    snap = await service.setSelection("antigravity", { model: "gemini-pro-orchestrator-neon" });
    expect(snap.selection.effort).toBeNull();
    expect(service.getSelection("antigravity")).toEqual({ model: "gemini-pro-orchestrator-neon" });

    await expect(service.setSelection("antigravity", { model: "made-up" })).rejects.toThrow(/Unknown/);
    await expect(service.setSelection("claude", { effort: "ultra" })).rejects.toThrow(/thinking level/);

    await service.setSelection("claude", { model: "sonnet", effort: "xhigh" });
    const reloaded = new AccountsService({ stateDir, run: fakeRunner(calls) });
    expect(reloaded.getSelection("claude")).toEqual({ model: "sonnet", effort: "xhigh" });
  });

  it("shows no Claude percentage until Claude Code reports one, then keeps the last reading", async () => {
    const { service, stateDir } = await makeService();
    let snap = await service.snapshot("claude");
    expect(snap.quota.source).toBe("none");
    expect(snap.quota.groups).toEqual([]);
    expect(snap.selection).toEqual({ model: "opus", effort: "medium" });
    expect(snap.cliDefault?.label).toBe("Opus 5.5");

    service.recordClaudeRateLimit({
      observedAt: "2026-12-06T15:35:21.013Z",
      windows: [
        { window: "5h", usedFraction: 0.6, resetsAt: "2026-12-06T18:30:00.000Z" },
        { window: "week", usedFraction: 0.62, resetsAt: "2026-12-10T09:00:00.000Z" }
      ]
    });
    snap = await service.snapshot("claude");
    expect(snap.quota.source).toBe("last_run");
    expect(snap.quota.groups[0].windows[0].usedFraction).toBe(0.6);
    const reloaded = new AccountsService({ stateDir });
    expect((await reloaded.snapshot("claude")).quota.observedAt).toBe("2026-12-06T15:35:21.013Z");
  });

  it("runs the Claude probe only on an explicit refresh, and caches agy usage", async () => {
    let probes = 0;
    const { service, calls } = await makeService({ claudeProbe: async () => void probes++ });
    await service.snapshots();
    await service.snapshots();
    expect(probes).toBe(0);
    expect(calls.filter((c) => c[1] === "usage")).toHaveLength(1);
    await service.refresh("claude");
    expect(probes).toBe(1);
    await service.refresh("antigravity");
    expect(calls.filter((c) => c[1] === "usage")).toHaveLength(2);
  });
});

describe("/api/accounts", () => {
  it("lists accounts, validates picks and rejects unknown agents", async () => {
    const root = await tmpDir();
    const { service } = await makeService();
    const { server, db } = createAppServer({
      adapters: [],
      brainDir: path.join(root, "brain"),
      projectsRoot: path.join(root, "projects"),
      accounts: service
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    const base = `http://127.0.0.1:${addr.port}`;

    const list = (await (await fetch(`${base}/api/accounts`)).json()) as { accounts: Array<{ agent: string }> };
    expect(list.accounts.map((a) => a.agent)).toEqual(["claude", "antigravity"]);

    const put = await fetch(`${base}/api/accounts/claude/selection`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "haiku", effort: "low" })
    });
    expect(put.status).toBe(200);
    expect(((await put.json()) as { selection: unknown }).selection).toEqual({ model: "haiku", effort: "low" });

    const bad = await fetch(`${base}/api/accounts/claude/selection`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "gpt-9" })
    });
    expect(bad.status).toBe(400);
    expect((await fetch(`${base}/api/accounts/grok`)).status).toBe(404);
  });
});
