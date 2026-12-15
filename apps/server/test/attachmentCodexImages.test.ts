import { describe, expect, it } from "vitest";
import {
  CAPABILITY_PROBE_SCHEMA_VERSION,
  CODEX_DEFAULT_MODEL,
  computePictureSecretApprovalKey,
  createFakeCodexTransport,
  type AgentAttachmentCapabilityRecord,
  type AttachmentSendPreview
} from "@luka-ai-hub/core";
import { jpegClaiming, pngClaiming } from "../../../ops/qa/imageFixtures.mjs";
import { createAttachmentIdentityResolver, readCodexCliIdentity } from "../src/attachments/identities.js";
import type { FoundText, ImageTools } from "../src/attachments/images.js";
import { receiptsOf, startServer } from "./helpers/attachmentHub.js";

const PNG = { mimeType: "image/png" };
const SECRET_KEY = ["sk", "ant", "a1B2c3D4e5F6g7H8i9J0k1L2"].join("-");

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
    found: opts.found ?? [line("Codex error at line 42", 0)]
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

async function previewOf(
  s: Awaited<ReturnType<typeof startServer>>,
  items: object[],
  extra: Record<string, unknown> = {}
): Promise<AttachmentSendPreview> {
  const res = await s.request("/api/attachments/preview", {
    workspaceId: s.ws1.id,
    threadId: s.t1.id,
    agent: "codex",
    prompt: "Inspect these pictures",
    attachments: items,
    ...extra
  });
  expect(res.status).toBe(200);
  return (await res.json()) as AttachmentSendPreview;
}

describe("Codex native picture delivery on server (PR 14)", () => {
  it("reads Codex cliVersion and model inputModalities via app-server handshake with zero turns", async () => {
    const fakeSpawn = createFakeCodexTransport({
      cliVersion: "0.175.0",
      models: [
        { id: "gpt-6.2-sol", model: "gpt-6.2-sol", isDefault: true, inputModalities: ["text", "image"] },
        { id: "gpt-text-only", model: "gpt-text-only", isDefault: false, inputModalities: ["text"] }
      ]
    });

    const id = await readCodexCliIdentity("codex-fake", { spawnFn: fakeSpawn });
    expect(id.cliVersion).toBe("0.175.0");
    expect(id.defaultModel).toBe("gpt-6.2-sol");
    expect(id.modelModalities?.["gpt-6.2-sol"]).toEqual(["text", "image"]);
    expect(id.modelModalities?.["gpt-text-only"]).toEqual(["text"]);

    const resolver = createAttachmentIdentityResolver({
      claudeBin: "/nonexistent-claude",
      codexBin: "codex-fake",
      codexSpawnFn: fakeSpawn,
      getSelection: () => undefined
    });
    const resolved = await resolver();
    expect(resolved.codex?.cliVersion).toBe("0.175.0");
    expect(resolved.codex?.model).toBe("gpt-6.2-sol");
    expect(resolved.codex?.modelModalities?.["gpt-text-only"]).toEqual(["text"]);
  });

  it("matches preview and Send for Codex on verified, unverified, stale, and text-only model paths", async () => {
    const { tools } = makeFakeTools();
    let codexIdentity: { cliVersion: string; model: string; modelModalities?: Record<string, string[]> } = {
      cliVersion: "0.175.0",
      model: CODEX_DEFAULT_MODEL,
      modelModalities: {
        [CODEX_DEFAULT_MODEL]: ["text", "image"],
        "gpt-text-only": ["text"]
      }
    };
    const s = await startServer({
      attachmentsStorage: { imageTools: tools },
      resolveAttachmentIdentities: () => ({ codex: codexIdentity })
    });

    const a1 = await s.upload("card-a.png", pngClaiming(1600, 1200), PNG);
    const a2 = await s.upload("card-b.png", pngClaiming(1600, 1200), PNG);

    // 1. Unverified Codex -> Text only, honest reason, zero images dispatched.
    const unverifiedPreview = await previewOf(s, [{ attachmentId: a1.id }]);
    expect(unverifiedPreview.blocks[0]?.imageDelivery).toBe("none");
    expect(unverifiedPreview.blocks[0]?.deliveryMode).toBe("inline_text");
    expect(unverifiedPreview.blocks[0]?.image?.pictureOmittedReason).toMatch(/verified live check/i);

    const unverifiedSend = await s.stream({
      agent: "codex",
      prompt: "No proof yet",
      attachments: [{ attachmentId: a1.id }]
    });
    expect(unverifiedSend.status).toBe(200);
    expect(s.codex.requests.at(-1)?.images).toBeUndefined();
    expect(receiptsOf(s.userMessages().at(-1)!)[0]?.imageDelivery).toBe("none");

    // 2. Offline fixture does NOT unlock native pictures for Codex.
    s.db.attachmentCapabilities.save(verifiedCodexRecord({ source: "offline_fixture" }));
    const offlinePreview = await previewOf(s, [{ attachmentId: a1.id }]);
    expect(offlinePreview.blocks[0]?.imageDelivery).toBe("none");

    // 3. Verified live_probe -> Picture and text, ordered B then A, picture cost unknown (no Claude token number).
    s.db.attachmentCapabilities.save(verifiedCodexRecord());
    const verifiedPreview = await previewOf(s, [{ attachmentId: a2.id }, { attachmentId: a1.id }]);
    expect(verifiedPreview.blocks.map((b) => b.imageDelivery)).toEqual(["native", "native"]);
    expect(verifiedPreview.blocks[0]?.image?.imageTokens).toBeUndefined();
    expect(verifiedPreview.blocks[0]?.image?.imageTokensUnknown).toBe(true);
    expect(verifiedPreview.blocks[0]?.image?.engine).toBe("codex");
    expect(verifiedPreview.blocks[0]?.image?.transport).toBe("codex_app_server_image");
    expect(verifiedPreview.blocks[0]?.image?.imageIndex).toBe(1);
    expect(verifiedPreview.blocks[1]?.image?.imageIndex).toBe(2);

    const verifiedSend = await s.stream({
      agent: "codex",
      prompt: "Inspect these pictures",
      attachments: [{ attachmentId: a2.id }, { attachmentId: a1.id }]
    });
    expect(verifiedSend.status).toBe(200);
    const req = s.codex.requests.at(-1)!;
    expect(req.prompt).toBe(verifiedPreview.prompt);
    expect(req.images?.map((i) => i.attachmentId)).toEqual([a2.id, a1.id]);
    const receipts = receiptsOf(s.userMessages().at(-1)!);
    expect(receipts.map((r) => [r.attachmentId, r.imageDelivery, r.image?.transport, r.image?.engine])).toEqual([
      [a2.id, "native", "codex_app_server_image", "codex"],
      [a1.id, "native", "codex_app_server_image", "codex"]
    ]);
    // Never store base64 or bytes in receipts.
    expect(JSON.stringify(receipts)).not.toContain("iVBORw0KGgo");

    // 4. Stale CLI version -> Text only again.
    codexIdentity = { ...codexIdentity, cliVersion: "0.176.0" };
    const stalePreview = await previewOf(s, [{ attachmentId: a1.id }]);
    expect(stalePreview.blocks[0]?.imageDelivery).toBe("none");
    expect(stalePreview.blocks[0]?.image?.pictureOmittedReason).toMatch(/stale|upgraded/i);

    // 5. Model without `image` in inputModalities -> Text only with exact reason, even if a probe existed.
    s.db.attachmentCapabilities.save(verifiedCodexRecord({ cliVersion: "0.175.0", model: "gpt-text-only" }));
    codexIdentity = {
      cliVersion: "0.175.0",
      model: "gpt-text-only",
      modelModalities: { "gpt-text-only": ["text"] }
    };
    const noImageModelPreview = await previewOf(s, [{ attachmentId: a1.id }]);
    expect(noImageModelPreview.blocks[0]?.imageDelivery).toBe("none");
    expect(noImageModelPreview.blocks[0]?.image?.pictureOmittedReason).toBe(
      "Model gpt-text-only does not accept picture input."
    );
    const noImageSend = await s.stream({
      agent: "codex",
      prompt: "Send to text-only model",
      attachments: [{ attachmentId: a1.id }]
    });
    expect(noImageSend.status).toBe(200);
    expect(s.codex.requests.at(-1)?.images).toBeUndefined();
  });

  it("isolates masked-picture secret consent between Claude and Codex and handles Continue Claude <-> Codex honestly", async () => {
    const { tools } = makeFakeTools({ found: [line(`SECRET=${SECRET_KEY}`, 0)] });
    const s = await startServer({
      attachmentsStorage: { imageTools: tools },
      resolveAttachmentIdentities: () => ({
        claude: { cliVersion: "2.1.340", model: "opus" },
        codex: {
          cliVersion: "0.175.0",
          model: CODEX_DEFAULT_MODEL,
          modelModalities: { [CODEX_DEFAULT_MODEL]: ["text", "image"] }
        }
      })
    });

    // Only Claude proven initially; Codex unverified.
    s.db.attachmentCapabilities.save(verifiedClaudeRecord());

    const secretPic = (await s.upload("secret-env.png", pngClaiming(1600, 1200), PNG)) as {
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
    expect(claudeKey).not.toBe(codexKey);

    // 1. Send on Claude with Claude consent -> Claude gets picture natively.
    const claudeSend = await s.stream({
      agent: "claude",
      prompt: "Check this on Claude",
      attachments: [{ attachmentId: secretPic.id }],
      pictureSecretApprovals: [claudeKey]
    });
    expect(claudeSend.status).toBe(200);
    expect(s.claude.requests.at(-1)?.images?.length).toBe(1);
    expect(receiptsOf(s.userMessages().at(-1)!)[0]?.imageDelivery).toBe("native");

    // 2. Continue on Codex while Codex is unverified -> Text only, receipt says so.
    const continueUnverified = await s.stream({
      agent: "codex",
      switchAgent: true,
      prompt: "Continue on Codex",
      attachments: [{ attachmentId: secretPic.id }],
      pictureSecretApprovals: [claudeKey]
    });
    expect(continueUnverified.status).toBe(200);
    expect(s.codex.requests.at(-1)?.images).toBeUndefined();
    expect(receiptsOf(s.userMessages().at(-1)!)[0]?.imageDelivery).toBe("none");

    // 3. Now prove Codex too — passing Claude's consent key MUST NOT unlock the masked picture for Codex!
    s.db.attachmentCapabilities.save(verifiedCodexRecord());
    const crossEnginePreview = await previewOf(s, [{ attachmentId: secretPic.id }], {
      agent: "codex",
      pictureSecretApprovals: [claudeKey]
    });
    expect(crossEnginePreview.blocks[0]?.imageDelivery).toBe("none");
    expect(crossEnginePreview.blocks[0]?.image?.secretHeld).toBe(true);
    expect(crossEnginePreview.blocks[0]?.image?.secretApprovalKey).toBe(codexKey);

    const crossEngineSend = await s.stream({
      agent: "codex",
      switchAgent: true,
      prompt: "Try Claude key on Codex",
      attachments: [{ attachmentId: secretPic.id }],
      pictureSecretApprovals: [claudeKey]
    });
    expect(crossEngineSend.status).toBe(200);
    expect(s.codex.requests.at(-1)?.images).toBeUndefined();

    // 4. Passing Codex's own consent key unlocks Codex!
    const codexConsented = await s.stream({
      agent: "codex",
      switchAgent: true,
      prompt: "Approved for Codex",
      attachments: [{ attachmentId: secretPic.id }],
      pictureSecretApprovals: [codexKey]
    });
    expect(codexConsented.status).toBe(200);
    expect(s.codex.requests.at(-1)?.images?.length).toBe(1);
    const codexReceipt = receiptsOf(s.userMessages().at(-1)!)[0];
    expect(codexReceipt?.imageDelivery).toBe("native");
    expect(codexReceipt?.image?.engine).toBe("codex");
    expect(codexReceipt?.image?.secretApproved).toBe(true);

    // 5. Continue back to Claude with Codex's key only -> held back on Claude!
    const backToClaude = await s.stream({
      agent: "claude",
      switchAgent: true,
      prompt: "Back to Claude without Claude consent",
      attachments: [{ attachmentId: secretPic.id }],
      pictureSecretApprovals: [codexKey]
    });
    expect(backToClaude.status).toBe(200);
    expect(s.claude.requests.at(-1)?.images).toBeUndefined();
    expect(receiptsOf(s.userMessages().at(-1)!)[0]?.imageDelivery).toBe("none");
  });

  it("supports POST /api/attachments/capabilities/probe for codex and persists the result", async () => {
    const probed: Array<{ agent: string; executionMode: string; model?: string }> = [];
    const s = await startServer({
      probeAttachmentCapabilities: async (input) => {
        probed.push(input);
        return verifiedCodexRecord({
          executionMode: input.executionMode,
          model: input.model ?? CODEX_DEFAULT_MODEL
        });
      }
    });

    const res = await s.request("/api/attachments/capabilities/probe", {
      agent: "codex",
      executionMode: "edit"
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { record: AgentAttachmentCapabilityRecord };
    expect(body.record.agent).toBe("codex");
    expect(body.record.executionMode).toBe("edit");
    expect(body.record.visionTransport).toBe("codex_app_server_image");
    expect(probed).toEqual([{ agent: "codex", executionMode: "edit", model: CODEX_DEFAULT_MODEL }]);

    const stored = s.db.attachmentCapabilities.getForModel("codex", "edit", CODEX_DEFAULT_MODEL);
    expect(stored?.visionDelivery).toBe("verified");

    // Unsupported engine (e.g. grok) is still rejected cleanly.
    const grokRes = await s.request("/api/attachments/capabilities/probe", {
      agent: "grok",
      executionMode: "ask"
    });
    expect(grokRes.status).toBe(400);
  });
});

describe("a held picture after an engine switch (PR 16)", () => {
  it("follows as a list; a read on request is checked again and Claude's consent never unlocks Codex", async () => {
    const { tools } = makeFakeTools({ found: [line(`SECRET=${SECRET_KEY}`, 0)] });
    const s = await startServer({
      attachmentsStorage: { imageTools: tools },
      resolveAttachmentIdentities: () => ({
        claude: { cliVersion: "2.1.340", model: "opus" },
        codex: { cliVersion: "0.175.0", model: CODEX_DEFAULT_MODEL, modelModalities: { [CODEX_DEFAULT_MODEL]: ["text", "image"] } }
      })
    });
    s.db.attachmentCapabilities.save(verifiedClaudeRecord());
    s.db.attachmentCapabilities.save(verifiedCodexRecord());
    const pic = (await s.upload("secret-env.png", pngClaiming(1600, 1200), PNG)) as { id: string; sha256: string };
    const claudeKey = computePictureSecretApprovalKey({ engine: "claude", attachmentId: pic.id, sha256: pic.sha256 });
    await s.stream({ agent: "claude", prompt: "Look", attachments: [{ attachmentId: pic.id }], pictureSecretApprovals: [claudeKey] });
    expect(s.claude.requests.at(-1)?.images?.length).toBe(1);

    s.codex.replies.push(`I need the screenshot.\n\`\`\`hub-files\n{"read": ["${pic.id}"]}\n\`\`\``);
    await s.stream({ agent: "codex", prompt: "go on" });
    const switched = s.codex.requests.at(-1)!;
    expect(switched.images).toBeUndefined();
    expect(switched.context).toMatch(new RegExp(`- ${pic.id} "secret-env\\.png" \\(picture, [^)]+\\), Claude got: Picture and text`));
    expect(switched.context).not.toContain(SECRET_KEY);
    const asked = s.db.listMessages(s.t1.id).at(-1)!.metadata?.fileRequest as { files: Array<{ attachmentId: string }> };
    expect(asked.files.map((f) => f.attachmentId)).toEqual([pic.id]);

    // He adds it; the page sends no consent it has not got from him for Codex.
    await s.stream({ agent: "codex", prompt: "here", attachments: [{ attachmentId: pic.id }], pictureSecretApprovals: [claudeKey] });
    expect(s.codex.requests.at(-1)?.images).toBeUndefined();
    expect(receiptsOf(s.userMessages().at(-1)!)[0]?.imageDelivery).toBe("none");
  });
});
