import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GrokBotAdapter,
  RepoHubStore,
  resolveImageDeliveryStrategy,
  type AgentAttachmentCapabilityRecord,
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { loadConfig } from "../src/config.js";
import { HubDatabase } from "../src/db.js";
import { createAppServer, type AppServerDeps } from "../src/server.js";

class MockAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  constructor(readonly id: string, readonly displayName: string, readonly stub = false) {}
  async available(): Promise<boolean> {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    return { agent: this.id, text: `mock:${req.prompt}` };
  }
  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    yield { type: "start", agent: this.id };
    yield { type: "delta", agent: this.id, text: `mock:${req.prompt}` };
    yield { type: "done", agent: this.id };
  }
  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}):${payload.output}` };
  }
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

async function startServer(opts: Partial<AppServerDeps> = {}) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-att-srv-"));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "brain");
  const projectsRoot = path.join(rootDir, "projects");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });

  const store = new RepoHubStore(hubDir);
  await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });
  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { server, db } = createAppServer({
    adapters: [new MockAdapter("claude", "Claude Code"), new MockAdapter("antigravity", "Antigravity"), grok],
    contextStore: store,
    hubDir,
    grokBotAdapter: grok,
    brainDir,
    projectsRoot,
    dbPath: path.join(rootDir, "hub.sqlite"),
    ...opts
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });
  return { baseUrl: `http://127.0.0.1:${port}`, db, rootDir };
}

describe("attachments config & SQLite capability store", () => {
  it("defaults HUB_ATTACHMENTS_TEST_ONLY to false and only enables on exact 'on'", () => {
    const prev = process.env.HUB_ATTACHMENTS_TEST_ONLY;
    try {
      delete process.env.HUB_ATTACHMENTS_TEST_ONLY;
      expect(loadConfig(os.tmpdir()).attachmentsEnabled).toBe(false);

      process.env.HUB_ATTACHMENTS_TEST_ONLY = "off";
      expect(loadConfig(os.tmpdir()).attachmentsEnabled).toBe(false);

      process.env.HUB_ATTACHMENTS_TEST_ONLY = "true";
      expect(loadConfig(os.tmpdir()).attachmentsEnabled).toBe(false);

      process.env.HUB_ATTACHMENTS_TEST_ONLY = "on";
      expect(loadConfig(os.tmpdir()).attachmentsEnabled).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.HUB_ATTACHMENTS_TEST_ONLY;
      else process.env.HUB_ATTACHMENTS_TEST_ONLY = prev;
    }
  });

  it("persists capability records across reopen and invalidates stale entries", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-att-db-"));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const dbPath = path.join(dir, "hub.sqlite");

    const record: AgentAttachmentCapabilityRecord = {
      agent: "claude",
      cliVersion: "2.1.340",
      model: "claude-sonnet-4-6",
      executionMode: "ask",
      source: "live_probe",
      probeSchemaVersion: 1,
      probedAt: "2026-12-13T10:00:00.000Z",
      visionDelivery: "verified",
      visionTransport: "claude_stdin_stream_json_image",
      scopedFileRead: "verified",
      resumeWithAttachment: "verified",
      deniedIsolation: "verified",
      residualHostAccess: "Ask mode note",
      cases: []
    };

    const db1 = new HubDatabase(dbPath);
    db1.attachmentCapabilities.save(record);
    db1.close();

    const db2 = new HubDatabase(dbPath);
    const loaded = db2.attachmentCapabilities.getEffective({
      agent: "claude",
      cliVersion: "2.1.340",
      model: "claude-sonnet-4-6",
      executionMode: "ask"
    });
    expect(loaded.visionDelivery).toBe("verified");
    expect(
      resolveImageDeliveryStrategy(loaded, {
        agent: "claude",
        cliVersion: "2.1.340",
        model: "claude-sonnet-4-6",
        executionMode: "ask"
      }).canSendNativeImage
    ).toBe(true);

    // Version upgrade invalidates stored record to stale
    const upgraded = db2.attachmentCapabilities.getEffective({
      agent: "claude",
      cliVersion: "2.2.0",
      model: "claude-sonnet-4-6",
      executionMode: "ask"
    });
    expect(upgraded.visionDelivery).toBe("stale");
    expect(upgraded.staleReason).toContain("CLI upgraded");
    db2.close();
  });
});

describe("attachments server feature flag & capability routes", () => {
  it("gates routes with 404 when disabled and preserves text chat path", async () => {
    const { baseUrl } = await startServer({ attachmentsEnabled: false });

    const me = (await (await fetch(`${baseUrl}/api/me`)).json()) as {
      policy: { alwaysEdit: boolean; attachments: boolean };
    };
    expect(me.policy.attachments).toBe(false);

    const caps = await fetch(`${baseUrl}/api/attachments/capabilities`);
    expect(caps.status).toBe(404);

    const fixtures = await fetch(`${baseUrl}/api/attachments/capabilities/fixtures`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    });
    expect(fixtures.status).toBe(404);

    const threadsRes = await fetch(`${baseUrl}/api/threads`);
    expect(threadsRes.status).toBe(200);
  });

  it("enforces auth, defaults fail-closed unverified capabilities, and runs offline fixtures when enabled", async () => {
    const { baseUrl } = await startServer({
      attachmentsEnabled: true,
      hubToken: "test-secret-token"
    });

    const unauth = await fetch(`${baseUrl}/api/attachments/capabilities`);
    expect(unauth.status).toBe(401);

    const headers = { Authorization: "Bearer test-secret-token", "content-type": "application/json" };
    const me = (await (await fetch(`${baseUrl}/api/me`, { headers })).json()) as {
      policy: { attachments: boolean };
    };
    expect(me.policy.attachments).toBe(true);

    const capsRes = await fetch(`${baseUrl}/api/attachments/capabilities`, { headers });
    expect(capsRes.status).toBe(200);
    const caps = (await capsRes.json()) as {
      enabled: boolean;
      agents: AgentAttachmentCapabilityRecord[];
    };
    expect(caps.enabled).toBe(true);
    expect(caps.agents.map((a) => a.agent)).toEqual(["claude", "codex", "antigravity"]);
    for (const a of caps.agents) {
      expect(a.visionDelivery).toBe("unverified");
      expect(a.source).toBe("none");
    }

    const fixRes = await fetch(`${baseUrl}/api/attachments/capabilities/fixtures`, {
      method: "POST",
      headers,
      body: JSON.stringify({ executionModes: ["ask"] })
    });
    expect(fixRes.status).toBe(200);
    const report = (await fixRes.json()) as {
      source: string;
      isolationVerified: boolean;
      agents: AgentAttachmentCapabilityRecord[];
      deviceCases: Array<{ id: string; status: string }>;
    };
    expect(report.source).toBe("offline_fixture");
    expect(report.isolationVerified).toBe(true);
    expect(report.agents).toHaveLength(3);
    expect(report.deviceCases.map((d) => d.id)).toEqual(["phone_screenshot_ocr", "heic_conversion"]);
  });

  it("evaluates stored capabilities against active model/CLI identities and degrades changed entries to stale", async () => {
    let activeModel = "claude-sonnet-4-6";
    let activeVersion = "2.1.340";
    const { baseUrl, db } = await startServer({
      attachmentsEnabled: true,
      resolveAttachmentIdentities: () => ({
        claude: { cliVersion: activeVersion, model: activeModel }
      })
    });

    db.attachmentCapabilities.save({
      agent: "claude",
      cliVersion: "2.1.340",
      model: "claude-sonnet-4-6",
      executionMode: "ask",
      source: "live_probe",
      probeSchemaVersion: 1,
      probedAt: "2026-12-13T10:00:00.000Z",
      visionDelivery: "verified",
      visionTransport: "claude_stdin_stream_json_image",
      scopedFileRead: "verified",
      resumeWithAttachment: "verified",
      deniedIsolation: "verified",
      residualHostAccess: "Ask mode note",
      cases: []
    });

    const freshRes = await (await fetch(`${baseUrl}/api/attachments/capabilities?mode=ask`)).json() as {
      agents: AgentAttachmentCapabilityRecord[];
    };
    expect(freshRes.agents.find((a) => a.agent === "claude")?.visionDelivery).toBe("verified");

    // Simulate model switch
    activeModel = "claude-opus-4-6";
    const modelStale = await (await fetch(`${baseUrl}/api/attachments/capabilities?mode=ask`)).json() as {
      agents: AgentAttachmentCapabilityRecord[];
    };
    const claudeModelStale = modelStale.agents.find((a) => a.agent === "claude")!;
    expect(claudeModelStale.visionDelivery).toBe("stale");
    expect(claudeModelStale.staleReason).toContain("Model changed");

    // Restore model, simulate CLI upgrade
    activeModel = "claude-sonnet-4-6";
    activeVersion = "2.2.0";
    const versionStale = await (await fetch(`${baseUrl}/api/attachments/capabilities?mode=ask`)).json() as {
      agents: AgentAttachmentCapabilityRecord[];
    };
    const claudeVerStale = versionStale.agents.find((a) => a.agent === "claude")!;
    expect(claudeVerStale.visionDelivery).toBe("stale");
    expect(claudeVerStale.staleReason).toContain("CLI upgraded");
  });
});
