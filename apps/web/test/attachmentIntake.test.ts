import type { AttachmentUploadRecord } from "@luka-ai-hub/core/attachments";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api.ts";
import {
  classifyClipboardPaste,
  decodeBase64ToFile,
  insertTextAtSelection,
  isPermissionDeniedError,
  isPickerCancelError,
  normalizeIntakeFile,
  unavailableSourceMessage,
  validateIntakeBatch,
  type ClipboardDataLike
} from "../src/utils/attachmentIntake.ts";
import { createEmptyStripState, type AttachmentStripState } from "../src/utils/attachmentTileStrip.ts";
import {
  createAttachmentUploadManager,
  type AttachmentUploadApi
} from "../src/utils/attachmentUploader.ts";
import { emptyDraftOrigin, notePaste, turnProvenance } from "../src/utils/turnProvenance.ts";

function makeClipboard(opts: {
  plain?: string;
  html?: string;
  uriList?: string;
  types?: string[];
  files?: File[];
  items?: Array<{ kind: string; type?: string; file: File | null }>;
}): ClipboardDataLike {
  const map: Record<string, string> = {
    "text/plain": opts.plain ?? "",
    text: opts.plain ?? "",
    "text/html": opts.html ?? "",
    "text/uri-list": opts.uriList ?? ""
  };
  return {
    types: opts.types ?? [],
    files: opts.files ?? [],
    items: opts.items?.map((i) => ({
      kind: i.kind,
      type: i.type,
      getAsFile: () => i.file
    })),
    getData: (fmt) => map[fmt] ?? ""
  };
}

function makeUploadRecord(overrides: Partial<AttachmentUploadRecord> = {}): AttachmentUploadRecord {
  const now = new Date().toISOString();
  return {
    id: overrides.id ?? "upl_test1234",
    attachmentId: overrides.attachmentId ?? "att_test1234",
    workspaceId: overrides.workspaceId ?? "ws_1",
    threadId: overrides.threadId ?? null,
    clientUploadKey: overrides.clientUploadKey ?? "ck_1",
    filename: overrides.filename ?? "file.txt",
    declaredMime: overrides.declaredMime ?? "text/plain",
    expectedBytes: overrides.expectedBytes ?? 5,
    reservedBytes: overrides.reservedBytes ?? 5,
    receivedBytes: overrides.receivedBytes ?? 0,
    expectedSha256: null,
    chunkSize: overrides.chunkSize ?? 1024,
    state: overrides.state ?? "uploading",
    createdAt: now,
    updatedAt: now,
    expiresAt: now
  };
}

describe("attachment intake & clipboard paste (PR 6)", () => {
  it("treats ordinary text, code blocks, and plain filenames as text_only (never false missing-bytes)", () => {
    const plainFilename = makeClipboard({
      plain: "architecture-spec.pdf",
      types: ["text/plain"]
    });
    expect(classifyClipboardPaste(plainFilename)).toEqual({ kind: "text_only" });

    const codeBlock = Array.from({ length: 12 }, (_, i) => `const line${i} = "/tmp/file_${i}.ts";`).join("\n");
    const codePaste = makeClipboard({
      plain: codeBlock,
      types: ["text/plain", "text/html"]
    });
    expect(classifyClipboardPaste(codePaste)).toEqual({ kind: "text_only" });
    expect(turnProvenance(notePaste(emptyDraftOrigin(), codeBlock))).toBe("third_party");
  });

  it("prefers file bytes over duplicate Finder filenames/HTML and preserves mixed prose + caret + provenance", () => {
    const img = new File([new Uint8Array([137, 80, 78, 71])], "diagram.png", { type: "image/png" });
    const finderPaste = makeClipboard({
      plain: "/Users/luka/Desktop/diagram.png",
      html: '<img src="file:///Users/luka/Desktop/diagram.png" />',
      types: ["Files", "text/plain", "text/html"],
      files: [img],
      items: [
        { kind: "file", type: "image/png", file: img },
        { kind: "file", type: "image/png", file: img }
      ]
    });
    const res1 = classifyClipboardPaste(finderPaste);
    expect(res1.kind).toBe("files");
    if (res1.kind === "files") {
      expect(res1.files).toHaveLength(1);
      expect(res1.accompanyingText).toBeNull();
      expect(res1.hadDuplicateText).toBe(true);
    }

    const mixedPaste = makeClipboard({
      plain: "stack trace line 42",
      files: [img]
    });
    const res2 = classifyClipboardPaste(mixedPaste);
    expect(res2.kind).toBe("files");
    if (res2.kind === "files") {
      expect(res2.accompanyingText).toBe("stack trace line 42");
      expect(res2.hadDuplicateText).toBe(false);
      const edited = insertTextAtSelection("See () please", res2.accompanyingText!, 5, 5);
      expect(edited.text).toBe("See (stack trace line 42) please");
      expect(edited.caret).toBe(5 + "stack trace line 42".length);
      expect(turnProvenance(notePaste(emptyDraftOrigin(), res2.accompanyingText!))).toBe("owner_text");
    }
  });

  it("detects missing_bytes only on explicit file-clipboard signals and preserves text", () => {
    const nullItem = makeClipboard({
      plain: "pasted caption",
      items: [{ kind: "file", type: "image/png", file: null }]
    });
    expect(classifyClipboardPaste(nullItem)).toEqual({
      kind: "missing_bytes",
      preservedText: "pasted caption",
      reason: "null_file_item"
    });

    const filesTypeOnly = makeClipboard({
      plain: "kept note",
      types: ["Files", "text/plain"]
    });
    expect(classifyClipboardPaste(filesTypeOnly)).toEqual({
      kind: "missing_bytes",
      preservedText: "kept note",
      reason: "files_type_only"
    });

    const fakeUrlHtml = makeClipboard({
      plain: "",
      html: '<img src="webkit-fake-url://abc-123/image.tiff">',
      types: ["text/html"]
    });
    expect(classifyClipboardPaste(fakeUrlHtml)).toEqual({
      kind: "missing_bytes",
      preservedText: "",
      reason: "html_file_ref"
    });

    const fileUriList = makeClipboard({
      plain: "",
      uriList: "file:///Users/luka/Notes/report.pdf\n",
      types: ["text/uri-list"]
    });
    expect(classifyClipboardPaste(fileUriList)).toEqual({
      kind: "missing_bytes",
      preservedText: "",
      reason: "uri_list_file_ref"
    });
  });

  it("normalizes unnamed clipboard images and enforces video, size, count, and message batch limits in order", () => {
    const unnamed = new File([new Uint8Array([1, 2, 3])], "", { type: "image/png" });
    expect(normalizeIntakeFile(unnamed)).toMatchObject({
      filename: "pasted-image.png",
      mimeType: "image/png",
      sizeBytes: 3
    });

    const ok1 = new File([new Uint8Array([1, 2])], "a.ts", { type: "" });
    const vid = new File([new Uint8Array([1, 2])], "clip.MOV", { type: "video/quicktime" });
    const empty = new File([], "empty.txt", { type: "text/plain" });
    const ok2 = new File([new Uint8Array([3, 4])], "b.md", { type: "text/markdown" });
    const fakeTooBig = { name: "huge.bin", size: 55 * 1024 * 1024, type: "application/octet-stream" } as File;

    const existing = Array.from({ length: 19 }, (_, idx) => ({ sizeBytes: 1024 + idx }));
    const res = validateIntakeBatch([ok1, vid, empty, fakeTooBig, ok2], existing, { source: "paste" });
    expect(res.accepted.map((a) => a.filename)).toEqual(["a.ts"]);
    expect(res.accepted[0]?.mimeType).toBe("text/typescript");
    expect(res.rejected.map((r) => [r.filename, r.code])).toEqual([
      ["clip.MOV", "video_rejected"],
      ["empty.txt", "empty_file"],
      ["huge.bin", "file_too_large"],
      ["b.md", "too_many_files"]
    ]);
    expect(res.summaryMessage).toContain("4 files skipped");
  });

  it("creates placeholders synchronously, uploads chunks with resumable pause/retry, handles safety/507/needs_reselect", async () => {
    let strip: AttachmentStripState = createEmptyStripState();
    let draftChanges = 0;
    const notices: Array<{ msg: string; tone?: string }> = [];
    const scheduled: Array<() => void> = [];
    const scheduleFrame = {
      request: (cb: () => void) => {
        scheduled.push(cb);
        return scheduled.length;
      },
      cancel: () => undefined
    };

    const bigBytes = new Uint8Array(2500).fill(65);
    let failSecondChunkOnce = true;
    let receivedOnServer = 0;
    const abortedIds: string[] = [];

    const api: AttachmentUploadApi = {
      initAttachmentUpload: vi.fn(async (input) => ({
        upload: makeUploadRecord({
          id: "upl_resume123",
          attachmentId: "att_resume123",
          filename: input.filename,
          declaredMime: input.mimeType ?? "text/plain",
          expectedBytes: input.expectedBytes,
          receivedBytes: 0,
          chunkSize: 1024
        }),
        quota: {
          usedBytes: input.expectedBytes,
          originalBytes: input.expectedBytes,
          derivedBytes: 0,
          partialUploadBytes: input.expectedBytes,
          warnBytes: 8e9,
          hardCapBytes: 10e9,
          warning: false,
          paused: false,
          byWorkspace: []
        },
        idempotent: false
      })),
      fetchAttachmentUploadStatus: vi.fn(async (id) => ({
        upload: makeUploadRecord({
          id,
          attachmentId: "att_resume123",
          filename: "notes.txt",
          declaredMime: "text/plain",
          expectedBytes: 2500,
          receivedBytes: receivedOnServer,
          chunkSize: 1024,
          state: "uploading"
        })
      })),
      uploadAttachmentChunk: vi.fn(async ({ uploadId, offset, chunk }) => {
        if (failSecondChunkOnce && offset >= 1024) {
          failSecondChunkOnce = false;
          throw new Error("Network drop");
        }
        receivedOnServer = offset + chunk.byteLength;
        return {
          upload: makeUploadRecord({
            id: uploadId,
            expectedBytes: 2500,
            receivedBytes: receivedOnServer,
            chunkSize: 1024
          })
        };
      }),
      completeAttachmentUpload: vi.fn(async ({ uploadId }) => ({
        attachment: {
          id: "att_resume123",
          workspaceId: "ws_1",
          threadId: null,
          filename: "notes.txt",
          declaredMime: "text/plain",
          detectedMime: "text/plain",
          sizeBytes: 2500,
          derivedBytes: 0,
          sha256: "a".repeat(64),
          status: "quarantined",
          safetyStatus: "warning",
          parentAttachmentId: null,
          createdAt: "2026-12-13T00:00:00Z",
          updatedAt: "2026-12-13T00:00:00Z",
          finalizedAt: "2026-12-13T00:00:00Z"
        },
        safetyReport: {
          scannedAt: "2026-12-13T00:00:00Z",
          detectedMime: "text/plain",
          detectedKind: "text",
          declaredMime: "text/plain",
          extensionMismatch: false,
          status: "warning",
          findings: [
            {
              kind: "uncertain_high_entropy",
              severity: "warn",
              title: "High-entropy string",
              detail: "Check line 1 before sending"
            }
          ],
          blindSpots: [],
          canRedact: false,
          canApproveWarning: true,
          redactedAttachmentId: null,
          reviewerDecision: null,
          reviewedAt: null
        },
        upload: makeUploadRecord({ id: uploadId, state: "completed", receivedBytes: 2500 }),
        quota: {
          usedBytes: 2500,
          originalBytes: 2500,
          derivedBytes: 0,
          partialUploadBytes: 0,
          warnBytes: 8e9,
          hardCapBytes: 10e9,
          warning: false,
          paused: false,
          byWorkspace: []
        },
        idempotent: false
      })),
      abortAttachmentUpload: vi.fn(async (id) => {
        abortedIds.push(id);
        return { upload: makeUploadRecord({ id, state: "aborted" }) };
      })
    };

    const manager = createAttachmentUploadManager({
      api,
      scheduleFrame,
      host: {
        getItems: () => strip.tiles.map((t) => t.item),
        updateStrip: (_key, apply) => {
          strip = apply(strip).state;
        },
        onDraftChanged: () => {
          draftChanges += 1;
        },
        onNotice: (msg, tone) => notices.push({ msg, tone })
      }
    });

    const f = new File([bigBytes], "notes.txt", { type: "text/plain" });
    manager.enqueueFiles({
      targetKey: "ws_1:__hub__",
      scope: { workspaceId: "ws_1" },
      files: [f],
      source: "files"
    });

    // Synchronous placeholder appears immediately before async network finishes
    expect(strip.tiles).toHaveLength(1);
    expect(strip.tiles[0]?.item.filename).toBe("notes.txt");
    expect(strip.tiles[0]?.item.state).toBe("uploading");

    // Wait for first attempt to pause after network drop on chunk 2
    await new Promise((r) => setTimeout(r, 30));
    expect(strip.tiles[0]?.item.state).toBe("paused");
    expect(strip.tiles[0]?.item.uploadId).toBe("upl_resume123");
    expect(manager.hasLocalFile(strip.tiles[0]!.item.clientItemId)).toBe(true);

    // Retry resumes from server receivedBytes (1024) without re-initializing upload
    const retryRes = manager.retry(strip.tiles[0]!.item.clientItemId);
    expect(retryRes).toEqual({ mode: "resumed" });
    await new Promise((r) => setTimeout(r, 30));
    for (const cb of scheduled) cb();

    expect(api.initAttachmentUpload).toHaveBeenCalledTimes(1);
    expect(api.fetchAttachmentUploadStatus).toHaveBeenCalledTimes(1);
    expect(strip.tiles[0]?.item.state).toBe("quarantined");
    expect(strip.tiles[0]?.item.attachmentId).toBe("att_resume123");
    expect(strip.tiles[0]?.item.acknowledgedBytes).toBe(2500);
    expect(strip.tiles[0]?.item.statusNote).toContain("High-entropy string");
    expect(draftChanges).toBe(1);

    // Unknown item ID or lost handle triggers needs_reselect cleanly
    expect(manager.retry("missing_id")).toEqual({ mode: "needs_reselect" });

    // Reselect replaces tile and handles 507 storage cap & 415 block errors cleanly
    vi.mocked(api.initAttachmentUpload).mockRejectedValueOnce(
      new ApiError(507, "Quota exceeded", { code: "storage_limit_exceeded" })
    );
    const replacement = new File([new Uint8Array([1, 2, 3])], "retry.txt", { type: "text/plain" });
    expect(
      manager.reselectFile({
        clientItemId: strip.tiles[0]!.item.clientItemId,
        targetKey: "ws_1:__hub__",
        scope: { workspaceId: "ws_1" },
        file: replacement
      })
    ).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(strip.tiles[0]?.item.state).toBe("error");
    expect(strip.tiles[0]?.errorMessage).toContain("10 GB");
    expect(notices.at(-1)?.msg).toContain("10 GB");

    manager.dispose();
    expect(abortedIds).toEqual([]);
  });

  it("skips abortAttachmentUpload when removing a completed tile and rotates clientUploadKey on cancel + retry", async () => {
    let strip: AttachmentStripState = createEmptyStripState();
    const abortedIds: string[] = [];
    const seenKeys: string[] = [];
    let allowChunkResolve: (() => void) | null = null;
    let initSeq = 0;

    const api: AttachmentUploadApi = {
      initAttachmentUpload: vi.fn(async (input) => {
        initSeq += 1;
        if (input.clientUploadKey) seenKeys.push(input.clientUploadKey);
        return {
          upload: makeUploadRecord({
            id: `upl_life_${initSeq}`,
            attachmentId: `att_life_${initSeq}`,
            filename: input.filename,
            declaredMime: input.mimeType ?? "text/plain",
            expectedBytes: input.expectedBytes,
            receivedBytes: 0,
            chunkSize: 1024
          }),
          quota: {
            usedBytes: input.expectedBytes,
            originalBytes: input.expectedBytes,
            derivedBytes: 0,
            partialUploadBytes: input.expectedBytes,
            warnBytes: 8e9,
            hardCapBytes: 10e9,
            warning: false,
            paused: false,
            byWorkspace: []
          },
          idempotent: false
        };
      }),
      fetchAttachmentUploadStatus: vi.fn(async (id) => ({
        upload: makeUploadRecord({ id, state: "uploading" })
      })),
      uploadAttachmentChunk: vi.fn(async ({ uploadId, offset, chunk }) => {
        if (uploadId === "upl_life_2" && initSeq === 2) {
          await new Promise<void>((resolve) => {
            allowChunkResolve = resolve;
          });
        }
        return {
          upload: makeUploadRecord({
            id: uploadId,
            receivedBytes: offset + chunk.byteLength,
            chunkSize: 1024
          })
        };
      }),
      completeAttachmentUpload: vi.fn(async ({ uploadId }) => ({
        attachment: {
          id: uploadId === "upl_life_1" ? "att_life_1" : "att_life_3",
          workspaceId: "ws_1",
          threadId: null,
          filename: "done.txt",
          declaredMime: "text/plain",
          detectedMime: "text/plain",
          sizeBytes: 5,
          derivedBytes: 0,
          sha256: "b".repeat(64),
          status: "ready",
          safetyStatus: "clean",
          parentAttachmentId: null,
          createdAt: "2026-12-13T00:00:00Z",
          updatedAt: "2026-12-13T00:00:00Z",
          finalizedAt: "2026-12-13T00:00:00Z"
        },
        safetyReport: null,
        upload: makeUploadRecord({ id: uploadId, state: "completed", receivedBytes: 5 }),
        quota: {
          usedBytes: 5,
          originalBytes: 5,
          derivedBytes: 0,
          partialUploadBytes: 0,
          warnBytes: 8e9,
          hardCapBytes: 10e9,
          warning: false,
          paused: false,
          byWorkspace: []
        },
        idempotent: false
      })),
      abortAttachmentUpload: vi.fn(async (id) => {
        abortedIds.push(id);
        return { upload: makeUploadRecord({ id, state: "aborted" }) };
      })
    };

    const manager = createAttachmentUploadManager({
      api,
      host: {
        getItems: () => strip.tiles.map((t) => t.item),
        updateStrip: (_key, apply) => {
          strip = apply(strip).state;
        },
        onDraftChanged: () => undefined,
        onNotice: () => undefined
      }
    });

    const f1 = new File([new Uint8Array([1, 2, 3, 4, 5])], "done.txt", { type: "text/plain" });
    manager.enqueueFiles({
      targetKey: "ws_1:__hub__",
      scope: { workspaceId: "ws_1" },
      files: [f1],
      source: "files"
    });
    await new Promise((r) => setTimeout(r, 25));
    expect(strip.tiles[0]?.item.state).toBe("ready");

    // Removing an already-completed tile must NOT call abortAttachmentUpload
    manager.remove(strip.tiles[0]!.item.clientItemId);
    expect(abortedIds).toEqual([]);

    // Enqueue a second file, cancel mid-chunk, and confirm abort + rotated clientUploadKey on retry
    const f2 = new File([new Uint8Array([9, 8, 7, 6, 5])], "cancel-me.txt", { type: "text/plain" });
    manager.enqueueFiles({
      targetKey: "ws_1:__hub__",
      scope: { workspaceId: "ws_1" },
      files: [f2],
      source: "files"
    });
    await new Promise((r) => setTimeout(r, 20));
    const itemId = strip.tiles[1]!.item.clientItemId;
    expect(strip.tiles[1]?.item.uploadId).toBe("upl_life_2");

    manager.cancel(itemId);
    allowChunkResolve?.();
    await new Promise((r) => setTimeout(r, 10));
    expect(abortedIds).toEqual(["upl_life_2"]);

    expect(manager.retry(itemId)).toEqual({ mode: "resumed" });
    await new Promise((r) => setTimeout(r, 25));
    expect(seenKeys).toHaveLength(3);
    expect(seenKeys[2]).not.toBe(seenKeys[1]);
    expect(strip.tiles[1]?.item.state).toBe("ready");

    manager.dispose();
  });

  it("handles native base64 decode, picker cancel vs camera denied messages", () => {
    const file = decodeBase64ToFile({
      filename: "camera-shot.jpg",
      mimeType: "image/jpeg",
      dataBase64: "data:image/jpeg;base64,/9j/4AAQ"
    });
    expect(file?.name).toBe("camera-shot.jpg");
    expect(file?.type).toBe("image/jpeg");
    expect(file?.size).toBe(6);

    expect(decodeBase64ToFile({ filename: "bad.png", dataBase64: "" })).toBeNull();
    expect(isPickerCancelError({ name: "AbortError" })).toBe(true);
    expect(isPermissionDeniedError({ name: "NotAllowedError" })).toBe(true);
    expect(unavailableSourceMessage("camera", "cancelled")).toBeNull();
    expect(unavailableSourceMessage("camera", "denied")).toContain("Camera permission is off");
    expect(unavailableSourceMessage("files", "missing_bytes")).toContain("Files or Photos");
  });
});
