/**
 * Route parity for the vertical modules split out of server.ts (ADR 0070 slice A3):
 * accounts, notifications (with needs-you) and voice (with transcribe). The inline snapshots
 * were recorded against the inline routes before the move, so any change in a status code
 * or a JSON body of a moved endpoint fails here.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SelectionError, type AccountSnapshot, type AccountsService } from "../src/accounts.js";
import type { BrainDeliveryService } from "../src/brainDelivery.js";
import type { ClaudeConnection } from "../src/claudeConnection.js";
import { createAppServer, type AppServerDeps } from "../src/server.js";
import { TranscriberUnavailableError, type Transcriber } from "../src/transcribe.js";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function start(extra: Partial<AppServerDeps> = {}) {
  // Short path: the transcriber's unix socket limit does not apply, but keep tmp paths small.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "lh-par-"));
  const { server, db } = createAppServer({
    adapters: [],
    hubDir: root,
    brainDir: path.join(root, "brain"),
    projectsRoot: path.join(root, "projects"),
    ...extra
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Unexpected address");
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${addr.port}`;
  return { base, db, host: `127.0.0.1:${addr.port}` };
}

/** Status and body, with generated ids and times replaced so the snapshot is stable. */
async function call(base: string, method: string, route: string, init: { json?: unknown; body?: BodyInit; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  let body = init.body;
  if (init.json !== undefined) {
    headers["content-type"] ??= "application/json";
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`${base}${route}`, { method, headers, body });
  const type = res.headers.get("content-type") ?? "";
  const raw = type.includes("application/json") ? await res.json() : (await res.arrayBuffer()).byteLength;
  return { status: res.status, body: stable(raw) };
}

function stable(value: unknown): unknown {
  if (typeof value === "string") {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) return "<time>";
    return value.replace(/\d{8}T\d{6}Z-[0-9a-f]{8}/g, "<recording>").replace(/\/[^\s"]*lh-par-[^\s"]*/g, "<tmp>");
  }
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stable(v)]));
  }
  return value;
}

function makeWav(samples = 1600): Buffer {
  const data = samples * 2;
  const buf = Buffer.alloc(44 + data);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + data, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(data, 40);
  return buf;
}

function snapshotOf(agent: "claude" | "antigravity", selection = { model: "haiku", effort: "low" as const }): AccountSnapshot {
  return {
    agent,
    displayName: agent === "claude" ? "Claude" : "Antigravity",
    quota: { source: "live", activeGroup: "Group A", groups: [] },
    models: [
      { id: "haiku", label: "Haiku", efforts: ["low", "high"], defaultEffort: "low", quotaGroup: "Group A" },
      { id: "fable", label: "Fable", efforts: ["high"], defaultEffort: "high", quotaGroup: "Group B" }
    ],
    selection,
    cliDefault: null
  } as unknown as AccountSnapshot;
}

/** Only what the account routes call; every method answers in a fixed way. */
function fakeAccounts(): AccountsService {
  let selection: AccountSnapshot["selection"] = { model: "haiku", effort: "low" };
  return {
    snapshots: async () => [snapshotOf("claude"), snapshotOf("antigravity")],
    snapshot: async (agent: "claude" | "antigravity") => snapshotOf(agent, selection as never),
    refresh: async (agent: string) => {
      if (agent === "antigravity") throw new Error("agy usage is down");
      return snapshotOf("claude");
    },
    setResetCheck: async (enabled: boolean, agent: string, automatic: boolean) => {
      if (agent === "antigravity") throw new SelectionError("Reset check is not available");
      return { agent, enabled, automatic };
    },
    setSelection: async (_agent: string, input: { model?: unknown }) => {
      if (input.model === "gpt-9") throw new SelectionError("Unknown Claude model: gpt-9");
      selection = { model: String(input.model ?? "haiku"), effort: "low" };
      return snapshotOf("claude", selection as never);
    },
    setActiveAgyAccount: async (slot: unknown) => {
      if (slot !== 1) throw new SelectionError("Unknown account slot");
      return { activeAccount: 1 };
    },
    addAgyAccount: async (slot: unknown) => {
      if (slot === 9) throw new SelectionError("No free slot");
      return { slot: 1, label: "A1", opened: true };
    },
    getSelection: () => selection
  } as unknown as AccountsService;
}

describe("accounts module routes (parity with the inline routes)", () => {
  it("answers 503 without an accounts service and keeps every status and body", async () => {
    const { base } = await start();
    expect(await call(base, "GET", "/api/accounts")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Account usage is not configured on this hub",
        },
        "status": 503,
      }
    `);
    expect(await call(base, "GET", "/api/accounts/claude")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Account usage is not configured on this hub",
        },
        "status": 503,
      }
    `);
    expect(await call(base, "GET", "/api/accounts/grok")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "No subscription account for agent: grok",
        },
        "status": 404,
      }
    `);
    expect(await call(base, "POST", "/api/accounts/claude/connection", { json: {} })).toMatchInlineSnapshot(`
      {
        "body": {
          "state": "unavailable",
        },
        "status": 200,
      }
    `);
  });

  it("reads, refreshes and saves picks with the same codes", async () => {
    const { base, db } = await start({ accounts: fakeAccounts() });
    expect(await call(base, "GET", "/api/accounts")).toMatchInlineSnapshot(`
      {
        "body": {
          "accounts": [
            {
              "agent": "claude",
              "cliDefault": null,
              "displayName": "Claude",
              "models": [
                {
                  "defaultEffort": "low",
                  "efforts": [
                    "low",
                    "high",
                  ],
                  "id": "haiku",
                  "label": "Haiku",
                  "quotaGroup": "Group A",
                },
                {
                  "defaultEffort": "high",
                  "efforts": [
                    "high",
                  ],
                  "id": "fable",
                  "label": "Fable",
                  "quotaGroup": "Group B",
                },
              ],
              "quota": {
                "activeGroup": "Group A",
                "groups": [],
                "source": "live",
              },
              "selection": {
                "effort": "low",
                "model": "haiku",
              },
            },
            {
              "agent": "antigravity",
              "cliDefault": null,
              "displayName": "Antigravity",
              "models": [
                {
                  "defaultEffort": "low",
                  "efforts": [
                    "low",
                    "high",
                  ],
                  "id": "haiku",
                  "label": "Haiku",
                  "quotaGroup": "Group A",
                },
                {
                  "defaultEffort": "high",
                  "efforts": [
                    "high",
                  ],
                  "id": "fable",
                  "label": "Fable",
                  "quotaGroup": "Group B",
                },
              ],
              "quota": {
                "activeGroup": "Group A",
                "groups": [],
                "source": "live",
              },
              "selection": {
                "effort": "low",
                "model": "haiku",
              },
            },
          ],
        },
        "status": 200,
      }
    `);
    expect(await call(base, "GET", "/api/accounts/antigravity")).toMatchInlineSnapshot(`
      {
        "body": {
          "agent": "antigravity",
          "cliDefault": null,
          "displayName": "Antigravity",
          "models": [
            {
              "defaultEffort": "low",
              "efforts": [
                "low",
                "high",
              ],
              "id": "haiku",
              "label": "Haiku",
              "quotaGroup": "Group A",
            },
            {
              "defaultEffort": "high",
              "efforts": [
                "high",
              ],
              "id": "fable",
              "label": "Fable",
              "quotaGroup": "Group B",
            },
          ],
          "quota": {
            "activeGroup": "Group A",
            "groups": [],
            "source": "live",
          },
          "selection": {
            "effort": "low",
            "model": "haiku",
          },
        },
        "status": 200,
      }
    `);
    expect(await call(base, "GET", "/api/accounts/grok")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "No subscription account for agent: grok",
        },
        "status": 404,
      }
    `);
    expect((await call(base, "POST", "/api/accounts/claude/refresh")).status).toBe(200);
    expect(await call(base, "POST", "/api/accounts/antigravity/refresh")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "agy usage is down",
        },
        "status": 502,
      }
    `);
    expect(await call(base, "POST", "/api/accounts/codex/refresh")).toMatchInlineSnapshot(`
      {
        "body": {
          "agent": "claude",
          "cliDefault": null,
          "displayName": "Claude",
          "models": [
            {
              "defaultEffort": "low",
              "efforts": [
                "low",
                "high",
              ],
              "id": "haiku",
              "label": "Haiku",
              "quotaGroup": "Group A",
            },
            {
              "defaultEffort": "high",
              "efforts": [
                "high",
              ],
              "id": "fable",
              "label": "Fable",
              "quotaGroup": "Group B",
            },
          ],
          "quota": {
            "activeGroup": "Group A",
            "groups": [],
            "source": "live",
          },
          "selection": {
            "effort": "low",
            "model": "haiku",
          },
        },
        "status": 200,
      }
    `);

    const reset = (agent: string, json: unknown) => call(base, "PUT", `/api/accounts/${agent}/reset-check`, { json });
    expect(await reset("claude", {})).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Expected enabled",
        },
        "status": 400,
      }
    `);
    expect(await reset("claude", { enabled: true, automatic: "yes" })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Expected automatic flag",
        },
        "status": 400,
      }
    `);
    expect(await reset("codex", { enabled: true, automatic: true, includedOnly: true })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Confirm the dedicated personal Plus profile",
        },
        "status": 400,
      }
    `);
    expect(await reset("claude", { enabled: true, automatic: true })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Confirm paid usage is off",
        },
        "status": 400,
      }
    `);
    expect(await reset("claude", { enabled: true, automatic: true, includedOnly: true })).toMatchInlineSnapshot(`
      {
        "body": {
          "agent": "claude",
          "automatic": true,
          "enabled": true,
        },
        "status": 200,
      }
    `);
    expect(await reset("antigravity", { enabled: false })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Reset check is not available",
        },
        "status": 400,
      }
    `);
    expect(await call(base, "PUT", "/api/accounts/claude/reset-check", { body: "{", headers: { "content-type": "application/json" } })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid JSON request body",
        },
        "status": 400,
      }
    `);

    const pick = (json: unknown) => call(base, "PUT", "/api/accounts/claude/selection", { json });
    expect((await pick({ model: "fable" })).body).toMatchObject({ selection: { model: "fable" } });
    expect(await pick({ model: "gpt-9" })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Unknown Claude model: gpt-9",
        },
        "status": 400,
      }
    `);
    expect(await pick({ model: "haiku", threadId: 7 })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid threadId",
        },
        "status": 400,
      }
    `);
    expect(await pick({ model: "haiku", threadId: "missing" })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Unknown thread: missing",
        },
        "status": 404,
      }
    `);
    const ws = db.listWorkspaces()[0];
    const thread = db.createThread({ workspaceId: ws.id, title: "Parity", activeAgent: "claude", mode: "ask" } as never);
    const saved = await pick({ model: "fable", effort: "high", threadId: thread.id });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ agent: "claude", selection: { model: "fable", effort: "high", revision: expect.any(Number) }, quota: { activeGroup: "Group B" } });
    expect(await pick({ model: "nope", threadId: thread.id })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Unknown Claude model: nope",
        },
        "status": 400,
      }
    `);
    expect(db.getThread(thread.id)?.modelSelections?.claude).toMatchObject({ model: "fable", effort: "high" });

    const agy = (method: string, route: string, json?: unknown) => call(base, method, `/api/accounts/antigravity/${route}`, json === undefined ? {} : { json });
    expect(await agy("PUT", "active-account", { slot: 1 })).toMatchInlineSnapshot(`
      {
        "body": {
          "activeAccount": 1,
        },
        "status": 200,
      }
    `);
    expect(await agy("PUT", "active-account", { slot: "1" })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Unknown account slot",
        },
        "status": 400,
      }
    `);
    expect(await agy("POST", "add-account", {})).toMatchInlineSnapshot(`
      {
        "body": {
          "label": "A1",
          "opened": true,
          "slot": 1,
        },
        "status": 200,
      }
    `);
    expect(await agy("POST", "add-account")).toMatchInlineSnapshot(`
      {
        "body": {
          "label": "A1",
          "opened": true,
          "slot": 1,
        },
        "status": 200,
      }
    `);
    expect(await call(base, "POST", "/api/accounts/antigravity/add-account", { body: "{", headers: { "content-type": "application/json" } })).toMatchInlineSnapshot(`
      {
        "body": {
          "label": "A1",
          "opened": true,
          "slot": 1,
        },
        "status": 200,
      }
    `);
    expect(await agy("POST", "add-account", { slot: 9 })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "No free slot",
        },
        "status": 400,
      }
    `);
  });

  it("guards the Claude connection the same way", async () => {
    const acts: unknown[][] = [];
    const connection = {
      act: async (...args: unknown[]) => {
        acts.push(args);
        if (args[1] === "boom") throw new Error("nope");
        return { state: "ready", email: null };
      }
    } as unknown as ClaudeConnection;
    const { base, host } = await start({ connection });
    const owner = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
    const same = { origin: `http://${host}` };
    const route = "/api/accounts/claude/connection";
    expect(await call(base, "POST", route, { json: { owner, action: "check" } })).toMatchInlineSnapshot(`
      {
        "body": {
          "state": "unknown",
        },
        "status": 403,
      }
    `);
    expect(await call(base, "POST", route, { json: { owner, action: "check" }, headers: { origin: "http://elsewhere.test" } })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Cross-origin request from "elsewhere.test" blocked",
        },
        "status": 403,
      }
    `);
    expect(await call(base, "POST", route, { body: JSON.stringify({ owner }), headers: { ...same, "content-type": "text/plain" } })).toMatchInlineSnapshot(`
      {
        "body": {
          "state": "unknown",
        },
        "status": 403,
      }
    `);
    expect(await call(base, "POST", route, { json: { owner: "short", action: "check" }, headers: same })).toMatchInlineSnapshot(`
      {
        "body": {
          "state": "unknown",
        },
        "status": 400,
      }
    `);
    expect(await call(base, "POST", route, { json: { owner, action: "boom" }, headers: same })).toMatchInlineSnapshot(`
      {
        "body": {
          "state": "unknown",
        },
        "status": 400,
      }
    `);
    const ok = await call(base, "POST", route, { json: { owner, action: "confirm", value: "v", id: "i" }, headers: same });
    expect(ok).toMatchInlineSnapshot(`
      {
        "body": {
          "email": null,
          "state": "ready",
        },
        "status": 200,
      }
    `);
    expect(acts.at(-1)).toEqual([owner, "confirm", "v", "i"]);
    const res = await fetch(`${base}${route}`, { method: "POST", headers: { ...same, "content-type": "application/json" }, body: JSON.stringify({ owner, action: "check" }) });
    expect([res.headers.get("cache-control"), res.headers.get("referrer-policy")]).toEqual(["no-store", "no-referrer"]);
  });
});

describe("notifications module routes (parity with the inline routes)", () => {
  it("serves settings, test, presence and needs-you with the same codes and shapes", async () => {
    const issues = [{ code: "over-cap", message: "core.md is over its cap" }];
    const { base } = await start({ brainDelivery: { issues: () => issues } as unknown as BrainDeliveryService });
    expect(await call(base, "GET", "/api/notifications/settings")).toMatchInlineSnapshot(`
      {
        "body": {
          "configured": false,
          "provider": "unconfigured",
          "settings": {
            "enabled": true,
            "events": {
              "done": true,
              "error": true,
              "needsYou": true,
              "pr": true,
              "quota": true,
              "stalled": true,
            },
            "quietHours": {
              "allowUrgent": true,
              "enabled": false,
              "end": "07:00",
              "start": "23:00",
            },
          },
        },
        "status": 200,
      }
    `);
    expect(await call(base, "PUT", "/api/notifications/settings", { json: { enabled: false } })).toMatchInlineSnapshot(`
      {
        "body": {
          "configured": false,
          "provider": "unconfigured",
          "settings": {
            "enabled": false,
            "events": {
              "done": true,
              "error": true,
              "needsYou": true,
              "pr": true,
              "quota": true,
              "stalled": true,
            },
            "quietHours": {
              "allowUrgent": true,
              "enabled": false,
              "end": "07:00",
              "start": "23:00",
            },
          },
        },
        "status": 200,
      }
    `);
    expect(await call(base, "PUT", "/api/notifications/settings", { body: "[", headers: { "content-type": "application/json" } })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid JSON request body",
        },
        "status": 400,
      }
    `);
    expect(await call(base, "POST", "/api/notifications/test")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Push notifications are not configured on this hub (set HUB_PUSH_NTFY_URL and HUB_PUSH_NTFY_TOPIC).",
        },
        "status": 503,
      }
    `);
    expect(await call(base, "POST", "/api/notifications/presence", { json: { threadId: "t-1", visible: true } })).toMatchInlineSnapshot(`
      {
        "body": {
          "ok": true,
        },
        "status": 200,
      }
    `);
    expect(await call(base, "POST", "/api/notifications/presence", { json: { threadId: 4 } })).toMatchInlineSnapshot(`
      {
        "body": {
          "ok": true,
        },
        "status": 200,
      }
    `);
    expect(await call(base, "GET", "/api/needs-you")).toMatchInlineSnapshot(`
      {
        "body": {
          "alerts": [
            {
              "agent": "brain",
              "code": "over-cap",
              "message": "core.md is over its cap",
              "since": "",
            },
          ],
          "count": 1,
          "items": [],
        },
        "status": 200,
      }
    `);
  });

  it("reports a failed test push as 502 once push is configured", async () => {
    const { base } = await start({
      publicUrl: "https://hub.example.ts.net",
      push: { name: "ntfy", send: async () => { throw new Error("ntfy is down"); } }
    });
    expect(await call(base, "POST", "/api/notifications/test")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "ntfy is down",
        },
        "status": 502,
      }
    `);
  });
});

describe("voice module routes (parity with the inline routes)", () => {
  it("answers without a transcriber the same way", async () => {
    const { base } = await start();
    expect(await call(base, "GET", "/api/transcribe/status")).toMatchInlineSnapshot(`
      {
        "body": {
          "available": false,
          "reason": "Voice input is not configured on this hub",
          "running": false,
        },
        "status": 200,
      }
    `);
    expect(await call(base, "POST", "/api/transcribe/warm")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Voice input is not configured on this hub",
        },
        "status": 503,
      }
    `);
    expect(await call(base, "POST", "/api/transcribe", { body: new Uint8Array(makeWav()) })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Voice input is not configured on this hub",
        },
        "status": 503,
      }
    `);
  });

  it("transcribes, warms and maps engine errors to the same codes", async () => {
    let mode: "ok" | "down" | "broken" = "ok";
    const transcriber: Transcriber = {
      status: () => ({ available: true, running: mode === "ok", model: "fake.bin", language: "en" }),
      warm: async () => {
        if (mode === "down") throw new TranscriberUnavailableError("whisper is not installed");
        if (mode === "broken") throw new Error("warm crashed");
      },
      transcribe: async () => {
        if (mode === "down") throw new TranscriberUnavailableError("whisper is not installed");
        if (mode === "broken") throw new Error("decoder crashed");
        return { text: "hello hub", ms: 5 };
      },
      close: () => undefined
    };
    const { base } = await start({ transcriber });
    const wav = { body: new Uint8Array(makeWav()) };
    expect(await call(base, "GET", "/api/transcribe/status")).toMatchInlineSnapshot(`
      {
        "body": {
          "available": true,
          "language": "en",
          "model": "fake.bin",
          "running": true,
        },
        "status": 200,
      }
    `);
    expect(await call(base, "POST", "/api/transcribe/warm")).toMatchInlineSnapshot(`
      {
        "body": {
          "ok": true,
        },
        "status": 200,
      }
    `);
    expect(await call(base, "POST", "/api/transcribe", wav)).toMatchInlineSnapshot(`
      {
        "body": {
          "ms": 5,
          "text": "hello hub",
        },
        "status": 200,
      }
    `);
    expect(await call(base, "POST", "/api/transcribe", { body: "not a wav recording at all, nothing like one" })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Expected a WAV recording",
        },
        "status": 400,
      }
    `);
    expect(await call(base, "POST", "/api/transcribe", { body: new Uint8Array(12 * 1024 * 1024 + 1) })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Recording too long",
        },
        "status": 413,
      }
    `);
    mode = "down";
    expect(await call(base, "POST", "/api/transcribe/warm")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "whisper is not installed",
        },
        "status": 503,
      }
    `);
    expect(await call(base, "POST", "/api/transcribe", wav)).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "whisper is not installed",
        },
        "status": 503,
      }
    `);
    mode = "broken";
    expect(await call(base, "POST", "/api/transcribe/warm")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "warm crashed",
        },
        "status": 500,
      }
    `);
    expect(await call(base, "POST", "/api/transcribe", wav)).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "decoder crashed",
        },
        "status": 502,
      }
    `);
  });

  it("keeps the recordings API: create, list, patch, audio ranges and delete", async () => {
    const { base } = await start();
    const audio = new Uint8Array(Buffer.from("0123456789"));
    expect(await call(base, "POST", "/api/voice/recordings", { body: new Uint8Array() })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Recording audio is empty",
        },
        "status": 400,
      }
    `);
    const created = await call(base, "POST", "/api/voice/recordings?seconds=2.5&workspaceId=ws-1&threadId=t-1&createdAt=2026-12-15T10:00:00.000Z", {
      body: audio,
      headers: { "content-type": "audio/webm" }
    });
    expect(created).toMatchInlineSnapshot(`
      {
        "body": {
          "recording": {
            "audioFile": "<recording>.webm",
            "createdAt": "<time>",
            "id": "<recording>",
            "mimeType": "audio/webm",
            "seconds": 2.5,
            "sizeBytes": 10,
            "status": "uploaded",
            "threadId": "t-1",
            "workspaceId": "ws-1",
          },
        },
        "status": 201,
      }
    `);
    const id = ((await (await fetch(`${base}/api/voice/recordings`)).json()) as { recordings: Array<{ id: string }> }).recordings[0].id;
    expect(await call(base, "GET", "/api/voice/recordings")).toMatchInlineSnapshot(`
      {
        "body": {
          "recordings": [
            {
              "audioFile": "<recording>.webm",
              "createdAt": "<time>",
              "id": "<recording>",
              "mimeType": "audio/webm",
              "seconds": 2.5,
              "sizeBytes": 10,
              "status": "uploaded",
              "threadId": "t-1",
              "workspaceId": "ws-1",
            },
          ],
          "retentionDays": 7,
        },
        "status": 200,
      }
    `);

    const patch = (target: string, json: unknown) => call(base, "PATCH", `/api/voice/recordings/${target}`, { json });
    expect(await patch(id, { status: "transcribed", transcript: "hello", seconds: 3, transcribedAt: "2026-12-15T10:01:00.000Z" })).toMatchInlineSnapshot(`
      {
        "body": {
          "recording": {
            "audioFile": "<recording>.webm",
            "createdAt": "<time>",
            "id": "<recording>",
            "mimeType": "audio/webm",
            "seconds": 3,
            "sizeBytes": 10,
            "status": "transcribed",
            "threadId": "t-1",
            "transcribedAt": "<time>",
            "transcript": "hello",
            "workspaceId": "ws-1",
          },
        },
        "status": 200,
      }
    `);
    expect(await patch(id, { status: "lost" })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid recording status",
        },
        "status": 400,
      }
    `);
    expect(await patch(id, { seconds: -1 })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid recording duration",
        },
        "status": 400,
      }
    `);
    expect(await patch(id, { transcript: 5 })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid transcript",
        },
        "status": 400,
      }
    `);
    expect(await patch(id, { lastError: 5 })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid lastError",
        },
        "status": 400,
      }
    `);
    expect(await patch("bad!id", {})).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid recording id",
        },
        "status": 400,
      }
    `);
    expect(await patch("vr-missing", { status: "error" })).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Unknown recording: vr-missing",
        },
        "status": 404,
      }
    `);

    const audioRoute = `/api/voice/recordings/${id}/audio`;
    const full = await fetch(`${base}${audioRoute}`);
    expect([full.status, full.headers.get("content-length"), full.headers.get("accept-ranges"), await full.text()]).toEqual([200, "10", "bytes", "0123456789"]);
    const ranges: Array<[string, number, string | null, string]> = [];
    for (const range of ["bytes=2-4", "bytes=-3", "bytes=7-", "bytes=20-30", "bytes=-", "items=0-1"]) {
      const res = await fetch(`${base}${audioRoute}`, { headers: { range } });
      ranges.push([range, res.status, res.headers.get("content-range"), await res.text()]);
    }
    expect(ranges).toMatchInlineSnapshot(`
      [
        [
          "bytes=2-4",
          206,
          "bytes 2-4/10",
          "234",
        ],
        [
          "bytes=-3",
          206,
          "bytes 7-9/10",
          "789",
        ],
        [
          "bytes=7-",
          206,
          "bytes 7-9/10",
          "789",
        ],
        [
          "bytes=20-30",
          416,
          "bytes */10",
          "",
        ],
        [
          "bytes=-",
          416,
          "bytes */10",
          "",
        ],
        [
          "items=0-1",
          416,
          "bytes */10",
          "",
        ],
      ]
    `);
    expect(await call(base, "GET", "/api/voice/recordings/bad!id/audio")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid recording id",
        },
        "status": 400,
      }
    `);
    expect(await call(base, "GET", "/api/voice/recordings/vr-missing/audio")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Unknown recording: vr-missing",
        },
        "status": 404,
      }
    `);

    expect(await call(base, "DELETE", "/api/voice/recordings/bad!id")).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid recording id",
        },
        "status": 400,
      }
    `);
    expect(await call(base, "DELETE", `/api/voice/recordings/${id}`)).toMatchInlineSnapshot(`
      {
        "body": {
          "ok": true,
        },
        "status": 200,
      }
    `);
    expect(await call(base, "DELETE", `/api/voice/recordings/${id}`)).toMatchInlineSnapshot(`
      {
        "body": {
          "ok": true,
        },
        "status": 200,
      }
    `);
  });
});
