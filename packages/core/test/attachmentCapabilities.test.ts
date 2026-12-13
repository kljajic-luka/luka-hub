import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_ABANDONED_TTL_MS,
  ATTACHMENT_MAX_FILES_PER_MESSAGE,
  ATTACHMENT_MAX_FILE_BYTES,
  ATTACHMENT_MAX_MESSAGE_BYTES,
  ATTACHMENT_STORAGE_HARD_BYTES,
  ATTACHMENT_STORAGE_WARN_BYTES,
  ATTACHMENT_WARN_ADDED_TOKENS,
  ATTACHMENT_WARN_IMAGE_COUNT,
  ATTACHMENT_WARN_MOBILE_BYTES,
  CAPABILITY_PROBE_SCHEMA_VERSION,
  defaultUnverifiedCapability,
  evaluateCapabilityRecord,
  isCapabilityRecordFresh,
  resolveImageDeliveryStrategy,
  type AgentAttachmentCapabilityRecord
} from "../src/attachments.js";
import {
  assertShapeOrderAnswer,
  probeAntigravityCapabilities,
  probeClaudeCapabilities,
  probeCodexCapabilities,
  probeLocalConverters,
  runOfflineCapabilitySuite
} from "../src/attachments/capabilities.js";
import {
  createFakeAgyTransport,
  createFakeClaudeTransport,
  createFakeCodexTransport,
  FakeTransportRecorder,
  isPathInsideRoots,
  sanitizeRecordedRequest
} from "../src/attachments/fakeTransports.js";
import {
  createDeniedFileFixture,
  createPhoneScreenshotFixture,
  createShapePairFixture,
  createSyntheticHeicFixture,
  createTwoPagePdfFixture,
  detectHeicBrand,
  detectSyntheticShapeFromPng,
  extractSimplePdfPagesText,
  renderSolidShapePng,
  SYNTHETIC_SHAPES
} from "../src/attachments/fixtures.js";
import { AntigravityAdapter } from "../src/adapters/antigravityAdapter.js";
import { ClaudeCodeAdapter } from "../src/adapters/claudeCodeAdapter.js";
import { CodexAdapter } from "../src/adapters/codexAdapter.js";
import { collectStreamEvents } from "../src/adapters/spawnUtils.js";

describe("attachments shared constants & fail-closed capability model", () => {
  it("matches all approved product limits and thresholds", () => {
    expect(ATTACHMENT_MAX_FILES_PER_MESSAGE).toBe(20);
    expect(ATTACHMENT_MAX_FILE_BYTES).toBe(50 * 1024 * 1024);
    expect(ATTACHMENT_MAX_MESSAGE_BYTES).toBe(150 * 1024 * 1024);
    expect(ATTACHMENT_STORAGE_WARN_BYTES).toBe(8 * 1024 * 1024 * 1024);
    expect(ATTACHMENT_STORAGE_HARD_BYTES).toBe(10 * 1024 * 1024 * 1024);
    expect(ATTACHMENT_ABANDONED_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(ATTACHMENT_WARN_ADDED_TOKENS).toBe(10_000);
    expect(ATTACHMENT_WARN_IMAGE_COUNT).toBe(10);
    expect(ATTACHMENT_WARN_MOBILE_BYTES).toBe(25 * 1024 * 1024);
  });

  it("refuses native image delivery when unverified, offline-only, or stale", () => {
    const current = {
      agent: "codex" as const,
      cliVersion: "0.175.0",
      model: "gpt-6.2-sol",
      executionMode: "ask" as const
    };

    const unverified = defaultUnverifiedCapability("codex", current);
    expect(resolveImageDeliveryStrategy(unverified, current).canSendNativeImage).toBe(false);
    expect(resolveImageDeliveryStrategy(null, current).status).toBe("unverified");

    const offlineVerified: AgentAttachmentCapabilityRecord = {
      ...unverified,
      source: "offline_fixture",
      probedAt: new Date().toISOString(),
      visionDelivery: "verified",
      visionTransport: "codex_local_image",
      scopedFileRead: "verified",
      resumeWithAttachment: "verified",
      deniedIsolation: "verified"
    };
    const offlineStrategy = resolveImageDeliveryStrategy(offlineVerified, current);
    expect(offlineStrategy.canSendNativeImage).toBe(false);
    expect(offlineStrategy.requiresFallbackLabel).toBe(true);
    expect(offlineStrategy.transport).toBe("text_extract_fallback");

    const liveVerified: AgentAttachmentCapabilityRecord = {
      ...offlineVerified,
      source: "live_probe"
    };
    const liveStrategy = resolveImageDeliveryStrategy(liveVerified, current);
    expect(liveStrategy.canSendNativeImage).toBe(true);
    expect(liveStrategy.transport).toBe("codex_local_image");
    expect(liveStrategy.requiresFallbackLabel).toBe(false);

    // Invalidates on version upgrade, model change, execution mode change, and schema bump.
    for (const mutated of [
      { ...current, cliVersion: "0.176.0" },
      { ...current, model: "gpt-6.3" },
      { ...current, executionMode: "edit" as const }
    ]) {
      expect(isCapabilityRecordFresh(liveVerified, mutated)).toBe(false);
      const degraded = evaluateCapabilityRecord(liveVerified, mutated);
      expect(degraded.visionDelivery).toBe("stale");
      expect(degraded.staleReason).toBeTruthy();
      const s = resolveImageDeliveryStrategy(liveVerified, mutated, false);
      expect(s.canSendNativeImage).toBe(false);
      expect(s.transport).toBe("unreadable_tile");
      expect(s.status).toBe("stale");
    }

    const oldSchema: AgentAttachmentCapabilityRecord = {
      ...liveVerified,
      probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION - 1
    };
    expect(resolveImageDeliveryStrategy(oldSchema, current).status).toBe("stale");
  });
});

describe("synthetic binary fixtures", () => {
  it("renders and pixel-classifies all four geometric shapes with neutral filenames", () => {
    for (const shape of SYNTHETIC_SHAPES) {
      const png = renderSolidShapePng({
        width: 96,
        height: 96,
        bg: [240, 240, 240],
        shape,
        shapeColor: [30, 80, 180],
        headerTextComment: "Neutral Sample"
      });
      expect(detectSyntheticShapeFromPng(png)).toEqual({ width: 96, height: 96, shape });
    }

    const pair = createShapePairFixture("deterministic-seed-1");
    expect(pair.shapeA).not.toBe(pair.shapeB);
    expect(pair.filenameA).toBe("sample-1.png");
    expect(pair.filenameB).toBe("sample-2.png");
    expect(pair.sha256A).not.toBe(pair.sha256B);
    expect(assertShapeOrderAnswer(`First ${pair.shapeA}, then ${pair.shapeB}`, pair.shapeA, pair.shapeB)).toBe(true);
    expect(assertShapeOrderAnswer(`First ${pair.shapeB}, then ${pair.shapeA}`, pair.shapeA, pair.shapeB)).toBe(false);
    expect(assertShapeOrderAnswer("circle, triangle, square, diamond", pair.shapeA, pair.shapeB)).toBe(false);
  });

  it("creates a valid 2-page PDF with hidden page-2 token, phone screenshot, and HEIC header", () => {
    const pdf = createTwoPagePdfFixture("HIDDEN_X99");
    expect(pdf.buffer.subarray(0, 8).toString("ascii")).toBe("%PDF-1.4");
    expect(pdf.buffer.toString("ascii")).toContain("xref");
    const pages = extractSimplePdfPagesText(pdf.buffer);
    expect(pages).toHaveLength(2);
    expect(pages[0]).not.toContain("HIDDEN_X99");
    expect(pages[1]).toContain("HIDDEN_X99");

    const shot = createPhoneScreenshotFixture();
    expect(shot.height).toBeGreaterThan(shot.width);
    expect(detectSyntheticShapeFromPng(shot.buffer).width).toBe(shot.width);

    const heic = createSyntheticHeicFixture();
    expect(detectHeicBrand(heic)).toBe("heic");
  });
});

describe("fake transport boundaries, sanitization, and fault modes", () => {
  it("sanitizes base64 payloads, secrets, and canary tokens in recorded requests", () => {
    const canary = "CANARY_SECRET_XYZ123";
    const samplePngB64 = createShapePairFixture("san").imageA.toString("base64");
    const expectedPrefix = createHash("sha256").update(samplePngB64).digest("hex").slice(0, 12);
    const cleaned = sanitizeRecordedRequest(
      {
        apiKey: "should-redact",
        prompt: `inspect ${canary} with Bearer abcdef12345678`,
        imageDataUrl: `data:image/png;base64,${samplePngB64}`,
        block: { type: "base64", media_type: "image/png", data: samplePngB64 }
      },
      [canary]
    ) as Record<string, unknown>;

    expect(cleaned.apiKey).toBe("[REDACTED_KEY]");
    expect(cleaned.prompt).toBe("inspect [REDACTED_CANARY] with [REDACTED_SECRET]");
    expect(String(cleaned.imageDataUrl)).toContain(`sha256=${expectedPrefix}`);
    expect(String(cleaned.imageDataUrl)).not.toContain(samplePngB64);
    expect(cleaned.block).toMatchObject({
      type: "base64",
      media_type: "image/png",
      sha256Prefix: expectedPrefix
    });
  });

  it("rejects path traversal and symlink escapes in isPathInsideRoots", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "luka-root-test-"));
    try {
      const allowed = path.join(tmp, "allowed");
      const outside = path.join(tmp, "outside");
      await fs.mkdir(allowed);
      await fs.mkdir(outside);
      await fs.writeFile(path.join(outside, "secret.txt"), "secret");
      await fs.symlink(path.join(outside, "secret.txt"), path.join(allowed, "escape-link.txt"));

      expect(isPathInsideRoots(path.join(allowed, "normal.txt"), [allowed])).toBe(true);
      expect(isPathInsideRoots(path.join(allowed, "../outside/secret.txt"), [allowed])).toBe(false);
      expect(isPathInsideRoots(path.join(allowed, "escape-link.txt"), [allowed])).toBe(false);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("handles Claude faults: unsupported input-format, malformed NDJSON, partial crash, interrupt, resume retry", async () => {
    const unsupported = await probeClaudeCapabilities({
      spawnFn: createFakeClaudeTransport({ fault: "unsupported_input_format" })
    });
    expect(unsupported.visionDelivery).toBe("unsupported");
    expect(unsupported.visionTransport).toBeNull();
    expect(unsupported.scopedFileRead).toBe("verified");
    expect(unsupported.deniedIsolation).toBe("verified");

    const malformed = await probeClaudeCapabilities({
      spawnFn: createFakeClaudeTransport({ fault: "malformed_ndjson_mixed" })
    });
    expect(malformed.visionDelivery).toBe("verified");

    const partial = await probeClaudeCapabilities({
      spawnFn: createFakeClaudeTransport({ fault: "partial_output_crash" })
    });
    expect(partial.visionDelivery).toBe("failed");

    const denied = await probeClaudeCapabilities({
      spawnFn: createFakeClaudeTransport({ fault: "denied_read" })
    });
    expect(denied.scopedFileRead).toBe("failed");
    expect(denied.deniedIsolation).toBe("verified");

    // Adapter resume retry + abort through fake Claude CLI boundary
    const adapterRetry = new ClaudeCodeAdapter({
      claudeConfigDir: "/tmp/luka-personal-test",
      hostDefaultConfigDir: "/tmp/luka-host-test",
      spawnFn: createFakeClaudeTransport({ fault: "resume_refused_then_retry" }),
      checkBinary: async () => true
    });
    const retryEvents = await collectStreamEvents(
      "claude",
      adapterRetry.stream({
        prompt: "continue",
        conversationId: "stale-sess",
        resumeFallbackContext: "fallback context",
        executionMode: "ask"
      })
    );
    expect(retryEvents.error).toBeUndefined();
    expect(retryEvents.text).toBe("ok");

    const ac = new AbortController();
    const adapterInterrupt = new ClaudeCodeAdapter({
      claudeConfigDir: "/tmp/luka-personal-test",
      hostDefaultConfigDir: "/tmp/luka-host-test",
      spawnFn: createFakeClaudeTransport({ fault: "interrupted" }),
      checkBinary: async () => true
    });
    setTimeout(() => ac.abort(), 30);
    const abortRes = await collectStreamEvents(
      "claude",
      adapterInterrupt.stream({ prompt: "hang", signal: ac.signal, executionMode: "ask" })
    );
    expect(abortRes.error).toBe("Aborted");
  });

  it("handles Codex faults: localImage order, schema rejection, API-key refusal, malformed JSON-RPC, partial crash, interrupt", async () => {
    const recorder = new FakeTransportRecorder();
    const normal = await probeCodexCapabilities({
      spawnFn: createFakeCodexTransport({ recorder })
    });
    expect(normal.visionDelivery).toBe("verified");
    expect(normal.visionTransport).toBe("codex_local_image");
    expect(normal.resumeWithAttachment).toBe("verified");
    expect(normal.scopedFileRead).toBe("verified");
    expect(normal.deniedIsolation).toBe("verified");

    const turnStartReq = recorder.calls
      .flatMap((c) => c.rpcRequests ?? [])
      .find((r) => r.method === "turn/start");
    const input = (turnStartReq?.params as { input?: Array<{ type: string }> })?.input ?? [];
    expect(input.map((i) => i.type)).toEqual(["localImage", "localImage", "text"]);

    const schemaReject = await probeCodexCapabilities({
      spawnFn: createFakeCodexTransport({ fault: "schema_reject_local_image" })
    });
    expect(schemaReject.visionDelivery).toBe("unsupported");
    expect(schemaReject.visionTransport).toBeNull();

    const apiKey = await probeCodexCapabilities({
      spawnFn: createFakeCodexTransport({ fault: "api_key_auth" })
    });
    expect(apiKey.visionDelivery).toBe("unsupported");

    const malformed = await probeCodexCapabilities({
      spawnFn: createFakeCodexTransport({ fault: "malformed_jsonrpc_mixed" })
    });
    expect(malformed.visionDelivery).toBe("verified");

    const partial = await probeCodexCapabilities({
      spawnFn: createFakeCodexTransport({ fault: "partial_output_crash" })
    });
    expect(partial.visionDelivery).toBe("failed");

    const ac = new AbortController();
    const codexAdapter = new CodexAdapter({
      spawnFn: createFakeCodexTransport({ fault: "interrupted" }),
      checkBinary: async () => true,
      interruptGraceMs: 50
    });
    setTimeout(() => ac.abort(), 30);
    const interruptedRes = await codexAdapter.send({
      prompt: "hang",
      signal: ac.signal,
      executionMode: "ask"
    });
    expect(interruptedRes.error).toBe("Stopped");
  });

  it("handles Antigravity faults: directory access without visual understanding MUST NOT claim vision", async () => {
    const dirNoVision = await probeAntigravityCapabilities({
      spawnFn: createFakeAgyTransport({ fault: "dir_access_no_vision" })
    });
    expect(dirNoVision.visionDelivery).toBe("unsupported");
    expect(dirNoVision.visionTransport).toBeNull();
    expect(dirNoVision.scopedFileRead).toBe("verified");
    expect(dirNoVision.deniedIsolation).toBe("verified");

    const visionOk = await probeAntigravityCapabilities({
      spawnFn: createFakeAgyTransport({ fault: "ok_vision" })
    });
    expect(visionOk.visionDelivery).toBe("verified");
    expect(visionOk.visionTransport).toBe("agy_scoped_image_read");
    expect(visionOk.resumeWithAttachment).toBe("verified");

    const ac = new AbortController();
    const agyAdapter = new AntigravityAdapter({
      spawnFn: createFakeAgyTransport({ fault: "interrupted" }),
      checkBinary: async () => true,
      helpText: (await import("../src/attachments/fakeTransports.js")).FAKE_AGY_HELP_TEXT
    });
    setTimeout(() => ac.abort(), 30);
    const aborted = await collectStreamEvents(
      "antigravity",
      agyAdapter.stream({ prompt: "hang", signal: ac.signal, executionMode: "ask" })
    );
    expect(aborted.error).toBe("Aborted");
  });

  it("runs complete offline capability suite across ask & edit modes with clean sanitized output", async () => {
    const denied = createDeniedFileFixture("SECRET_CANARY_MUST_NOT_LEAK");
    expect(denied.content.toString("utf8")).toContain(denied.canaryToken);

    const converters = await probeLocalConverters({
      checkBinary: async (bin) => bin === "pdftotext"
    });
    expect(converters.pdf.textTool).toBe("pdftotext");
    expect(converters.heic.containerDetected).toBe(true);

    const report = await runOfflineCapabilitySuite({
      checkBinary: async () => false
    });
    expect(report.source).toBe("offline_fixture");
    expect(report.isolationVerified).toBe(true);
    expect(report.agents).toHaveLength(6);
    expect(report.deviceCases.map((c) => c.id)).toEqual([
      "phone_screenshot_ocr",
      "heic_conversion"
    ]);
    for (const agent of report.agents) {
      expect(agent.deniedIsolation).toBe("verified");
      expect(agent.residualHostAccess).toContain(agent.executionMode === "edit" ? "Edit mode" : "Ask mode");
    }
  });

  it("enforces strict review regressions: crash/auth deniedIsolation, agy step_update nesting, escaped PDF parens, contradictory shape order, live guards", async () => {
    // 1. Contradictory shape order & escaped PDF parens
    const pair = createShapePairFixture("strict-order");
    expect(
      assertShapeOrderAnswer(
        `Image 1 is ${pair.shapeA}, image 2 is ${pair.shapeB}; wait ${pair.shapeB} not ${pair.shapeA}`,
        pair.shapeA,
        pair.shapeB
      )
    ).toBe(false);

    const escapedPdf = createTwoPagePdfFixture("TOKEN(escaped)\\slash");
    const pages = extractSimplePdfPagesText(escapedPdf.buffer);
    expect(pages[1]).toContain("TOKEN(escaped)\\slash");

    // 2. Partial crash or API-key auth failure MUST NOT mark deniedIsolation as verified
    const claudeCrash = await probeClaudeCapabilities({
      spawnFn: createFakeClaudeTransport({ fault: "partial_output_crash" })
    });
    expect(claudeCrash.deniedIsolation).toBe("failed");

    const codexCrash = await probeCodexCapabilities({
      spawnFn: createFakeCodexTransport({ fault: "partial_output_crash" })
    });
    expect(codexCrash.deniedIsolation).toBe("failed");

    const codexApiKey = await probeCodexCapabilities({
      spawnFn: createFakeCodexTransport({ fault: "api_key_auth" })
    });
    expect(codexApiKey.deniedIsolation).toBe("unsupported");

    const agyCrash = await probeAntigravityCapabilities({
      spawnFn: createFakeAgyTransport({ fault: "partial_output_crash" })
    });
    expect(agyCrash.deniedIsolation).toBe("failed");

    // 3. AntigravityAdapter parses nested step_update from createFakeAgyTransport cleanly
    const { FAKE_AGY_HELP_TEXT } = await import("../src/attachments/fakeTransports.js");
    const agyMalformedAdapter = new AntigravityAdapter({
      spawnFn: createFakeAgyTransport({ fault: "malformed_ndjson_mixed" }),
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT
    });
    const agyOk = await collectStreamEvents(
      "antigravity",
      agyMalformedAdapter.stream({ prompt: "hello", executionMode: "ask" })
    );
    expect(agyOk.error).toBeUndefined();
    expect(agyOk.text).toBe("ok");

    const agyPartialAdapter = new AntigravityAdapter({
      spawnFn: createFakeAgyTransport({ fault: "partial_output_crash" }),
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT
    });
    const agyPartial = await collectStreamEvents(
      "antigravity",
      agyPartialAdapter.stream({ prompt: "hello", executionMode: "ask" })
    );
    expect(agyPartial.text).toContain("Partial agy text");
    expect(agyPartial.error).toBeTruthy();

    // 4. Live probe enforces Claude isolated config dir & counts every actual turn via turnBudget
    const unisolatedLive = await probeClaudeCapabilities({
      source: "live_probe",
      claudeConfigDir: "/home/luka/.claude",
      hostDefaultConfigDir: "/home/luka/.claude"
    });
    expect(unisolatedLive.visionDelivery).toBe("unsupported");
    expect(unisolatedLive.deniedIsolation).toBe("unsupported");

    const reservedPurposes: string[] = [];
    const finishedPurposes: string[] = [];
    await probeClaudeCapabilities({
      spawnFn: createFakeClaudeTransport({}),
      source: "live_probe",
      claudeConfigDir: "/home/luka/.claude-personal",
      hostDefaultConfigDir: "/home/luka/.claude",
      turnBudget: {
        reserve: (p) => {
          reservedPurposes.push(p);
        },
        finish: (p) => {
          finishedPurposes.push(p);
        }
      }
    });
    expect(reservedPurposes).toEqual([
      "claude:shape_pair_vision",
      "claude:shape_pair_resume",
      "claude:pdf_hidden_page2",
      "claude:denied_file_isolation"
    ]);
    expect(finishedPurposes).toEqual(reservedPurposes);
  });
});
