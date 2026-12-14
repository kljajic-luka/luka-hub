import { describe, expect, it } from "vitest";
import {
  ANTIGRAVITY_IMAGE_PROFILE,
  assertColorOrderAnswer,
  CLAUDE_IMAGE_PROFILE,
  CODEX_IMAGE_MAX_EDGE_PX,
  CODEX_IMAGE_MAX_PER_REQUEST,
  CODEX_IMAGE_MAX_RAW_BYTES,
  CODEX_IMAGE_PROFILE,
  CODEX_IMAGE_TOTAL_MAX_BASE64_BYTES,
  CodexAdapter,
  codexImageItems,
  codexTurnInputItems,
  createFakeClaudeTransport,
  createFakeCodexTransport,
  createShapePairFixture,
  detectSyntheticColorFromPng,
  FakeTransportRecorder,
  getEngineImageProfile,
  probeClaudeCapabilities,
  probeCodexCapabilities,
  type PreparedAttachmentImage
} from "../src/index.js";

function makePreparedImage(overrides: Partial<PreparedAttachmentImage> = {}): PreparedAttachmentImage {
  const bytes = overrides.bytes ?? createShapePairFixture("codex-unit").imageA;
  return {
    attachmentPosition: 1,
    imageIndex: 1,
    attachmentId: "att_codex0001",
    filename: "sample-1.png",
    mimeType: "image/png",
    width: 96,
    height: 96,
    bytes,
    ...overrides
  };
}

describe("engine image profiles and Codex image transport (PR 14)", () => {
  it("exposes engine image limits and token policies as data", () => {
    expect(getEngineImageProfile("claude")).toBe(CLAUDE_IMAGE_PROFILE);
    expect(getEngineImageProfile("codex")).toBe(CODEX_IMAGE_PROFILE);
    expect(getEngineImageProfile("antigravity")).toBe(ANTIGRAVITY_IMAGE_PROFILE);

    const claudeEst = CLAUDE_IMAGE_PROFILE.estimateTokens(1600, 1200, { model: "claude-opus-5-5" });
    expect(claudeEst.tokens).toBeGreaterThan(0);
    expect(claudeEst.costUnknown).toBeUndefined();

    const codexEst = CODEX_IMAGE_PROFILE.estimateTokens(1600, 1200, { model: "gpt-6.2-sol" });
    expect(codexEst.tokens).toBeUndefined();
    expect(codexEst.costUnknown).toBe(true);
  });

  it("builds ordered Codex turn/start data-URL items with text first and enforces all limits fail-closed", () => {
    const pair = createShapePairFixture("codex-order");
    const imgB = makePreparedImage({
      attachmentPosition: 1,
      imageIndex: 1,
      attachmentId: "att_b0000001",
      filename: "sample-b.png",
      bytes: pair.imageB
    });
    const imgA = makePreparedImage({
      attachmentPosition: 2,
      imageIndex: 2,
      attachmentId: "att_a0000002",
      filename: "sample-a.png",
      mimeType: "image/jpeg",
      bytes: pair.imageA
    });

    const input = codexTurnInputItems("Compare B then A", [imgB, imgA]);
    expect(input.map((i) => i.type)).toEqual(["text", "image", "image"]);
    expect(input[0]).toEqual({ type: "text", text: "Compare B then A", text_elements: [] });
    expect((input[1] as { url: string }).url).toBe(`data:image/png;base64,${pair.imageB.toString("base64")}`);
    expect((input[2] as { url: string }).url).toBe(`data:image/jpeg;base64,${pair.imageA.toString("base64")}`);

    // Count cap (> 20)
    const tooMany = Array.from({ length: CODEX_IMAGE_MAX_PER_REQUEST + 1 }, (_, i) =>
      makePreparedImage({ attachmentPosition: i + 1, imageIndex: i + 1 })
    );
    expect(() => codexImageItems(tooMany)).toThrow(/at most 20 pictures/i);

    // Unsupported MIME
    expect(() =>
      codexImageItems([makePreparedImage({ mimeType: "image/gif" as unknown as "image/png" })])
    ).toThrow(/unsupported media type/i);

    // Empty bytes
    expect(() => codexImageItems([makePreparedImage({ bytes: new Uint8Array(0) })])).toThrow(/empty/i);

    // Per-image raw limit (> 3.75 MiB)
    expect(() =>
      codexImageItems([makePreparedImage({ bytes: new Uint8Array(CODEX_IMAGE_MAX_RAW_BYTES + 1) })])
    ).toThrow(/3\.75 MB raw limit/i);

    // Edge limit (> 8000 px)
    expect(() =>
      codexImageItems([makePreparedImage({ width: CODEX_IMAGE_MAX_EDGE_PX + 1, height: 100 })])
    ).toThrow(/8000px edge limit/i);

    // Total base64 limit (> 24 MiB)
    const bigRaw = new Uint8Array(3.5 * 1024 * 1024);
    const sixBig = Array.from({ length: 6 }, (_, i) =>
      makePreparedImage({ attachmentPosition: i + 1, imageIndex: i + 1, bytes: bigRaw })
    );
    expect(sixBig.length * Math.ceil(bigRaw.length / 3) * 4).toBeGreaterThan(CODEX_IMAGE_TOTAL_MAX_BASE64_BYTES);
    expect(() => codexImageItems(sixBig)).toThrow(/24 MB turn limit/i);
  });

  it("refuses invalid images before spawning codex app-server", async () => {
    let spawned = 0;
    const adapter = new CodexAdapter({
      spawnFn: () => {
        spawned += 1;
        throw new Error("should not spawn");
      },
      checkBinary: async () => true
    });
    const res = await adapter.send({
      prompt: "bad image",
      executionMode: "ask",
      images: [makePreparedImage({ bytes: new Uint8Array(0) })]
    });
    expect(res.error).toMatch(/empty/i);
    expect(spawned).toBe(0);
  });

  it("delivers ordered data-URL images to Codex app-server, omits them on thread/resume, and re-sends on fresh fallback", async () => {
    const pair = createShapePairFixture("codex-adapter-flow");
    const recorder = new FakeTransportRecorder();
    const spawnFn = createFakeCodexTransport({ recorder });
    const adapter = new CodexAdapter({ spawnFn, checkBinary: async () => true });

    // Turn 1: send B then A
    const t1 = await adapter.send({
      prompt: "Name the shapes in order.",
      executionMode: "ask",
      images: [
        makePreparedImage({ attachmentPosition: 1, imageIndex: 1, bytes: pair.imageB }),
        makePreparedImage({ attachmentPosition: 2, imageIndex: 2, bytes: pair.imageA })
      ]
    });
    expect(t1.error).toBeUndefined();
    expect(t1.conversationId).toBeTruthy();
    expect(t1.text).toContain(`${pair.shapeB}, ${pair.shapeA}`);

    const firstTurnStart = recorder.calls[0]?.rpcRequests?.find((r) => r.method === "turn/start");
    const firstInput = (firstTurnStart?.params as { input?: Array<{ type: string; url?: string; text?: string }> })?.input ?? [];
    expect(firstInput.map((i) => i.type)).toEqual(["text", "image", "image"]);
    // Recorder redacts base64 payloads cleanly and puts no path anywhere.
    expect(JSON.stringify(recorder.calls[0])).not.toContain(pair.imageA.toString("base64"));
    expect(JSON.stringify(recorder.calls[0])).not.toContain("localImage");

    // Turn 2: resume without pictures — asks for colors (not stated in turn 1!)
    const t2 = await adapter.send({
      prompt: "Name the colors of those shapes in order.",
      conversationId: t1.conversationId,
      executionMode: "ask"
    });
    expect(t2.error).toBeUndefined();
    expect(assertColorOrderAnswer(t2.text, pair.colorB, pair.colorA)).toBe(true);

    const resumeCall = recorder.calls[1]?.rpcRequests ?? [];
    const threadResume = resumeCall.find((r) => r.method === "thread/resume");
    const resumeTurnStart = resumeCall.find((r) => r.method === "turn/start");
    expect(threadResume).toBeTruthy();
    expect(JSON.stringify(threadResume)).not.toContain("image");
    expect(((resumeTurnStart?.params as { input?: Array<{ type: string }> })?.input ?? []).map((i) => i.type)).toEqual([
      "text"
    ]);

    // Turn 3: thread/resume fails -> resumedFresh starts a fresh thread and STILL sends the picture!
    const fallbackRecorder = new FakeTransportRecorder();
    const fallbackAdapter = new CodexAdapter({
      spawnFn: createFakeCodexTransport({ fault: "resume_refused_then_retry", recorder: fallbackRecorder }),
      checkBinary: async () => true
    });
    const t3 = await fallbackAdapter.send({
      prompt: "Look at this picture on a fresh fallback.",
      conversationId: "stale-thread-id",
      resumeFallbackContext: "Prior summary context",
      executionMode: "ask",
      images: [makePreparedImage({ bytes: pair.imageA })]
    });
    expect(t3.error).toBeUndefined();
    expect(t3.text).toContain(pair.shapeA);
    const fbRpc = fallbackRecorder.calls[0]?.rpcRequests ?? [];
    expect(fbRpc.map((r) => r.method)).toContain("thread/resume");
    expect(fbRpc.map((r) => r.method)).toContain("thread/start");
    const fbTurn = fbRpc.find((r) => r.method === "turn/start");
    const fbInput = (fbTurn?.params as { input?: Array<{ type: string; text?: string }> })?.input ?? [];
    expect(fbInput.map((i) => i.type)).toEqual(["text", "image"]);
    expect(fbInput[0]?.text).toContain("Prior summary context");
  });

  it("refuses API-key sign-in even when images are attached", async () => {
    const adapter = new CodexAdapter({
      spawnFn: createFakeCodexTransport({ fault: "api_key_auth" }),
      checkBinary: async () => true
    });
    const res = await adapter.send({
      prompt: "Inspect picture",
      executionMode: "ask",
      images: [makePreparedImage()]
    });
    expect(res.error).toMatch(/personal ChatGPT sign-in/i);
  });
});

describe("Codex & Claude capability probe upgrades (PR 14)", () => {
  it("distinguishes two distinct colors on shape pairs and tests color-after-shape on resume", async () => {
    const pair = createShapePairFixture("color-pair-seed");
    expect(pair.colorA).not.toBe(pair.colorB);
    expect(detectSyntheticColorFromPng(pair.imageA)).toBe(pair.colorA);
    expect(detectSyntheticColorFromPng(pair.imageB)).toBe(pair.colorB);
    expect(assertColorOrderAnswer(`${pair.colorA} then ${pair.colorB}`, pair.colorA, pair.colorB)).toBe(true);
    expect(assertColorOrderAnswer(`${pair.colorB} then ${pair.colorA}`, pair.colorA, pair.colorB)).toBe(false);

    // Claude visionOnly probe runs 2 turns and checks color recall on resume
    const claudeTurns: string[] = [];
    const claudeRec = await probeClaudeCapabilities({
      spawnFn: createFakeClaudeTransport({}),
      visionOnly: true,
      turnBudget: {
        reserve: (p) => {
          claudeTurns.push(p);
        },
        finish: () => undefined
      }
    });
    expect(claudeTurns).toEqual(["claude:shape_pair_vision", "claude:shape_pair_resume"]);
    expect(claudeRec.visionDelivery).toBe("verified");
    expect(claudeRec.resumeWithAttachment).toBe("verified");
    expect(claudeRec.cases.find((c) => c.id === "shape_pair_resume")?.detail).toMatch(/Recalled colors/i);
    expect(claudeRec.scopedFileRead).toBe("unverified");
    expect(claudeRec.deniedIsolation).toBe("unverified");

    // Codex visionOnly probe runs 2 turns and checks color recall on resume
    const codexTurns: string[] = [];
    const codexRec = await probeCodexCapabilities({
      spawnFn: createFakeCodexTransport({}),
      visionOnly: true,
      turnBudget: {
        reserve: (p) => {
          codexTurns.push(p);
        },
        finish: () => undefined
      }
    });
    expect(codexTurns).toEqual(["codex:shape_pair_vision", "codex:shape_pair_resume"]);
    expect(codexRec.visionDelivery).toBe("verified");
    expect(codexRec.visionTransport).toBe("codex_app_server_image");
    expect(codexRec.resumeWithAttachment).toBe("verified");
    expect(codexRec.cases.find((c) => c.id === "shape_pair_resume")?.detail).toMatch(/Recalled colors/i);
    expect(codexRec.scopedFileRead).toBe("unverified");
    expect(codexRec.deniedIsolation).toBe("unverified");
  });

  it("refuses a Codex model without image inputModalities without spending any turn", async () => {
    const spent: string[] = [];
    const rec = await probeCodexCapabilities({
      model: "gpt-text-only",
      visionOnly: true,
      spawnFn: createFakeCodexTransport({
        models: [{ id: "gpt-text-only", model: "gpt-text-only", inputModalities: ["text"] }]
      }),
      turnBudget: {
        reserve: (p) => {
          spent.push(p);
        },
        finish: () => undefined
      }
    });
    expect(spent).toEqual([]);
    expect(rec.visionDelivery).toBe("unsupported");
    expect(rec.visionTransport).toBeNull();
    expect(rec.resumeWithAttachment).toBe("unsupported");
    expect(rec.cases[0]?.detail).toMatch(/does not accept picture input/i);
  });
});
