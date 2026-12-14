import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CAPABILITY_PROBE_SCHEMA_VERSION,
  ClaudeCodeAdapter,
  computePictureSecretApprovalKey,
  describeAttachmentDelivery,
  GrokBotAdapter,
  RepoHubStore,
  type AgentAttachmentCapabilityRecord,
  type AttachmentSendPreview
} from "@luka-ai-hub/core";
import { jpegClaiming, pngClaiming, withExif } from "../../../ops/qa/imageFixtures.mjs";
import { AccountsService } from "../src/accounts.js";
import type { FoundText, ImageTools } from "../src/attachments/images.js";
import { createAppServer } from "../src/server.js";
import { PersonalToolsMonitor } from "../src/tools.js";
import { receiptsOf, startServer, until } from "./helpers/attachmentHub.js";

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

function initGitRepo(repoDir: string) {
  execFileSync("git", ["init", "-b", "main"], { cwd: repoDir, stdio: "ignore" });
  execFileSync(
    "git",
    [
      "-c", "user.name=Test Luka",
      "-c", "user.email=test@example.invalid",
      "-c", "commit.gpgsign=false",
      "commit", "--allow-empty", "-m", "init"
    ],
    { cwd: repoDir, stdio: "ignore" }
  );
}

/** Valid PNG buffer whose header declares `width x height` padded to `targetBytes` (if larger). */
function pngSized(width: number, height: number, targetBytes = 0): Buffer {
  const base = pngClaiming(width, height);
  if (targetBytes <= base.length) return base;
  const padSize = targetBytes - base.length;
  const idatDataLen = Math.max(0, padSize - 12);
  const idat = Buffer.alloc(12 + idatDataLen);
  idat.writeUInt32BE(idatDataLen, 0);
  idat.write("IDAT", 4, "latin1");
  return Buffer.concat([base.subarray(0, base.length - 12), idat, base.subarray(base.length - 12)]);
}

function makeFakeTools(opts: {
  uprightWidth?: number;
  uprightHeight?: number;
  found?: FoundText[];
  padCopyBytes?: number;
  gate?: Promise<void> | null;
  fails?: "too_heavy" | "malformed" | null;
} = {}) {
  const uprightWidth = opts.uprightWidth ?? 1600;
  const uprightHeight = opts.uprightHeight ?? 1200;
  const state = {
    found: opts.found ?? [line("Build error at line 9", 0)],
    padCopyBytes: opts.padCopyBytes ?? 0,
    gate: opts.gate ?? null,
    fails: opts.fails ?? null
  };
  const tools: ImageTools = {
    names: { ocr: "Fake Vision OCR", decode: "Fake ImageIO" },
    async prepare(_file, job, signal) {
      if (state.gate) {
        await Promise.race([
          state.gate,
          new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))))
        ]);
      }
      if (state.fails) return { ok: false, reason: state.fails };
      const ratio = uprightHeight / uprightWidth;
      const w = uprightWidth >= uprightHeight ? job.copyEdge : Math.max(1, Math.round(job.copyEdge / ratio));
      const h = uprightHeight > uprightWidth ? job.copyEdge : Math.max(1, Math.round(job.copyEdge * ratio));
      const copyBuf = pngSized(w, h, state.padCopyBytes);
      return {
        ok: true,
        width: uprightWidth,
        height: uprightHeight,
        animated: false,
        copy: {
          mime: job.lossless ? "image/png" : "image/jpeg",
          data: copyBuf.toString("base64")
        },
        thumb: jpegClaiming(160, 120).toString("base64")
      };
    },
    async readText(_file, signal) {
      if (state.gate) {
        await Promise.race([
          state.gate,
          new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))))
        ]);
      }
      if (state.fails) return { ok: false, reason: state.fails };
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
    visionTransport: "stdin_ndjson_base64_image",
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
    agent: "claude",
    prompt: "Look closely",
    attachments: items,
    ...extra
  });
  expect(res.status).toBe(200);
  return (await res.json()) as AttachmentSendPreview;
}

describe("Claude native picture delivery (PR 13)", () => {
  const cleanTimers: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    while (cleanTimers.length > 0) await cleanTimers.pop()!();
    vi.useRealTimers();
  });

  it("unlocks native pictures only with a fresh live probe matching CLI version, model (or alias) and mode", async () => {
    const { tools } = makeFakeTools();
    let identity: { cliVersion?: string; model?: string } = { cliVersion: "2.1.340", model: "opus" };
    let probeCalls = 0;

    const s = await startServer({
      attachmentsStorage: { imageTools: tools },
      resolveAttachmentIdentities: () => ({ claude: identity }),
      probeAttachmentCapabilities: async ({ agent, executionMode, model }) => {
        probeCalls++;
        return verifiedClaudeRecord({
          agent,
          executionMode,
          model: model === "opus" ? "claude-opus-5-5" : (model ?? "claude-opus-5-5"),
          modelAliases: model === "opus" ? ["opus"] : undefined
        });
      }
    });

    const pic = await s.upload("board.png", pngClaiming(1600, 1200), PNG);
    const items = [{ attachmentId: pic.id }];

    // 1. Before any probe: fail-closed text only
    const unverified = await previewOf(s, items);
    expect(unverified.blocks[0]).toMatchObject({
      deliveryMode: "inline_text",
      imageDelivery: "none"
    });
    expect(unverified.blocks[0]!.image?.pictureOmittedReason).toMatch(/verified live check/i);

    // 2. Offline fixture probe does NOT unlock live picture sending
    s.db.attachmentCapabilities.save(verifiedClaudeRecord({ executionMode: "ask", source: "offline_fixture" }));
    const offlineOnly = await previewOf(s, items);
    expect(offlineOnly.blocks[0]!.imageDelivery).toBe("none");

    // 3. Explicit probe endpoint refuses unsupported engine (antigravity) and saves claude live_probe
    expect((await s.request("/api/attachments/capabilities/probe", { agent: "antigravity" })).status).toBe(400);
    const probed = await s.request("/api/attachments/capabilities/probe", {
      agent: "claude",
      executionMode: "ask",
      model: "opus"
    });
    expect(probed.status).toBe(200);
    expect(probeCalls).toBe(1);

    // 4. Fresh probe for opus unlocks both "opus" and resolved "claude-opus-5-5"
    const livePreview = await previewOf(s, items);
    expect(livePreview.blocks[0]).toMatchObject({
      deliveryMode: "inline_text",
      imageDelivery: "native",
      image: { imageIndex: 1, copyMimeType: "image/png" }
    });
    expect(livePreview.prompt).toContain("Picture 1 in this message belongs to attachment 1");
    expect(livePreview.prompt).not.toContain("Only the text in this picture was sent");

    // 5. Wrong mode (edit vs ask) falls back to text only
    const wrongMode = await previewOf(s, items, { mode: "edit" });
    expect(wrongMode.blocks[0]!.imageDelivery).toBe("none");

    // 6. Wrong model ("sonnet") falls back to text only with stale model reason
    identity = { cliVersion: "2.1.340", model: "sonnet" };
    const wrongModel = await previewOf(s, items);
    expect(wrongModel.blocks[0]!.imageDelivery).toBe("none");
    expect(wrongModel.blocks[0]!.image?.pictureOmittedReason).toMatch(/Model changed/);

    // 7. CLI upgrade invalidates cached capability
    identity = { cliVersion: "2.1.341", model: "opus" };
    const upgraded = await previewOf(s, items);
    expect(upgraded.blocks[0]!.imageDelivery).toBe("none");
    expect(upgraded.blocks[0]!.image?.pictureOmittedReason).toMatch(/CLI upgraded/);
  });

  it("matches preview on /api/chat, /api/chat/stream, follow-up queue, retry, Edit & resend, and Continue on codex in Edit mode", async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-claude-edit-"));
    const repo1 = path.join(rootDir, "projects", "repo-1");
    await fs.mkdir(repo1, { recursive: true });
    initGitRepo(repo1);

    const { tools } = makeFakeTools({ uprightWidth: 1600, uprightHeight: 1200, found: [line("Shape screen", 0)] });
    const s = await startServer({
      rootDir,
      alwaysEdit: true,
      personalGitName: "Test Luka",
      personalGitEmail: "test@example.invalid",
      attachmentsStorage: { imageTools: tools },
      resolveAttachmentIdentities: () => ({ claude: { cliVersion: "2.1.340", model: "opus" } })
    });
    cleanTimers.push(async () => {
      await s.stop();
      await fs.rm(rootDir, { recursive: true, force: true });
    });
    s.db.attachmentCapabilities.save(verifiedClaudeRecord({ executionMode: "edit" }));

    const fileB = await s.upload("b-second-shape.jpg", withExif(jpegClaiming(1600, 1200), 6), { mimeType: "image/jpeg" });
    const fileA = await s.upload("a-first-shape.png", pngClaiming(800, 600), PNG);
    const items = [
      { attachmentId: fileB.id, selection: { resizePreset: "compact" as const } },
      { attachmentId: fileA.id, selection: { resizePreset: "balanced" as const } }
    ];

    const preview = await previewOf(s, items);
    expect(preview.blocks[0]!.imageDelivery).toBe("native");
    expect(preview.blocks[1]!.imageDelivery).toBe("native");

    // 1. /api/chat
    const chatRes = await s.request("/api/chat", {
      workspaceId: s.ws1.id,
      threadId: s.t1.id,
      agent: "claude",
      prompt: "Look closely",
      attachments: items
    });
    expect(chatRes.status).toBe(200);
    const reqChat = s.claude.requests.at(-1)!;
    expect(reqChat.prompt).toBe(preview.prompt);
    expect(reqChat.promptOverStdin).toBe(true);
    expect(reqChat.executionMode).toBe("edit");
    expect(reqChat.images?.map((i) => [i.attachmentPosition, i.imageIndex, i.attachmentId])).toEqual([
      [1, 1, fileB.id],
      [2, 2, fileA.id]
    ]);
    // Upright & stripped copy never contains EXIF bytes
    expect(Buffer.from(reqChat.images![0]!.bytes).includes("Exif")).toBe(false);

    // 2. /api/chat/stream + receipt check
    const streamRes = await s.stream({ agent: "claude", prompt: "Look closely", attachments: items });
    expect(streamRes.status).toBe(200);
    const reqStream = s.claude.requests.at(-1)!;
    expect(reqStream.prompt).toBe(preview.prompt);
    expect(reqStream.images?.map((i) => i.attachmentId)).toEqual([fileB.id, fileA.id]);
    const sentReceipts = receiptsOf(s.userMessages().at(-1)!);
    expect(sentReceipts[0]).toMatchObject({
      attachmentId: fileB.id,
      deliveryMode: "inline_text",
      imageDelivery: "native",
      image: { engine: "claude", transport: "stdin_ndjson_base64_image" }
    });
    expect(JSON.stringify(sentReceipts)).not.toContain("data:image");

    // 3. Queued follow-up
    const qRes = await s.request(`/api/threads/${s.t1.id}/follow-ups`, {
      id: "fu-claude-img-1",
      text: "Look closely",
      attachments: items,
      options: { agent: "claude", mode: "edit" }
    });
    expect(qRes.status).toBe(201);
    expect((await s.stream({ followUp: { id: "fu-claude-img-1" } })).status).toBe(200);
    const reqQueue = s.claude.requests.at(-1)!;
    expect(reqQueue.prompt).toBe(preview.prompt);
    expect(reqQueue.images?.map((i) => i.attachmentId)).toEqual([fileB.id, fileA.id]);

    // 4. Retry & Edit and resend (built from receipts)
    const retryItems = sentReceipts.map((r) => ({ attachmentId: r.attachmentId, selection: r.selection }));
    expect((await s.stream({ agent: "claude", prompt: "Look closely", attachments: retryItems })).status).toBe(200);
    expect(s.claude.requests.at(-1)!.images?.map((i) => i.attachmentId)).toEqual([fileB.id, fileA.id]);

    // 5. Continue on unverified Codex keeps text-only fallback honestly
    const codexPreview = await previewOf(s, items, { agent: "codex" });
    expect(codexPreview.blocks[0]!.imageDelivery).toBe("none");
    expect(codexPreview.prompt).toContain("[Only the text in this picture was sent, not the picture itself");
    expect((await s.stream({ agent: "codex", switchAgent: true, prompt: "Look closely", attachments: items })).status).toBe(200);
    const reqCodex = s.codex.requests.at(-1)!;
    expect(reqCodex.prompt).toBe(codexPreview.prompt);
    expect(reqCodex.images).toBeUndefined();
  }, 20_000);

  it("delivers Picture only for photos without text and sends mode='ocr' / mode='vision' cleanly", async () => {
    const { tools } = makeFakeTools({ found: [] });
    const s = await startServer({
      attachmentsStorage: { imageTools: tools },
      resolveAttachmentIdentities: () => ({ claude: { cliVersion: "2.1.340", model: "opus" } })
    });
    s.db.attachmentCapabilities.save(verifiedClaudeRecord({ executionMode: "ask" }));

    const photo = await s.upload("scene.jpg", jpegClaiming(1600, 1200), { mimeType: "image/jpeg" });
    const preview = await previewOf(s, [{ attachmentId: photo.id }]);
    expect(preview.blocks[0]).toMatchObject({
      deliveryMode: "metadata_only",
      imageDelivery: "native"
    });
    expect(preview.prompt).toContain("No text was included.");
    expect(preview.prompt).not.toContain("No readable text was found");
    expect(describeAttachmentDelivery(preview.blocks[0]!).kind).toBe("picture_only");

    // Check vision & ocr selection modes
    const withText = makeFakeTools({ found: [line("Settings", 0)] });
    const s2 = await startServer({
      attachmentsStorage: { imageTools: withText.tools },
      resolveAttachmentIdentities: () => ({ claude: { cliVersion: "2.1.340", model: "opus" } })
    });
    s2.db.attachmentCapabilities.save(verifiedClaudeRecord({ executionMode: "ask" }));
    const pic = await s2.upload("settings.png", pngClaiming(800, 600), PNG);

    const ocrOnly = await previewOf(s2, [{ attachmentId: pic.id, selection: { mode: "ocr" } }]);
    expect(ocrOnly.blocks[0]).toMatchObject({ deliveryMode: "inline_text", imageDelivery: "none" });
    expect(ocrOnly.prompt).toContain("Only the text in this picture was sent");

    const visionOnly = await previewOf(s2, [{ attachmentId: pic.id, selection: { mode: "vision" } }]);
    expect(visionOnly.blocks[0]).toMatchObject({ deliveryMode: "metadata_only", imageDelivery: "native" });
    expect(visionOnly.prompt).toContain("No text was included.");
    expect(visionOnly.prompt).not.toContain("Settings");
  });

  it("holds masked secret pictures fail-closed until explicitly approved for that file and engine across queue and reset", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const T0 = Date.parse("2026-12-14T08:00:00.000Z");
    vi.setSystemTime(T0);

    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-claude-sec-"));
    const stateDir = path.join(rootDir, "hub", ".hub");
    await fs.mkdir(stateDir, { recursive: true });
    const accounts = new AccountsService({
      stateDir,
      claudeEnv: () => ({ CLAUDE_CONFIG_DIR: "/home/someone/.claude-personal" })
    });
    const { tools } = makeFakeTools({ found: [line("Env config", 0), line(`TOKEN=${SECRET_KEY}`, 1)] });
    const s = await startServer({
      rootDir,
      accounts,
      attachmentsStorage: { imageTools: tools },
      resolveAttachmentIdentities: () => ({ claude: { cliVersion: "2.1.340", model: "opus" } })
    });
    cleanTimers.push(async () => {
      for (const check of accounts.resetChecks) check.stop();
      await s.stop();
      await fs.rm(rootDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    });
    accounts.startResetChecks(s.db, () => false, { resume_request: s.resumeAfterReset });
    s.db.attachmentCapabilities.save(verifiedClaudeRecord({ executionMode: "ask" }));

    const secretPic = await s.upload("secret.png", pngClaiming(800, 600), PNG);
    const otherPic = await s.upload("other.png", pngClaiming(801, 600), PNG);

    const blob = s.db.openAttachmentStorage(path.join(s.hubDir, ".hub", "attachments")).getBlob(secretPic.id, { workspaceId: s.ws1.id });
    const claudeSecretKey = computePictureSecretApprovalKey({ engine: "claude", attachmentId: secretPic.id, sha256: blob.sha256 });
    const codexSecretKey = computePictureSecretApprovalKey({ engine: "codex", attachmentId: secretPic.id, sha256: blob.sha256 });

    // Default without approval: picture held, masked text only
    const heldPreview = await previewOf(s, [{ attachmentId: secretPic.id }]);
    expect(heldPreview.blocks[0]).toMatchObject({
      deliveryMode: "inline_text",
      imageDelivery: "none",
      image: { masked: 1, secretHeld: true, secretApprovalKey: claudeSecretKey }
    });
    expect(heldPreview.prompt).not.toContain(SECRET_KEY);

    // Passing wrong engine's approval key leaves secretPic held; passing exact key unlocks secretPic only
    const codexApproved = await previewOf(s, [{ attachmentId: secretPic.id }], { pictureSecretApprovals: [codexSecretKey] });
    expect(codexApproved.blocks[0]!.imageDelivery).toBe("none");

    const claudeApproved = await previewOf(
      s,
      [{ attachmentId: secretPic.id }, { attachmentId: otherPic.id }],
      { pictureSecretApprovals: [claudeSecretKey] }
    );
    expect(claudeApproved.blocks[0]).toMatchObject({
      imageDelivery: "native",
      image: { secretHeld: true, secretApproved: true }
    });
    expect(claudeApproved.blocks[1]!.imageDelivery).toBe("none");

    // Fail with usage limit so we can wait for reset, keeping secret approval through quota reset!
    const limitErr = "Claude AI usage limit reached. Your limit resets 11am.";
    s.claude.fails = limitErr;
    s.claude.onFail = () =>
      accounts.recordClaudeRateLimit({
        observedAt: new Date().toISOString(),
        windows: [{ window: "5h", usedFraction: 1, resetsAt: new Date(T0 + 3_600_000).toISOString(), status: "rejected" }]
      });

    await s.stream({
      agent: "claude",
      prompt: "Check secret screenshot",
      attachments: [{ attachmentId: secretPic.id }],
      pictureSecretApprovals: [claudeSecretKey]
    });
    await until(() => s.claude.requests.length === 1);
    expect(s.claude.requests[0]!.images).toHaveLength(1);
    const failedMsg = s.db.listMessages(s.t1.id).at(-1)!;
    const wall = `/api/threads/${s.t1.id}/quota-wall/${failedMsg.id}`;
    expect((await s.request(`${wall}/wait`, {})).status).toBe(200);

    s.claude.fails = null;
    vi.setSystemTime(T0 + 3_660_000);
    accounts.quotaClock!.reconcileWake();
    await until(() => s.claude.requests.length === 2);
    await until(() => s.db.listMessages(s.t1.id).some((m) => m.role === "assistant" && !m.metadata?.pending && !m.metadata?.error));
    expect(s.claude.requests[1]!.images).toHaveLength(1);
    expect(s.claude.requests[1]!.images![0]!.attachmentId).toBe(secretPic.id);
  });

  it("holds pictures when OCR is still running or failed, changes token estimates/keys with size, enforces limits, and leaks zero bytes", async () => {
    let releaseOcr: () => void = () => undefined;
    const gate = new Promise<void>((r) => { releaseOcr = r; });
    const { tools, state } = makeFakeTools({ uprightWidth: 3840, uprightHeight: 2160, gate });

    const s = await startServer({
      attachmentsStorage: { imageTools: tools },
      resolveAttachmentIdentities: () => ({ claude: { cliVersion: "2.1.340", model: "opus" } })
    });
    s.db.attachmentCapabilities.save(verifiedClaudeRecord({ executionMode: "ask" }));

    const bigPic = await s.upload("uhd.png", pngClaiming(3840, 2160), PNG);

    // 1. Send while OCR hasn't finished yet -> must hold the picture fail-closed (no unscanned picture sent)
    const sendPending = await s.stream({ agent: "claude", prompt: "Quick send", attachments: [{ attachmentId: bigPic.id }] });
    expect(sendPending.status).toBe(200);
    expect(s.claude.requests.at(-1)!.images).toBeUndefined();
    expect(receiptsOf(s.userMessages().at(-1)!)[0]).toMatchObject({
      deliveryMode: "metadata_only",
      imageDelivery: "none"
    });

    // Release OCR and upload a fresh file to test sizes and approvals
    releaseOcr();
    state.gate = null;
    const sized = await s.upload("uhd2.png", pngClaiming(3840, 2160), PNG);

    const pCompact = await previewOf(s, [{ attachmentId: sized.id, selection: { resizePreset: "compact" } }]);
    const pOriginal = await previewOf(s, [{ attachmentId: sized.id, selection: { resizePreset: "original" } }]);
    expect(pOriginal.estimatedAddedTokens).toBeGreaterThan(pCompact.estimatedAddedTokens + 1500);
    expect(pOriginal.heavy.approvalKey).not.toBe(pCompact.heavy.approvalKey);

    // 2. 11 pictures: verified Claude error says "11 pictures"; Codex says "the text of 11 pictures"
    const eleven = [];
    for (let i = 0; i < 11; i++) {
      eleven.push({ attachmentId: (await s.upload(`p-${i}.png`, pngClaiming(800, 600), PNG)).id });
    }
    const claudeHeavy = await s.stream({ agent: "claude", prompt: "Batch", attachments: eleven });
    expect(claudeHeavy.status).toBe(409);
    expect(JSON.parse(claudeHeavy.text).error).toMatch(/11 pictures/);
    expect(JSON.parse(claudeHeavy.text).error).not.toMatch(/the text of 11 pictures/);

    const codexHeavy = await s.stream({ agent: "codex", prompt: "Batch", attachments: eleven });
    expect(codexHeavy.status).toBe(409);
    expect(JSON.parse(codexHeavy.text).error).toMatch(/the text of 11 pictures/);

    // 3. Per-image >3.75 MB copy limit holds back cleanly
    state.padCopyBytes = 3_950_000;
    const fat = await s.upload("fat.png", pngClaiming(1600, 1200), PNG);
    const fatPreview = await previewOf(s, [{ attachmentId: fat.id }]);
    expect(fatPreview.blocks[0]!.imageDelivery).toBe("none");
    expect(fatPreview.blocks[0]!.image?.pictureOmittedReason).toMatch(/3\.75 MB/);

    // 4. Cumulative 24 MB turn base64 cap (~3.6 MB copy => ~4.8 MB base64 each -> 6th overflows 24 MB)
    state.padCopyBytes = 3_600_000;
    const sixIds = [];
    for (let i = 0; i < 6; i++) {
      sixIds.push({ attachmentId: (await s.upload(`cum-${i}.png`, pngClaiming(1600, 1200), PNG)).id });
    }
    const pSix = await previewOf(s, sixIds);
    const nativeCount = pSix.blocks.filter((b) => b.imageDelivery === "native").length;
    expect(nativeCount).toBe(5);
    expect(pSix.blocks[5]!.imageDelivery).toBe("none");
    expect(pSix.blocks[5]!.image?.pictureOmittedReason).toMatch(/24 MB/);

    // 5. Old PR 12 receipt (no imageDelivery / image fields) + SQLite zero-byte guarantee
    expect(describeAttachmentDelivery({ deliveryMode: "inline_text" }).kind).toBe("text_only");
    const msgRows = s.raw.prepare(`SELECT metadata_json FROM messages`).all() as Array<{ metadata_json: string }>;
    for (const row of msgRows) {
      expect(row.metadata_json).not.toContain("iVBORw0KGgo");
    }
  }, 20_000);

  it("delivers images end-to-end through real ClaudeCodeAdapter over stdin and omits them on --resume", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "luka-claude-e2e-"));
    const logFile = path.join(tmp, "claude-calls.json");
    const fakeCli = path.join(tmp, "fake-claude.mjs");
    try {
      await fs.writeFile(
        fakeCli,
        `#!/usr/bin/env node
import fs from "node:fs";
const args = process.argv.slice(2);
if (args.includes("--version")) { console.log("2.1.340 (Claude Code)"); process.exit(0); }
if (args.includes("--help")) { console.log("Usage: claude [options]\\n  --input-format <f>\\n  --output-format <f>"); process.exit(0); }
let rawStdin = "";
if (args.includes("--input-format")) {
  for await (const c of process.stdin) rawStdin += c.toString("utf8");
}
const log = fs.existsSync(${JSON.stringify(logFile)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(logFile)}, "utf8")) : [];
const parsed = rawStdin ? JSON.parse(rawStdin.trim()) : null;
const content = parsed?.message?.content ?? [];
log.push({
  args,
  imageCount: content.filter((b) => b.type === "image").length,
  firstText: content.find((b) => b.type === "text")?.text ?? ""
});
fs.writeFileSync(${JSON.stringify(logFile)}, JSON.stringify(log));
console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "real-sess-1", claude_code_version: "2.1.340", model: "claude-opus-5-5" }));
console.log(JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Saw your photo." }] } }));
console.log(JSON.stringify({ type: "result", subtype: "success", session_id: "real-sess-1", is_error: false }));
`,
        { mode: 0o755 }
      );

      const hubDir = path.join(tmp, "hub");
      const brainDir = path.join(tmp, "brain");
      const projectsRoot = path.join(tmp, "projects");
      const repoDir = path.join(projectsRoot, "r1");
      await Promise.all([hubDir, brainDir, repoDir].map((d) => fs.mkdir(d, { recursive: true })));
      initGitRepo(repoDir);

      const adapter = new ClaudeCodeAdapter({
        bin: fakeCli,
        requireIsolatedConfig: false,
        cwd: hubDir
      });
      const { tools } = makeFakeTools({ found: [line("Card B", 0)] });
      const grok = new GrokBotAdapter({ hubDir, webhookUrl: "https://example.invalid", fetchFn: async () => new Response("{}") });
      const store = new RepoHubStore(hubDir);
      await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });

      const { server, db } = createAppServer({
        adapters: [adapter, grok],
        contextStore: store,
        grokBotAdapter: grok,
        toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
        hubDir,
        brainDir,
        projectsRoot,
        dbPath: path.join(tmp, "hub.sqlite"),
        alwaysEdit: true,
        personalGitName: "Test Luka",
        personalGitEmail: "test@example.invalid",
        attachmentsEnabled: true,
        resolveAttachmentIdentities: () => ({ claude: { cliVersion: "2.1.340", model: "opus" } }),
        attachmentsStorage: { imageTools: tools }
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;
      try {
        db.attachmentCapabilities.save(verifiedClaudeRecord({ executionMode: "edit" }));
        const ws = db.upsertWorkspace({ id: "ws_1", name: "R1", path: repoDir, kind: "repo", defaultAgent: "claude" });
        const thr = db.createThread({ workspaceId: ws.id, title: "PicThread", activeAgent: "claude" });
        const bytes = pngClaiming(800, 600);
        const initRes = await fetch(`${base}/api/attachments/uploads`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            workspaceId: ws.id,
            threadId: thr.id,
            filename: "card.png",
            mimeType: "image/png",
            expectedBytes: bytes.length,
            expectedSha256: createHash("sha256").update(bytes).digest("hex")
          })
        });
        const { upload } = (await initRes.json()) as { upload: { id: string } };
        await fetch(`${base}/api/attachments/uploads/${upload.id}/chunks?workspaceId=${ws.id}&threadId=${thr.id}`, {
          method: "PUT",
          headers: { "x-upload-offset": "0" },
          body: bytes
        });
        const compRes = await fetch(`${base}/api/attachments/uploads/${upload.id}/complete`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId: ws.id, threadId: thr.id })
        });
        const { attachment } = (await compRes.json()) as { attachment: { id: string } };

        // Turn 1 with image
        const r1 = await fetch(`${base}/api/chat/stream`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            workspaceId: ws.id,
            threadId: thr.id,
            agent: "claude",
            prompt: "What shape?",
            attachments: [{ attachmentId: attachment.id }]
          })
        });
        expect(r1.status).toBe(200);
        await r1.text();

        // Turn 2 resumed text-only
        const r2 = await fetch(`${base}/api/chat/stream`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            workspaceId: ws.id,
            threadId: thr.id,
            agent: "claude",
            prompt: "And what was the shape?"
          })
        });
        expect(r2.status).toBe(200);
        await r2.text();

        const calls = JSON.parse(await fs.readFile(logFile, "utf8")) as Array<{
          args: string[];
          imageCount: number;
          firstText: string;
        }>;
        expect(calls).toHaveLength(2);
        expect(calls[0]!.imageCount).toBe(1);
        expect(calls[0]!.args.join(" ")).not.toContain("iVBORw0KGgo");
        expect(calls[1]!.args).toContain("--resume");
        expect(calls[1]!.args).toContain("real-sess-1");
        expect(calls[1]!.imageCount).toBe(0);
      } finally {
        await new Promise<void>((r) => server.close(() => r()));
        db.close();
      }
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }, 15_000);
});
