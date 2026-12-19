import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HubDatabase } from "../src/db.js";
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

  it("hands the watch loop a signed-out reading as signed out, and other agy errors as no reading", async () => {
    const usageAnswer = { stdout: "", stderr: "Please sign in to view account usage.", code: 1 };
    const run: CommandRunner = async (bin, args) => {
      if (bin === "claude") return { stdout: CLAUDE_MODEL, stderr: "", code: 0 };
      if (args[0] === "usage") return usageAnswer;
      if (args[0] === "models") return { stdout: AGY_MODELS, stderr: "", code: 0 };
      return { stdout: AGY_MODEL_DEFAULT, stderr: "", code: 0 };
    };
    const { service } = await makeService({ run });
    expect(service.cachedAgyQuota()).toBeNull();
    await service.snapshot("antigravity");
    expect(service.cachedAgyQuota()).toMatchObject({ label: "host login", signedOut: true, groups: [] });

    usageAnswer.stderr = "network unreachable";
    await service.snapshot("antigravity", { refresh: true });
    expect(service.cachedAgyQuota()).toBeNull();
  });

  it("refreshes Claude from saved data without a probe and caches agy usage", async () => {
    const { service, calls } = await makeService();
    await service.snapshots();
    await service.snapshots();
    expect(calls.filter((c) => c[1] === "usage")).toHaveLength(1);
    const before = calls.length;
    expect((await service.refresh("claude")).quota).not.toHaveProperty("refreshCost");
    expect(calls).toHaveLength(before);
    await service.refresh("antigravity");
    expect(calls.filter((c) => c[1] === "usage")).toHaveLength(2);
  });
});

describe("thread model selection migration", () => {
  it("recovers the last ordinary model per engine once and preserves later picks", async () => {
    const dir = await tmpDir();
    const file = path.join(dir, "hub.sqlite");
    const old = new HubDatabase(file);
    old.upsertWorkspace({ id: "repo", name: "Repo", path: dir, kind: "repo" });
    const { id } = old.createThread({ title: "Legacy", workspaceId: "repo" });
    const metered = old.createThread({ title: "Context meter only", workspaceId: "repo", contextUsage: {
      agent: "claude", model: "opusplan", usedTokens: 20, updatedAt: new Date().toISOString()
    } });
    const empty = old.createThread({ title: "Unused", workspaceId: "repo" });
    for (const [agent, metadata] of [
      ["claude", { model: "opus" }],
      ["antigravity", { model: "gemini-4-neon-low" }],
      ["claude", { model: "claude-sonnet-5-5", effort: "high" }],
      ["claude", { model: "haiku", personaId: "pm" }]
    ] as const) {
      old.addMessage({ threadId: id, role: "assistant", agent, content: "Done", metadata });
    }
    old.close();
    const raw = new DatabaseSync(file);
    raw.exec("ALTER TABLE threads DROP COLUMN model_selections_json");
    raw.close();

    const migrated = new HubDatabase(file);
    expect(migrated.getThread(id)?.modelSelections).toMatchObject({
      claude: { model: "sonnet", effort: "high" },
      antigravity: { model: "gemini-4-neon", effort: "low" }
    });
    expect(migrated.getThread(metered.id)?.modelSelections?.claude?.model).toBe("opusplan");
    expect(migrated.getThread(empty.id)?.modelSelections).toBeUndefined();
    migrated.setThreadModelSelection(id, "claude", { model: "fable", effort: "max" });
    migrated.close();

    const reopened = new HubDatabase(file);
    expect(reopened.listThreads().find(t => t.id === id)?.modelSelections?.claude?.model).toBe("fable");
    reopened.close();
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

    for (const agent of ["claude", "codex", "antigravity"]) {
      for (const automatic of [true, "true"]) {
        const response = await fetch(`${base}/api/accounts/${agent}/reset-check`, {
          method: "PUT", headers: { "content-type": "application/json" },
          body: JSON.stringify({ enabled: true, automatic, includedOnly: true })
        });
        expect(response.status).toBe(400);
      }
    }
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

describe("Google accounts (ADR 0013)", () => {
  const usageWith = (geminiLeft: number) =>
    JSON.stringify({
      command: {
        data: {
          groups: [
            {
              name: "Gemini Models",
              description: "Models within this group: Gemini 4 Neon",
              buckets: [{ window: "5h", remaining_fraction: geminiLeft, reset_time: "2099-01-01T00:00:00Z" }]
            },
            {
              name: "Claude and GPT models",
              description: "Models within this group: Claude Opus 5.5",
              buckets: [{ window: "5h", remaining_fraction: 1, reset_time: "2099-01-01T00:00:00Z" }]
            }
          ]
        }
      }
    });

  /** agy as the hub sees it: one login per HOME. Unknown homes are the host login. */
  async function setup(opts: { signedIn?: Record<string, number> } = {}) {
    const stateDir = await tmpDir();
    const realHome = await tmpDir();
    await fs.writeFile(path.join(realHome, ".gitconfig"), "[user]\n  name = Luka\n");
    await fs.mkdir(path.join(realHome, ".ssh"));
    await fs.mkdir(path.join(realHome, "Library", "Keychains"), { recursive: true });
    const accountsDir = path.join(stateDir, "agy-accounts");
    const signedIn: Record<string, number> = { ...(opts.signedIn ?? {}) };
    const homes: string[] = [];
    const seenEnvs: Array<{ slot: string; forceFile?: string }> = [];
    const opened: string[] = [];
    const run: CommandRunner = async (_bin, args, env) => {
      const home = env.HOME ?? "";
      homes.push(home);
      const slot = home.startsWith(accountsDir) ? path.basename(home) : "host";
      seenEnvs.push({ slot, forceFile: env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE });
      const left = slot === "host" ? 0.5 : signedIn[slot];
      if (args[0] === "usage") {
        if (left === undefined) {
          return { stdout: "", stderr: "Please sign in to view account usage. Launch the CLI without arguments to sign in.", code: 1 };
        }
        return { stdout: usageWith(left), stderr: "", code: 0 };
      }
      if (args[0] === "models") return { stdout: AGY_MODELS, stderr: "", code: 0 };
      return { stdout: AGY_MODEL_DEFAULT, stderr: "", code: 0 };
    };
    const make = () =>
      new AccountsService({
        stateDir,
        realHome,
        agyBin: "/opt/agy/bin/agy",
        run,
        openSignIn: async (script) => {
          opened.push(script);
        }
      });
    return { service: make(), make, stateDir, realHome, accountsDir, signedIn, homes, seenEnvs, opened };
  }

  it("starts on the host login with no accounts set up", async () => {
    const { service } = await setup();
    const snap = await service.snapshot("antigravity");
    expect(snap.activeAccount).toBeNull();
    expect(snap.agyAccounts).toEqual([]);
    expect(snap.quota.source).toBe("live");
    expect(service.prepareAgyTurn("conv-123456")).toBeUndefined();
    expect((await service.snapshot("claude")).agyAccounts).toBeUndefined();
  });

  it("Add account prepares a private folder with Luka's git setup (never the keychain) and opens sign-in", async () => {
    const { service, accountsDir, realHome, opened, seenEnvs } = await setup();
    const added = await service.addAgyAccount();
    expect(added).toMatchObject({ slot: 1, label: "A1", opened: true });
    const home = path.join(accountsDir, "1");
    expect(added.command).toBe(`HOME='${home}' AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 '/opt/agy/bin/agy'`);
    expect((await fs.stat(home)).mode & 0o777).toBe(0o700);
    expect(await fs.readlink(path.join(home, ".gitconfig"))).toBe(path.join(realHome, ".gitconfig"));
    expect(await fs.readlink(path.join(home, ".ssh"))).toBe(path.join(realHome, ".ssh"));
    await expect(fs.lstat(path.join(home, "Library", "Keychains"))).rejects.toThrow();
    expect(opened).toHaveLength(1);
    const script = await fs.readFile(opened[0]!, "utf8");
    expect(script).toContain(`export HOME='${home}'`);
    expect(script).toContain("export AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1");
    expect(script).toContain("exec '/opt/agy/bin/agy'");
    expect(seenEnvs.some((e) => e.slot === "1" && e.forceFile === "1")).toBe(true);
    expect(seenEnvs.some((e) => e.slot === "host" && e.forceFile === undefined)).toBe(true);
    // Waiting for sign-in: listed, not usable yet.
    expect(added.snapshot.agyAccounts).toEqual([
      expect.objectContaining({ slot: 1, label: "A1", signedIn: false, active: false, email: null })
    ]);
    await expect(service.setActiveAgyAccount(1)).rejects.toThrow(/not signed in/);
    // Retrying the same unfinished slot is allowed; it does not skip ahead.
    expect((await service.addAgyAccount()).slot).toBe(1);
  });

  it("lists every account side by side, switches only on request and remembers the choice", async () => {
    const { service, make, accountsDir, stateDir, homes } = await setup({ signedIn: { 1: 0.1, 3: 0.9 } });
    await service.addAgyAccount();
    await service.addAgyAccount(3);
    const logDir = path.join(accountsDir, "3", ".gemini", "antigravity-cli");
    await fs.mkdir(logDir, { recursive: true });
    await fs.writeFile(
      path.join(logDir, "cli.log"),
      "I1206 server_oauth.go:226] OAuth: authenticated successfully as luka.two@gmail.com\n"
    );

    let snap = await service.refresh("antigravity");
    expect(snap.activeAccount).toBeNull();
    expect(snap.agyAccounts?.map((a) => [a.label, a.signedIn, a.active, a.email])).toEqual([
      ["A1", true, false, null],
      ["A3", true, false, "luka.two@gmail.com"]
    ]);
    expect(snap.agyAccounts?.[0]?.quota.groups[0]?.windows[0]?.usedFraction).toBeCloseTo(0.9);
    expect(snap.agyAccounts?.[1]?.quota.groups[0]?.windows[0]?.usedFraction).toBeCloseTo(0.1);
    // Nothing above switched on its own.
    expect(service.activeAgySlot()).toBeNull();

    snap = await service.setActiveAgyAccount(3);
    expect(snap.activeAccount).toBe(3);
    expect(snap.quota.groups[0]?.windows[0]?.usedFraction).toBeCloseTo(0.1);
    expect(snap.agyAccounts?.find((a) => a.active)?.slot).toBe(3);
    expect(homes).toContain(path.join(accountsDir, "3"));
    expect(JSON.parse(await fs.readFile(path.join(stateDir, "agy-accounts.json"), "utf8"))).toEqual({
      active: 3,
      emails: { 3: "luka.two@gmail.com" }
    });
    expect(make().activeAgySlot()).toBe(3);
    // agy rewrites its log on every run; the hub keeps the email it saw.
    await fs.writeFile(path.join(logDir, "cli.log"), "I1206 a run without a sign-in line\n");
    expect((await make().snapshot("antigravity")).agyAccounts?.[1]?.email).toBe("luka.two@gmail.com");
    expect(service.prepareAgyTurn()).toBe(path.join(accountsDir, "3"));

    // A2 is retired (ADR 0053): it can't be picked or added again.
    await expect(service.setActiveAgyAccount(2)).rejects.toThrow(/Unknown Google account slot/);
    await expect(service.addAgyAccount(2)).rejects.toThrow(/Unknown Google account slot/);
    await expect(service.addAgyAccount()).rejects.toThrow(/Both Google accounts/);
  });

  it("copies the newest local copy of a conversation into the active account before a turn", async () => {
    const { service, accountsDir, realHome } = await setup({ signedIn: { 1: 1, 3: 1 } });
    await service.addAgyAccount();
    await service.addAgyAccount();
    const id = "0b5e2c1e-1111-4000-8000-000000000000";
    const cli = (home: string) => path.join(home, ".gemini", "antigravity-cli");
    const write = async (home: string, text: string, when: Date) => {
      const files = [
        path.join(cli(home), "conversations", `${id}.db`),
        path.join(cli(home), "brain", id, "task.md"),
        path.join(cli(home), "annotations", `${id}.pbtxt`)
      ];
      for (const f of files) {
        await fs.mkdir(path.dirname(f), { recursive: true });
        await fs.writeFile(f, text);
        await fs.utimes(f, when, when);
      }
    };
    // Started on the host login before the accounts existed.
    await write(realHome, "host", new Date("2026-12-06T10:00:00Z"));
    await service.setActiveAgyAccount(1);
    const a1 = path.join(accountsDir, "1");
    expect(service.prepareAgyTurn(id)).toBe(a1);
    expect(await fs.readFile(path.join(cli(a1), "conversations", `${id}.db`), "utf8")).toBe("host");
    expect(await fs.readFile(path.join(cli(a1), "brain", id, "task.md"), "utf8")).toBe("host");

    // Continued on A2 later; switching back to A1 brings A2's newer copy.
    const a3 = path.join(accountsDir, "3");
    await write(a3, "a3", new Date("2026-12-06T12:00:00Z"));
    await fs.writeFile(path.join(cli(a1), "conversations", `${id}.db-wal`), "stale wal");
    service.prepareAgyTurn(id);
    expect(await fs.readFile(path.join(cli(a1), "conversations", `${id}.db`), "utf8")).toBe("a3");
    await expect(fs.stat(path.join(cli(a1), "conversations", `${id}.db-wal`))).rejects.toThrow();
    expect(await fs.readFile(path.join(cli(a1), "annotations", `${id}.pbtxt`), "utf8")).toBe("a3");

    // Path tricks never leave the folder.
    expect(() => service.prepareAgyTurn("../../etc")).not.toThrow();
  });

  it("PUT active-account and POST add-account: 200 on a valid pick, 400 otherwise", async () => {
    const root = await tmpDir();
    const { service } = await setup({ signedIn: { 1: 0.6 } });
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
    const call = (method: string, route: string, body: unknown) =>
      fetch(`${base}/api/accounts/antigravity/${route}`, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });

    expect((await call("PUT", "active-account", { slot: 1 })).status).toBe(400);
    const added = await call("POST", "add-account", {});
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ slot: 1, label: "A1", opened: true });
    const active = await call("PUT", "active-account", { slot: 1 });
    expect(active.status).toBe(200);
    expect(((await active.json()) as { activeAccount: number }).activeAccount).toBe(1);
    expect((await call("PUT", "active-account", { slot: "1" })).status).toBe(400);
    expect((await call("POST", "add-account", { slot: 9 })).status).toBe(400);
  });

  it("merges newer claude-statusline.json readings and hydrates persisted agy usage cache on boot", async () => {
    const stateDir = await tmpDir();
    const statusLineFile = path.join(stateDir, "claude-statusline.json");
    const observedAt = new Date(Date.now() + 60_000).toISOString();
    await fs.writeFile(
      statusLineFile,
      JSON.stringify({
        written_at: observedAt,
        rate_limits: {
          five_hour: { used_percentage: 42, resets_at: Math.floor((Date.now() + 3_600_000) / 1000) }
        }
      })
    );

    const calls: string[][] = [];
    const s1 = new AccountsService({ stateDir, statusLineFile, run: fakeRunner(calls) });
    const left = s1.claudeFiveHourLeft(new Date());
    expect(left).not.toBeNull();
    expect(left!.left).toBeCloseTo(0.58, 2);

    // Fetch agy usage once so cache is persisted to disk
    await s1.snapshot("antigravity", { refresh: true });
    const s2 = new AccountsService({ stateDir, statusLineFile, run: fakeRunner([]) });
    expect(s2.cachedAgyQuota()).not.toBeNull();
    expect(s2.cachedAgyQuota()!.groups.length).toBeGreaterThan(0);
  });
});

// Shapes from codex-cli 0.175.0 (`account/rateLimits/read`, `model/list`), trimmed.
const CODEX_LIMITS = {
  limitId: "codex",
  primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: 1797077958 },
  secondary: { usedPercent: 10, windowDurationMins: 10080, resetsAt: 1797664758 },
  planType: "plus"
};
const CODEX_MODELS = {
  data: [
    {
      id: "gpt-6.2-sol",
      displayName: "GPT-6.2-Sol",
      description: "Fast, go-to model for coding and everyday work.",
      hidden: false,
      supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"].map((reasoningEffort) => ({ reasoningEffort })),
      defaultReasoningEffort: "low",
      isDefault: true
    },
    { id: "gpt-6.1-terra", displayName: "GPT-6.1-Terra", hidden: false, supportedReasoningEfforts: [{ reasoningEffort: "medium" }], isDefault: false },
    { id: "secret", hidden: true }
  ]
};

describe("Codex account (kickoff slice 2)", () => {
  it("is hidden until Codex is set up on this machine", async () => {
    const { service } = await makeService();
    expect((await service.snapshots()).map((s) => s.agent)).toEqual(["claude", "antigravity"]);
  });

  it("shows Codex's own limits and models, defaults to Luka's pick and leaves out `ultra`", async () => {
    let reads = 0;
    const { service, stateDir } = await makeService({
      codexRead: async () => {
        reads++;
        return { rateLimits: CODEX_LIMITS, models: CODEX_MODELS, accountType: "chatgpt", planType: "plus" };
      }
    });
    const snap = await service.snapshot("codex");
    expect(snap.displayName).toBe("Codex");
    expect(snap.quota.source).toBe("live");
    expect(snap.quota.activeGroup).toBe("ChatGPT Plus");
    expect(snap.quota.groups[0].windows.map((w) => [w.window, w.usedFraction])).toEqual([["5h", 0.3], ["week", 0.1]]);
    expect(snap.models.map((m) => m.id)).toEqual(["gpt-6.2-sol", "gpt-6.1-terra"]);
    expect(snap.models[0].efforts).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(snap.selection).toEqual({ model: "gpt-6.2-sol", effort: "medium" });
    expect(snap.cliDefault?.model).toBe("gpt-6.2-sol");

    await service.snapshot("codex");
    expect(reads).toBe(1);
    await service.refresh("codex");
    expect(reads).toBe(2);

    // A reading pushed during a turn keeps the window it did not mention and survives a restart.
    service.recordCodexRateLimit({ observedAt: new Date().toISOString(), windows: [{ window: "5h", usedFraction: 1, resetsAt: null, status: "rejected" }] });
    const reloaded = new AccountsService({ stateDir, run: fakeRunner([]) });
    expect(reloaded.codexQuotaSnapshot()?.windows.map((w) => [w.window, w.usedFraction])).toEqual([["5h", 1], ["week", 0.1]]);
  });

  it("says how to sign in when Codex uses an API key", async () => {
    const { service } = await makeService({
      codexRead: async () => ({ rateLimits: null, models: CODEX_MODELS, accountType: "apiKey" })
    });
    const snap = await service.snapshot("codex");
    expect(snap.quota.note).toMatch(/codex logout/);
  });

  it("saves a Codex pick and fits the effort to the model", async () => {
    const { service } = await makeService({
      codexRead: async () => ({ rateLimits: CODEX_LIMITS, models: CODEX_MODELS, accountType: "chatgpt" })
    });
    const snap = await service.setSelection("codex", { model: "gpt-6.1-terra", effort: "max" });
    expect(snap.selection).toEqual({ model: "gpt-6.1-terra", effort: "medium" });
  });
});

describe("Health and Usage agree on Codex (S12)", () => {
  it("telemetry stops saying Ready once Codex's own read says its server exited", async () => {
    const root = await tmpDir();
    let exited = true;
    const { service } = await makeService({
      codexRead: async () => {
        if (exited) throw new Error("Codex app-server exited before it answered (code 1)\n  at stderr line two");
        return { rateLimits: CODEX_LIMITS, models: CODEX_MODELS, accountType: "chatgpt" };
      }
    });
    // A controlled engine: the command is there (`--version` works), its app-server is not.
    const codex = { id: "codex", displayName: "Codex", capabilities: [], stub: false, mode: "cli", available: async () => true };
    const { server, db } = createAppServer({
      adapters: [codex as never],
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
    const codexRow = async () => ((await (await fetch(`${base}/api/telemetry`)).json()) as {
      agents: Array<{ id: string; available: boolean; statusLabel: string; readinessError: string | null }>;
    }).agents.find((a) => a.id === "codex")!;

    // Before any read, the hub knows nothing against Codex.
    expect(await codexRow()).toMatchObject({ statusLabel: "Ready", readinessError: null });
    // Usage reads it and shows the error...
    const usage = (await (await fetch(`${base}/api/accounts`)).json()) as { accounts: Array<{ agent: string; quota: { error?: string } }> };
    expect(usage.accounts.find((a) => a.agent === "codex")?.quota.error).toMatch(/app-server exited/);
    // ...and Health says the same, in one line, with the command still available.
    expect(await codexRow()).toMatchObject({ available: true, statusLabel: "Not ready", readinessError: "Codex app-server exited before it answered (code 1)" });

    exited = false;
    await service.refresh("codex");
    expect(await codexRow()).toMatchObject({ statusLabel: "Ready", readinessError: null });
  });
});
