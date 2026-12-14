import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  agyImageStagingRoot,
  AntigravityAdapter,
  CAPABILITY_PROBE_SCHEMA_VERSION,
  CODEX_DEFAULT_MODEL,
  computePictureSecretApprovalKey,
  createFakeAgyTransport,
  FAKE_AGY_HELP_TEXT,
  type AgentAttachmentCapabilityRecord,
  type AttachmentSendPreview,
  type FakeAgyTurnEvent
} from "@luka-ai-hub/core";
import { jpegClaiming, pngClaiming } from "../../../ops/qa/imageFixtures.mjs";
import { AccountsService } from "../src/accounts.js";
import { agyAccountHome, agyCliDir } from "../src/agyAccounts.js";
import { createAttachmentIdentityResolver, readAgyCliVersion } from "../src/attachments/identities.js";
import type { FoundText, ImageTools } from "../src/attachments/images.js";
import { receiptsOf, startServer } from "./helpers/attachmentHub.js";

const PNG = { mimeType: "image/png" };
const SECRET_KEY = ["sk", "ant", "a1B2c3D4e5F6g7H8i9J0k1L2"].join("-");
const AGY_MODEL = "gemini-pro-orchestrator-neon";

const line = (text: string, row: number): FoundText => ({
  text,
  sure: 1,
  x: 10,
  y: row * 40,
  w: text.length * 12,
  h: 30
});

function makeFakeTools(opts: { uprightWidth?: number; uprightHeight?: number; found?: FoundText[] } = {}) {
  const uprightWidth = opts.uprightWidth ?? 1600;
  const uprightHeight = opts.uprightHeight ?? 1200;
  const state = {
    found: opts.found ?? [line("Antigravity error at line 42", 0)]
  };
  const tools: ImageTools = {
    names: { ocr: "Fake Vision OCR", decode: "Fake ImageIO" },
    async prepare(_file, job) {
      const ratio = uprightHeight / uprightWidth;
      const w = uprightWidth >= uprightHeight ? job.copyEdge : Math.max(1, Math.round(job.copyEdge / ratio));
      const h = uprightHeight > uprightWidth ? job.copyEdge : Math.max(1, Math.round(job.copyEdge * ratio));
      const copyBuf = pngClaiming(w, h);
      return {
        ok: true,
        width: uprightWidth,
        height: uprightHeight,
        animated: false,
        copy: { mime: job.lossless ? "image/png" : "image/jpeg", data: copyBuf.toString("base64") },
        thumb: jpegClaiming(160, 120).toString("base64")
      };
    },
    async readText() {
      return {
        ok: true,
        width: uprightWidth,
        height: uprightHeight,
        animated: false,
        found: state.found
      };
    },
    wake: async () => undefined
  };
  return { tools, state };
}

function verifiedAgyRecord(over: Partial<AgentAttachmentCapabilityRecord> = {}): AgentAttachmentCapabilityRecord {
  return {
    agent: "antigravity",
    cliVersion: "1.5.30",
    model: AGY_MODEL,
    executionMode: "ask",
    probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
    source: "live_probe",
    probedAt: new Date().toISOString(),
    visionDelivery: "verified",
    visionTransport: "agy_scoped_image_read",
    scopedFileRead: "unverified",
    resumeWithAttachment: "verified",
    deniedIsolation: "unverified",
    residualHostAccess: "none",
    cases: [],
    ...over
  };
}

function verifiedClaudeRecord(over: Partial<AgentAttachmentCapabilityRecord> = {}): AgentAttachmentCapabilityRecord {
  return {
    agent: "claude",
    cliVersion: "2.1.340",
    model: "claude-opus-5-5",
    modelAliases: ["opus"],
    executionMode: "ask",
    probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
    source: "live_probe",
    probedAt: new Date().toISOString(),
    visionDelivery: "verified",
    visionTransport: "claude_stdin_stream_json_image",
    scopedFileRead: "verified",
    resumeWithAttachment: "verified",
    deniedIsolation: "verified",
    residualHostAccess: "none",
    cases: [],
    ...over
  };
}

function verifiedCodexRecord(over: Partial<AgentAttachmentCapabilityRecord> = {}): AgentAttachmentCapabilityRecord {
  return {
    agent: "codex",
    cliVersion: "0.175.0",
    model: CODEX_DEFAULT_MODEL,
    executionMode: "ask",
    probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
    source: "live_probe",
    probedAt: new Date().toISOString(),
    visionDelivery: "verified",
    visionTransport: "codex_app_server_image",
    scopedFileRead: "unverified",
    resumeWithAttachment: "verified",
    deniedIsolation: "unverified",
    residualHostAccess: "none",
    cases: [],
    ...over
  };
}

async function previewOf(
  s: Awaited<ReturnType<typeof startServer>>,
  items: object[],
  extra: Record<string, unknown> = {}
): Promise<AttachmentSendPreview> {
  const res = await s.request("/api/attachments/preview", {
    workspaceId: s.ws1.id,
    threadId: s.t1.id,
    agent: "antigravity",
    prompt: "Inspect these pictures",
    attachments: items,
    ...extra
  });
  expect(res.status).toBe(200);
  return (await res.json()) as AttachmentSendPreview;
}

describe("Antigravity native picture delivery on server (PR 15)", () => {
  it("reads agy --version with zero turns, caches for 60s, and wires createAttachmentIdentityResolver", async () => {
    let calls = 0;
    let fakeNow = 10_000;
    const fakeBin = `agy-cache-test-${Date.now()}`;
    const execVersion = async () => {
      calls += 1;
      return "1.5.30\n";
    };

    const v1 = await readAgyCliVersion(fakeBin, { now: () => fakeNow, execVersion });
    const v2 = await readAgyCliVersion(fakeBin, { now: () => fakeNow + 30_000, execVersion });
    expect(v1).toBe("1.5.30");
    expect(v2).toBe("1.5.30");
    expect(calls).toBe(1);

    // After 60s cache expires and re-reads
    fakeNow += 61_000;
    const v3 = await readAgyCliVersion(fakeBin, { now: () => fakeNow, execVersion });
    expect(v3).toBe("1.5.30");
    expect(calls).toBe(2);

    const resolver = createAttachmentIdentityResolver({
      claudeBin: "/nonexistent-claude",
      agyBin: fakeBin,
      agyExecVersion: async () => "1.5.30\n",
      getSelection: (agent) => (agent === "antigravity" ? { model: AGY_MODEL } : undefined)
    });
    const resolved = await resolver();
    expect(resolved.antigravity).toEqual({ cliVersion: "1.5.30", model: AGY_MODEL });
  });

  it("matches preview and Send for Antigravity on verified, unverified, offline, and stale paths", async () => {
    const { tools } = makeFakeTools();
    let agyIdentity = { cliVersion: "1.5.30", model: AGY_MODEL };
    const s = await startServer({
      attachmentsStorage: { imageTools: tools },
      resolveAttachmentIdentities: () => ({ antigravity: agyIdentity })
    });

    const a1 = await s.upload("card-a.png", pngClaiming(1600, 1200), PNG);
    const a2 = await s.upload("card-b.png", pngClaiming(1600, 1200), PNG);

    // 1. Unverified Antigravity -> Text only, honest reason, zero images dispatched.
    const unverifiedPreview = await previewOf(s, [{ attachmentId: a1.id }]);
    expect(unverifiedPreview.blocks[0]?.imageDelivery).toBe("none");
    expect(unverifiedPreview.blocks[0]?.deliveryMode).toBe("inline_text");
    expect(unverifiedPreview.blocks[0]?.image?.pictureOmittedReason).toMatch(/Pictures for Antigravity need a verified live check/i);

    const unverifiedSend = await s.stream({
      agent: "antigravity",
      prompt: "No proof yet",
      attachments: [{ attachmentId: a1.id }]
    });
    expect(unverifiedSend.status).toBe(200);
    expect(s.antigravity.requests.at(-1)?.images).toBeUndefined();
    expect(receiptsOf(s.userMessages().at(-1)!)[0]?.imageDelivery).toBe("none");

    // 2. Offline fixture does NOT unlock native pictures for Antigravity.
    s.db.attachmentCapabilities.save(verifiedAgyRecord({ source: "offline_fixture" }));
    const offlinePreview = await previewOf(s, [{ attachmentId: a1.id }]);
    expect(offlinePreview.blocks[0]?.imageDelivery).toBe("none");

    // 3. Verified live_probe -> Picture and text, ordered B then A, picture cost unknown (no Claude token number).
    s.db.attachmentCapabilities.save(verifiedAgyRecord());
    const verifiedPreview = await previewOf(s, [{ attachmentId: a2.id }, { attachmentId: a1.id }]);
    expect(verifiedPreview.blocks.map((b) => b.imageDelivery)).toEqual(["native", "native"]);
    expect(verifiedPreview.blocks[0]?.image?.imageTokens).toBeUndefined();
    expect(verifiedPreview.blocks[0]?.image?.imageTokensUnknown).toBe(true);
    expect(verifiedPreview.blocks[0]?.image?.engine).toBe("antigravity");
    expect(verifiedPreview.blocks[0]?.image?.transport).toBe("agy_scoped_image_read");
    expect(verifiedPreview.blocks[0]?.image?.imageIndex).toBe(1);
    expect(verifiedPreview.blocks[1]?.image?.imageIndex).toBe(2);
    // Preview never contains staged filesystem paths
    expect(verifiedPreview.prompt).not.toContain("luka-hub-agy-pictures");
    expect(verifiedPreview.prompt).not.toContain("picture-01");

    const verifiedSend = await s.stream({
      agent: "antigravity",
      prompt: "Inspect these pictures",
      attachments: [{ attachmentId: a2.id }, { attachmentId: a1.id }]
    });
    expect(verifiedSend.status).toBe(200);
    const req = s.antigravity.requests.at(-1)!;
    expect(req.prompt).toBe(verifiedPreview.prompt);
    expect(req.images?.map((i) => i.attachmentId)).toEqual([a2.id, a1.id]);
    const receipts = receiptsOf(s.userMessages().at(-1)!);
    expect(receipts.map((r) => [r.attachmentId, r.imageDelivery, r.image?.transport, r.image?.engine])).toEqual([
      [a2.id, "native", "agy_scoped_image_read", "antigravity"],
      [a1.id, "native", "agy_scoped_image_read", "antigravity"]
    ]);
    // Receipts hold neither image bytes nor staged paths
    expect(JSON.stringify(receipts)).not.toContain("iVBORw0KGgo");
    expect(JSON.stringify(receipts)).not.toContain("picture-01");
    expect(JSON.stringify(receipts)).not.toContain("luka-hub-agy-pictures");

    // 4. Stale CLI version -> Text only again.
    agyIdentity = { cliVersion: "1.5.31", model: AGY_MODEL };
    const stalePreview = await previewOf(s, [{ attachmentId: a1.id }]);
    expect(stalePreview.blocks[0]?.imageDelivery).toBe("none");
    expect(stalePreview.blocks[0]?.image?.pictureOmittedReason).toMatch(/stale|upgraded/i);
  });

  it("isolates masked-picture secret consent across Claude, Codex, and Antigravity and handles Continue switches honestly", async () => {
    const { tools } = makeFakeTools({ found: [line(`SECRET=${SECRET_KEY}`, 0)] });
    const s = await startServer({
      attachmentsStorage: { imageTools: tools },
      resolveAttachmentIdentities: () => ({
        claude: { cliVersion: "2.1.340", model: "opus" },
        codex: {
          cliVersion: "0.175.0",
          model: CODEX_DEFAULT_MODEL,
          modelModalities: { [CODEX_DEFAULT_MODEL]: ["text", "image"] }
        },
        antigravity: { cliVersion: "1.5.30", model: AGY_MODEL }
      })
    });

    s.db.attachmentCapabilities.save(verifiedClaudeRecord());
    s.db.attachmentCapabilities.save(verifiedCodexRecord());
    s.db.attachmentCapabilities.save(verifiedAgyRecord());

    const secretPic = (await s.upload("secret-agy.png", pngClaiming(1600, 1200), PNG)) as {
      id: string;
      status: string;
      sha256: string;
    };
    const claudeKey = computePictureSecretApprovalKey({
      engine: "claude",
      attachmentId: secretPic.id,
      sha256: secretPic.sha256
    });
    const codexKey = computePictureSecretApprovalKey({
      engine: "codex",
      attachmentId: secretPic.id,
      sha256: secretPic.sha256
    });
    const agyKey = computePictureSecretApprovalKey({
      engine: "antigravity",
      attachmentId: secretPic.id,
      sha256: secretPic.sha256
    });
    expect(new Set([claudeKey, codexKey, agyKey]).size).toBe(3);

    // 1. Passing Claude + Codex keys MUST NOT unlock Antigravity!
    const agyCrossPreview = await previewOf(s, [{ attachmentId: secretPic.id }], {
      agent: "antigravity",
      pictureSecretApprovals: [claudeKey, codexKey]
    });
    expect(agyCrossPreview.blocks[0]?.imageDelivery).toBe("none");
    expect(agyCrossPreview.blocks[0]?.image?.secretHeld).toBe(true);
    expect(agyCrossPreview.blocks[0]?.image?.secretApprovalKey).toBe(agyKey);

    const agyCrossSend = await s.stream({
      agent: "antigravity",
      switchAgent: true,
      prompt: "Try Claude and Codex keys on Antigravity",
      attachments: [{ attachmentId: secretPic.id }],
      pictureSecretApprovals: [claudeKey, codexKey]
    });
    expect(agyCrossSend.status).toBe(200);
    expect(s.antigravity.requests.at(-1)?.images).toBeUndefined();

    // 2. Passing Antigravity's own key unlocks Antigravity!
    const agyConsented = await s.stream({
      agent: "antigravity",
      switchAgent: true,
      prompt: "Approved for Antigravity",
      attachments: [{ attachmentId: secretPic.id }],
      pictureSecretApprovals: [agyKey]
    });
    expect(agyConsented.status).toBe(200);
    expect(s.antigravity.requests.at(-1)?.images?.length).toBe(1);
    const agyReceipt = receiptsOf(s.userMessages().at(-1)!)[0];
    expect(agyReceipt?.imageDelivery).toBe("native");
    expect(agyReceipt?.image?.engine).toBe("antigravity");
    expect(agyReceipt?.image?.secretApproved).toBe(true);

    // 3. Antigravity's key MUST NOT unlock Claude or Codex on Continue!
    for (const target of ["claude", "codex"] as const) {
      const res = await s.stream({
        agent: target,
        switchAgent: true,
        prompt: `Continue to ${target} with only Antigravity consent`,
        attachments: [{ attachmentId: secretPic.id }],
        pictureSecretApprovals: [agyKey]
      });
      expect(res.status).toBe(200);
      const adapter = target === "claude" ? s.claude : s.codex;
      expect(adapter.requests.at(-1)?.images).toBeUndefined();
      expect(receiptsOf(s.userMessages().at(-1)!)[0]?.imageDelivery).toBe("none");
    }
  });

  it("supports POST /api/attachments/capabilities/probe for antigravity and persists the result", async () => {
    const probed: Array<{ agent: string; executionMode: string; model?: string }> = [];
    const s = await startServer({
      probeAttachmentCapabilities: async (input) => {
        probed.push(input);
        return verifiedAgyRecord({
          executionMode: input.executionMode,
          model: input.model ?? AGY_MODEL
        });
      }
    });

    const res = await s.request("/api/attachments/capabilities/probe", {
      agent: "antigravity",
      executionMode: "edit",
      model: AGY_MODEL
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { record: AgentAttachmentCapabilityRecord };
    expect(body.record.agent).toBe("antigravity");
    expect(body.record.executionMode).toBe("edit");
    expect(body.record.visionTransport).toBe("agy_scoped_image_read");
    expect(probed).toEqual([{ agent: "antigravity", executionMode: "edit", model: AGY_MODEL }]);

    const stored = s.db.attachmentCapabilities.getForModel("antigravity", "edit", AGY_MODEL);
    expect(stored?.visionDelivery).toBe("verified");
  });

  it("handles explicit Google account switch A1 -> A3 with real AntigravityAdapter + AccountsService without silent switch or file leakage", async () => {
    const { tools } = makeFakeTools();
    const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), "luka-agy-acct-srv-"));
    const agyAccountsDir = path.join(stateRoot, "agy-accounts");
    const homeA1 = agyAccountHome(agyAccountsDir, 1);
    const homeA3 = agyAccountHome(agyAccountsDir, 3);
    fs.mkdirSync(homeA1, { recursive: true, mode: 0o700 });
    fs.mkdirSync(homeA3, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(stateRoot, "agy-accounts.json"), JSON.stringify({ active: 1 }));

    const accounts = new AccountsService({
      stateDir: stateRoot,
      agyAccountsDir,
      realHome: stateRoot,
      run: async (_bin, args) => {
        if (args[0] === "usage") {
          return {
            code: 0,
            stdout: JSON.stringify({
              command: {
                data: {
                  groups: [
                    {
                      name: "Gemini Models",
                      description: "Includes: Orchestrator (Neon)",
                      buckets: [{ window: "5h", remaining_fraction: 0.9, reset_time: new Date(Date.now() + 3_600_000).toISOString() }]
                    }
                  ]
                }
              }
            }),
            stderr: ""
          };
        }
        return { code: 0, stdout: "", stderr: "" };
      }
    });

    const turns: FakeAgyTurnEvent[] = [];
    const stagingRoot = agyImageStagingRoot(stateRoot);
    const agySpawn = createFakeAgyTransport({
      version: "1.5.30",
      ignorePromptPaths: true,
      onTurn(ev) {
        if (!ev.args.includes("stream-json")) return "Reading picture.";
        turns.push(ev);
        // Simulate agy writing its own conversation DB inside its active HOME so syncAgyConversationAsync can copy it on explicit switch
        if (ev.home) {
          const convDir = path.join(agyCliDir(ev.home), "conversations");
          fs.mkdirSync(convDir, { recursive: true, mode: 0o700 });
          fs.writeFileSync(path.join(convDir, `${ev.conversationId}.db`), `conv:${ev.conversationId}`);
        }
        return `Antigravity handled ${ev.stagedFiles.length} staged picture(s).`;
      }
    });
    const realAgyAdapter = new AntigravityAdapter({
      bin: "agy-fake",
      model: AGY_MODEL,
      spawnFn: agySpawn,
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT,
      imageStagingRoot: stagingRoot,
      resolveAccountHome: (req) => accounts.prepareAgyTurnAsync(req.conversationId)
    });

    try {
      const s = await startServer({
        adapters: [realAgyAdapter],
        accounts,
        threadNaming: false,
        attachmentsStorage: { imageTools: tools },
        resolveAttachmentIdentities: () => ({ antigravity: { cliVersion: "1.5.30", model: AGY_MODEL } })
      });
      s.db.attachmentCapabilities.save(verifiedAgyRecord());
      const pic = await s.upload("switch-card.png", pngClaiming(1600, 1200), PNG);

      // Turn 1 runs on A1 (active slot = 1)
      expect(accounts.activeAgySlot()).toBe(1);
      const t1 = await s.stream({
        agent: "antigravity",
        prompt: "First turn on A1",
        attachments: [{ attachmentId: pic.id }]
      });
      expect(t1.status).toBe(200);
      expect(turns).toHaveLength(1);
      expect(turns[0]!.home).toBe(homeA1);
      expect(turns[0]!.stagedFiles).toHaveLength(1);
      const t1StagingDirs = turns[0]!.addDirs.filter((d) => d.startsWith(stagingRoot));
      expect(t1StagingDirs).toHaveLength(1);
      expect(t1StagingDirs[0]!.startsWith(homeA1)).toBe(false);
      // Staging dir cleaned up immediately after turn 1
      expect(fs.existsSync(t1StagingDirs[0]!)).toBe(false);
      // Account did NOT switch silently
      expect(accounts.activeAgySlot()).toBe(1);

      // Explicit switch A1 -> A3
      await accounts.setActiveAgyAccount(3);
      expect(accounts.activeAgySlot()).toBe(3);

      // Turn 2 resumes on A3: syncAgyConversationAsync copied conversation DB into A3, no pictures re-staged
      const t2 = await s.stream({
        agent: "antigravity",
        prompt: "Follow-up after explicit switch to A3"
      });
      expect(t2.status).toBe(200);
      expect(turns).toHaveLength(2);
      expect(turns[1]!.home).toBe(homeA3);
      expect(turns[1]!.resumed).toBe(true);
      expect(turns[1]!.addDirs.filter((d) => d.startsWith(stagingRoot))).toEqual([]);
      expect(turns[1]!.stagedFiles).toEqual([]);
      const syncedDb = path.join(agyCliDir(homeA3), "conversations", `${turns[0]!.conversationId}.db`);
      expect(fs.existsSync(syncedDb)).toBe(true);
      // Zero staged image files leaked into either account home
      expect(fs.existsSync(path.join(homeA1, "picture-01.png"))).toBe(false);
      expect(fs.existsSync(path.join(homeA3, "picture-01.png"))).toBe(false);
    } finally {
      fs.rmSync(stateRoot, { recursive: true, force: true });
      fs.rmSync(stagingRoot, { recursive: true, force: true });
    }
  });
});
