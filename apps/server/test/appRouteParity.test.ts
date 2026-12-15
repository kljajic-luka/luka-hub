import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentAdapter } from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { createAppServer, type AppServerDeps } from "../src/server.js";
import type { PersonalToolsMonitor } from "../src/tools.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

// A 1×1 PNG.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

async function start(options: (root: string) => Partial<AppServerDeps> = () => ({})) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "hub-a8-")));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  const toolStatus = [{ id: "gh", label: "GitHub CLI", ok: true, detail: "signed in" }];
  const toolsMonitor = { getStatus: async (refresh: boolean) => toolStatus.map((t) => ({ ...t, refresh })) } as unknown as PersonalToolsMonitor;
  const hub = createAppServer({
    adapters: [], hubDir: root, brainDir: path.join(root, "brain"), getRemoteAddress: () => "127.0.0.1",
    toolsMonitor, ...options(root)
  });
  cleanups.push(async () => {
    await hub.cancelHistoryRecovery();
    hub.db.close();
  });
  const call = async (method: string, route: string, body?: unknown) => {
    const res = await hub.app.fetch(new Request(`http://127.0.0.1:3001${route}`, {
      method,
      headers: { host: "127.0.0.1:3001", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    }));
    const type = res.headers.get("content-type") ?? "";
    const out = type.includes("json") ? await res.json() as unknown
      : type.startsWith("image/") ? `${(await res.arrayBuffer()).byteLength} bytes` : (await res.text()).slice(0, 80);
    return { status: res.status, type, body: out };
  };
  const snapshot = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, v: unknown) => typeof v === "string"
    ? v.replaceAll(root, "<tmp>")
      .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}[-:]\d{2}[-:]\d{2}(?:[.-]\d{3})?Z\b/g, "<time>")
      .replace(/-[0-9a-f]{8}\.png\b/g, "-<id>.png")
      .replace(/^Cooldown until .+$/, "Cooldown until <local time>")
    : v));
  return { ...hub, root, call, snapshot };
}

describe("app composition parity with the inline server (ADR 0070 A8)", () => {
  it("registers every route and middleware in the same order", async () => {
    const { app } = await start();
    expect(app.routes.map((r) => `${r.method} ${r.path}`)).toMatchSnapshot();
  });

  it("serves host tools and the honest telemetry", async () => {
    const adapter = (id: string, displayName: string, available: boolean) => ({
      id, displayName, stub: true, available: async () => available,
      send: async () => ({ agent: id, text: "" }), stream: async function* () {}
    }) as unknown as AgentAdapter;
    const s = await start(() => ({ adapters: [adapter("claude", "Claude Code", true), adapter("antigravity", "Antigravity", true), adapter("codex", "Codex", false)] }));
    s.db.recordUsage({ threadId: null, workspaceId: "global", agent: "claude", status: "rate_limited", signalCode: "rate_limited", cooldownUntil: "2999-01-01T00:00:00.000Z", kind: "thread" });
    s.db.recordUsage({ threadId: null, workspaceId: "global", agent: "antigravity", status: "error", signalCode: "error", detail: "boom", kind: "thread" });
    expect(s.snapshot({
      tools: await s.call("GET", "/api/tools"),
      toolsRefresh: await s.call("GET", "/api/tools?refresh=1"),
      telemetry: await s.call("GET", "/api/telemetry"),
      telemetryUnknown: await s.call("GET", "/api/telemetry?workspaceId=nope")
    })).toMatchSnapshot();
  });

  it("files craft notes, serves their screenshots and validates Craft Lab saves", async () => {
    const saves: unknown[] = [];
    const s = await start(() => ({
      craftLabSave: async (opts) => {
        saves.push(opts.save);
        return { branch: "style/craft-lab-parity", url: "https://example.test/pull/1", changes: [] };
      }
    }));
    const note = await s.call("POST", "/api/findings/craft-note", {
      note: "Too much padding above the send button", route: "/thread", component: "composer",
      view: "Home", width: 390.4, theme: "dark", rect: { x: 1, y: 2, width: 3, height: 4 }, image: PNG
    });
    const shot = (note.body as { screenshot: string }).screenshot;
    expect(s.snapshot({
      note,
      again: await s.call("POST", "/api/findings/craft-note", {
        note: "Too much padding above the send button", route: "/thread", component: "composer"
      }),
      shortNote: await s.call("POST", "/api/findings/craft-note", { note: "x", route: "/", component: "a" }),
      badImage: await s.call("POST", "/api/findings/craft-note", { note: "Fine note", route: "/", component: "a", image: "data:image/png;base64,AAAA" }),
      shot: await s.call("GET", `/api/craft-notes/${path.basename(shot)}`),
      badShotName: await s.call("GET", "/api/craft-notes/..%2Fsecret.png"),
      missingShot: await s.call("GET", "/api/craft-notes/missing.png"),
      badSave: await s.call("POST", "/api/craft/save", { colors: [{ theme: "dark", name: "--color-fg", value: "red" }] }),
      notObject: await s.call("POST", "/api/craft/save", [1]),
      save: await s.call("POST", "/api/craft/save", { motion: { "--press-scale": "0.96" } }),
      saves
    })).toMatchSnapshot();
  });

  it("answers the auto-run, findings, watch, company, command and update routers when their services are off", async () => {
    const s = await start();
    s.db.createThread({ id: "t1", workspaceId: "global", title: "Commands" });
    expect(s.snapshot({
      autoRuns: await s.call("GET", "/api/auto-runs"),
      autoRunStart: await s.call("POST", "/api/auto-runs/start", {}),
      findings: await s.call("GET", "/api/findings"),
      finding: await s.call("GET", "/api/findings/999"),
      brief: await s.call("GET", "/api/morning-brief"),
      watch: await s.call("GET", "/api/watch/status"),
      company: await s.call("GET", "/api/company"),
      commands: await s.call("GET", "/api/threads/t1/commands"),
      commandUnknownThread: await s.call("POST", "/api/threads/nope/commands", { command: "ls" }),
      commandOutput: await s.call("GET", "/api/commands/nope/output"),
      update: await s.call("GET", "/api/hub/update"),
      updateCheck: await s.call("POST", "/api/hub/update/check", {})
    })).toMatchSnapshot();
  });

  it("keeps the API fallback and the single-page fallback", async () => {
    const s = await start((root) => ({ webDistDir: path.join(root, "web") }));
    await fs.mkdir(path.join(s.root, "web", "assets"), { recursive: true });
    await fs.writeFile(path.join(s.root, "web", "index.html"), "<!doctype html><title>Hub</title>");
    await fs.writeFile(path.join(s.root, "web", "assets", "app.js"), "console.log(1);");
    expect(s.snapshot({
      unknownApi: await s.call("GET", "/api/nope"),
      unknownApiPost: await s.call("POST", "/api/nope", {}),
      root: await s.call("GET", "/"),
      deepLink: await s.call("GET", "/thread/abc"),
      asset: await s.call("GET", "/assets/app.js")
    })).toMatchSnapshot();
  });
});
