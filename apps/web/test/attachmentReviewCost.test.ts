import {
  ATTACHMENT_WARN_ADDED_TOKENS,
  ATTACHMENT_WARN_IMAGE_COUNT,
  ATTACHMENT_WARN_MOBILE_BYTES,
  computeHeavySendApprovalKey,
  evaluateHeavySend,
  type AttachmentSendPreview
} from "@luka-ai-hub/core/attachments";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SendHintBar } from "../src/components/SendHints.tsx";
import {
  ATTACHMENT_HINT_MIN_TOKENS,
  buildAttachmentCostHint,
  extractHeavySendError,
  isHeavySendApprovalValid
} from "../src/utils/attachmentReview.ts";
import { createEmptyStripState, type AttachmentStripState } from "../src/utils/attachmentTileStrip.ts";
import {
  createAttachmentUploadManager,
  type AttachmentUploadApi,
  type MobileUploadConfirmRequest
} from "../src/utils/attachmentUploader.ts";

function sizedFile(name: string, bytes: number, type = "application/octet-stream"): File {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: bytes });
  return f;
}

function makePreview(over: Partial<AttachmentSendPreview> = {}): AttachmentSendPreview {
  return {
    engine: "claude",
    supported: true,
    blocks: [
      {
        position: 1,
        attachmentId: "att_12345678",
        filename: "notes.ts",
        mimeType: "text/plain",
        kind: "code",
        sizeBytes: 120,
        deliveryMode: "inline_text",
        text: "const x = 1;",
        includedBytes: 12,
        formattedBlock: "<attachment>1 | const x = 1;</attachment>",
        estimatedTokens: 12
      }
    ],
    appendix: "<attached_files>1 | const x = 1;</attached_files>",
    prompt: "hi",
    totalBytes: 120,
    inlineBytes: 12,
    inlineLimitBytes: 128 * 1024,
    perFileInlineLimitBytes: 48 * 1024,
    estimatedAddedTokens: 12,
    estimateUncertain: true,
    imageCount: 0,
    heavy: {
      required: false,
      reasons: [],
      approvalKey: "v1:claude:att_12345678",
      estimatedAddedTokens: 12,
      imageCount: 0,
      tokenThreshold: ATTACHMENT_WARN_ADDED_TOKENS,
      imageThreshold: ATTACHMENT_WARN_IMAGE_COUNT
    },
    ...over
  };
}

describe("attachment review, cost hints, and 25 MB mobile upload stop (PR 10)", () => {
  it("computes distinct heavy-send approval keys across file, order, selection, and engine", () => {
    const k1 = computeHeavySendApprovalKey({
      engine: "claude",
      items: [{ attachmentId: "att_11111111" }, { attachmentId: "att_22222222" }]
    });
    const kOrder = computeHeavySendApprovalKey({
      engine: "claude",
      items: [{ attachmentId: "att_22222222" }, { attachmentId: "att_11111111" }]
    });
    const kEngine = computeHeavySendApprovalKey({
      engine: "codex",
      items: [{ attachmentId: "att_11111111" }, { attachmentId: "att_22222222" }]
    });
    const kSelection = computeHeavySendApprovalKey({
      engine: "claude",
      items: [{ attachmentId: "att_11111111", selection: { pages: [2, 4] } }, { attachmentId: "att_22222222" }]
    });
    const kEmptySelection = computeHeavySendApprovalKey({
      engine: "claude",
      items: [{ attachmentId: "att_11111111", selection: {} }, { attachmentId: "att_22222222" }]
    });

    expect(new Set([k1, kOrder, kEngine, kSelection]).size).toBe(4);
    expect(kEmptySelection).toBe(k1);
  });

  it("evaluates token and image warning thresholds strictly above 10,000 and 10", () => {
    const exactTokens = evaluateHeavySend({
      engine: "claude",
      items: [{ attachmentId: "att_11111111" }],
      envelope: {
        blocks: [
          {
            position: 1,
            attachmentId: "att_11111111",
            filename: "a.txt",
            mimeType: "text/plain",
            kind: "text",
            sizeBytes: 100,
            deliveryMode: "inline_text",
            text: "a".repeat(39_000),
            includedBytes: 39_000
          }
        ],
        totalBytes: 39_000,
        inlineBytes: 39_000
      }
    });
    expect(exactTokens.estimatedAddedTokens).toBeLessThanOrEqual(ATTACHMENT_WARN_ADDED_TOKENS);
    expect(exactTokens.required).toBe(false);

    const overTokens = evaluateHeavySend({
      engine: "claude",
      items: [{ attachmentId: "att_11111111" }],
      envelope: {
        blocks: [
          {
            position: 1,
            attachmentId: "att_11111111",
            filename: "big.txt",
            mimeType: "text/plain",
            kind: "text",
            sizeBytes: 44_000,
            deliveryMode: "inline_text",
            text: "b".repeat(44_000),
            includedBytes: 44_000
          }
        ],
        totalBytes: 44_000,
        inlineBytes: 44_000
      }
    });
    expect(overTokens.estimatedAddedTokens).toBeGreaterThan(ATTACHMENT_WARN_ADDED_TOKENS);
    expect(overTokens.required).toBe(true);
    expect(overTokens.reasons).toEqual(["tokens"]);

    const imgBlock = (i: number) => ({
      position: i + 1,
      attachmentId: `att_img_${i}_000`,
      filename: `p${i}.png`,
      mimeType: "image/png",
      kind: "image" as const,
      sizeBytes: 10,
      deliveryMode: "metadata_only" as const
    });
    const tenImgs = evaluateHeavySend({
      engine: "claude",
      items: Array.from({ length: 10 }, (_, i) => ({ attachmentId: `att_img_${i}_000` })),
      envelope: { blocks: Array.from({ length: 10 }, (_, i) => imgBlock(i)), totalBytes: 100, inlineBytes: 0 }
    });
    expect(tenImgs.required).toBe(false);

    const elevenImgs = evaluateHeavySend({
      engine: "claude",
      items: Array.from({ length: 11 }, (_, i) => ({ attachmentId: `att_img_${i}_000` })),
      envelope: { blocks: Array.from({ length: 11 }, (_, i) => imgBlock(i)), totalBytes: 110, inlineBytes: 0 }
    });
    expect(elevenImgs.required).toBe(true);
    expect(elevenImgs.reasons).toEqual(["images"]);
  });

  it("shows cost estimates only when helpful, flags Grok, and shares one row with cold-thread hints", () => {
    expect(buildAttachmentCostHint(makePreview({ estimatedAddedTokens: ATTACHMENT_HINT_MIN_TOKENS - 1 }))).toBeNull();

    const est = buildAttachmentCostHint(
      makePreview({ estimatedAddedTokens: 2_400 })
    );
    expect(est).toEqual({
      kind: "estimate",
      tone: "neutral",
      text: "~2.4k added tokens (est.)"
    });

    const grok = buildAttachmentCostHint(
      makePreview({ supported: false, unsupportedReason: "Grok cannot receive files." }),
      { engineLabel: "Grok" }
    );
    expect(grok?.kind).toBe("unsupported");
    expect(grok?.tone).toBe("attention");

    const html = renderToStaticMarkup(
      createElement(SendHintBar, {
        cold: { key: "k", text: "Cold since 12:00. Sending makes Claude read about 140k tokens again." },
        working: false,
        onFresh: () => undefined,
        onDismissCold: () => undefined,
        attachmentHint: est,
        onReviewAttachments: () => undefined
      })
    );
    expect((html.match(/data-send-hint-bar/g) ?? []).length).toBe(1);
    expect(html).toContain("data-cold-hint");
    expect(html).toContain("data-attachment-cost-hint");
    expect(html).toContain("~2.4k added tokens (est.)");
  });

  it("stops mobile batches over 25 MB before the first upload byte leaves the device", () => {
    const initSpy = vi.fn(async () => {
      throw new Error("should not upload before confirmation");
    });
    const api: AttachmentUploadApi = {
      initAttachmentUpload: initSpy as unknown as AttachmentUploadApi["initAttachmentUpload"],
      fetchAttachmentUploadStatus: vi.fn() as unknown as AttachmentUploadApi["fetchAttachmentUploadStatus"],
      uploadAttachmentChunk: vi.fn() as unknown as AttachmentUploadApi["uploadAttachmentChunk"],
      completeAttachmentUpload: vi.fn() as unknown as AttachmentUploadApi["completeAttachmentUpload"],
      abortAttachmentUpload: vi.fn() as unknown as AttachmentUploadApi["abortAttachmentUpload"]
    };

    let strip: AttachmentStripState = createEmptyStripState();
    let pendingConfirm: MobileUploadConfirmRequest | null = null;
    let mobile = true;

    const mgr = createAttachmentUploadManager({
      api,
      host: {
        getItems: () => strip.tiles.map((t) => t.item),
        updateStrip: (_key, apply) => {
          strip = apply(strip).state;
        },
        onDraftChanged: () => undefined,
        onNotice: () => undefined,
        isMobileUpload: () => mobile,
        requestMobileUploadConfirm: (req) => {
          pendingConfirm = req;
        }
      }
    });

    // Batch of two 13 MB files = 26 MB > 25 MB triggers mobile stop with 0 uploads and 0 tiles.
    const batch = [sizedFile("part1.bin", 13 * 1024 * 1024), sizedFile("part2.bin", 13 * 1024 * 1024)];
    const accepted = mgr.enqueueFiles({
      targetKey: "t1",
      scope: { workspaceId: "ws_1", threadId: "t1" },
      files: batch,
      source: "files"
    });
    expect(accepted).toEqual([]);
    expect(initSpy).not.toHaveBeenCalled();
    expect(strip.tiles).toHaveLength(0);
    expect(pendingConfirm).not.toBeNull();
    expect(pendingConfirm!.totalBytes).toBe(26 * 1024 * 1024);

    // Cancel leaves zero tiles and zero upload requests.
    pendingConfirm!.cancel();
    expect(initSpy).not.toHaveBeenCalled();
    expect(strip.tiles).toHaveLength(0);

    // Exact 25 MB proceeds directly without mobile confirmation.
    pendingConfirm = null;
    mgr.enqueueFiles({
      targetKey: "t1",
      scope: { workspaceId: "ws_1", threadId: "t1" },
      files: [sizedFile("exact25.bin", ATTACHMENT_WARN_MOBILE_BYTES)],
      source: "paste"
    });
    expect(pendingConfirm).toBeNull();
    expect(strip.tiles).toHaveLength(1);
    expect(initSpy).toHaveBeenCalledTimes(1);

    // Desktop (mobile = false) skips the 25 MB mobile stop.
    mobile = false;
    mgr.enqueueFiles({
      targetKey: "t1",
      scope: { workspaceId: "ws_1", threadId: "t1" },
      files: [sizedFile("desktop30.bin", 30 * 1024 * 1024)],
      source: "files"
    });
    expect(pendingConfirm).toBeNull();
    expect(initSpy).toHaveBeenCalledTimes(2);
    mgr.dispose();
  });

  it("extracts 409 heavy-send payloads and validates approval keys cleanly", () => {
    const preview = makePreview({
      heavy: {
        required: true,
        reasons: ["tokens"],
        approvalKey: "v1:claude:att_12345678",
        estimatedAddedTokens: 12_000,
        imageCount: 0,
        tokenThreshold: ATTACHMENT_WARN_ADDED_TOKENS,
        imageThreshold: ATTACHMENT_WARN_IMAGE_COUNT
      }
    });
    expect(isHeavySendApprovalValid(null, preview)).toBe(false);
    expect(isHeavySendApprovalValid("v1:codex:att_12345678", preview)).toBe(false);
    expect(isHeavySendApprovalValid("v1:claude:att_12345678", preview)).toBe(true);
    expect(
      extractHeavySendError({
        code: "heavy_send_confirmation_required",
        engine: "codex",
        heavy: preview.heavy
      })
    ).toEqual({ engine: "codex", heavy: preview.heavy });
    expect(extractHeavySendError({ code: "other_error" })).toBeNull();
  });
});
