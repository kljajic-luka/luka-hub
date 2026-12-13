import { describe, expect, it, vi } from "vitest";
import type { AttachmentDraftRecord } from "@luka-ai-hub/core/attachments";
import {
  ApiError,
  AttachmentDraftAlreadySentError,
  AttachmentDraftConflictError
} from "../src/api.ts";
import {
  ATTACHMENT_DRAFT_OUTBOX_KEY,
  flushTarget,
  getOrCreatePreThreadKey,
  getOutboxEntry,
  importLegacyWebDraft,
  peekPreThreadKey,
  promotePreThread,
  queueDraftSave,
  removeOutboxEntryIfMatching,
  resetPreThreadKey,
  sanitizeItemForOutbox,
  type AttachmentDraftSyncClient,
  type DraftSyncStorage
} from "../src/utils/attachmentDraftSync.ts";

class MemoryStorage implements DraftSyncStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

function makeDraftRecord(overrides: Partial<AttachmentDraftRecord> = {}): AttachmentDraftRecord {
  const now = new Date().toISOString();
  return {
    id: overrides.id ?? "drf_test1234",
    workspaceId: overrides.workspaceId ?? "ws_1",
    threadId: overrides.threadId ?? null,
    preThreadKey: overrides.preThreadKey ?? null,
    revision: overrides.revision ?? 1,
    text: overrides.text ?? "",
    items: overrides.items ?? [],
    updatedByDevice: overrides.updatedByDevice ?? "dev_1",
    clearedAtRevision: overrides.clearedAtRevision ?? null,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now
  };
}

function makeMockClient(overrides: Partial<AttachmentDraftSyncClient> = {}): AttachmentDraftSyncClient {
  return {
    fetchAttachmentDraft: vi.fn(async () => ({ draft: makeDraftRecord(), conflicts: [] })),
    saveAttachmentDraft: vi.fn(async (input) => ({
      draft: makeDraftRecord({
        workspaceId: input.target.workspaceId,
        threadId: input.target.threadId ?? null,
        preThreadKey: input.target.preThreadKey ?? null,
        revision: input.baseRevision + 1,
        text: input.text,
        items: input.items
      }),
      conflicts: []
    })),
    importLegacyAttachmentDraft: vi.fn(async (input) => ({
      outcome: "imported",
      draft: makeDraftRecord({
        workspaceId: input.target.workspaceId,
        threadId: input.target.threadId ?? null,
        preThreadKey: input.target.preThreadKey ?? null,
        revision: 1,
        text: input.text
      }),
      conflict: null,
      conflicts: []
    })),
    promotePreThreadAttachmentDraft: vi.fn(async (input) => ({
      promoted: true,
      draft: makeDraftRecord({
        workspaceId: input.workspaceId,
        threadId: input.threadId,
        preThreadKey: null,
        revision: 1
      }),
      conflicts: []
    })),
    resolveAttachmentDraftConflict: vi.fn(),
    clearAttachmentDraft: vi.fn(),
    ...overrides
  };
}

describe("web attachment draft sync & outbox (PR 4)", () => {
  it("isolates preThreadKey per workspace and rotates cleanly on reset", () => {
    const storage = new MemoryStorage();
    expect(peekPreThreadKey("ws_1", storage)).toBeNull();

    const k1 = getOrCreatePreThreadKey("ws_1", storage);
    const k2 = getOrCreatePreThreadKey("ws_2", storage);
    expect(k1).toMatch(/^ptk_/);
    expect(k2).toMatch(/^ptk_/);
    expect(k1).not.toBe(k2);
    expect(getOrCreatePreThreadKey("ws_1", storage)).toBe(k1);

    const k1Rotated = resetPreThreadKey("ws_1", storage);
    expect(k1Rotated).not.toBe(k1);
    expect(peekPreThreadKey("ws_1", storage)).toBe(k1Rotated);
    expect(peekPreThreadKey("ws_2", storage)).toBe(k2);
  });

  it("strips raw bytes, ObjectURLs, data URLs, and unknown selection fields from outbox metadata", () => {
    const storage = new MemoryStorage();
    const dirtyItem = {
      clientItemId: "itm_1",
      attachmentId: null,
      uploadId: null,
      filename: "../../secret-dir/photo.png",
      mimeType: "IMAGE/PNG; charset=utf-8",
      sizeBytes: 1234,
      acknowledgedBytes: 9999,
      state: "pending_local",
      destination: "agent_only",
      workspaceRelPath: "data:image/png;base64,AAAA",
      statusNote: "blob:https://hub.local/abc-123",
      dataUrl: "data:image/png;base64,BBBB",
      objectUrl: "blob:https://hub.local/def-456",
      bytes: new Uint8Array([1, 2, 3]),
      extractedText: "sensitive extracted text",
      selection: {
        pages: [2, 2, 4, -1, 0],
        pageRange: " 2,4 ",
        resizePreset: "balanced",
        mode: "ocr",
        secretRawPrompt: "do not persist",
        rawBytes: [1, 2, 3]
      }
    };

    const sanitized = sanitizeItemForOutbox(dirtyItem);
    expect(sanitized.filename).toBe("photo.png");
    expect(sanitized.mimeType).toBe("image/png");
    expect(sanitized.acknowledgedBytes).toBe(1234);
    expect(sanitized.workspaceRelPath).toBeNull();
    expect(sanitized.statusNote).toBeNull();
    expect(sanitized.selection).toEqual({
      pages: [2, 4],
      pageRange: "2,4",
      resizePreset: "balanced",
      mode: "ocr"
    });
    expect("dataUrl" in sanitized).toBe(false);
    expect("objectUrl" in sanitized).toBe(false);
    expect("bytes" in sanitized).toBe(false);
    expect("extractedText" in sanitized).toBe(false);

    queueDraftSave(
      { workspaceId: "ws_1", threadId: "t_1" },
      { baseRevision: 0, text: "hello", items: [dirtyItem] },
      storage
    );
    const rawStored = storage.getItem(ATTACHMENT_DRAFT_OUTBOX_KEY) ?? "";
    expect(rawStored).not.toContain("BBBB");
    expect(rawStored).not.toContain("blob:");
    expect(rawStored).not.toContain("sensitive extracted text");
    expect(rawStored).not.toContain("secretRawPrompt");
  });

  it("preserves concurrent edits typed during an in-flight flush and advances baseRevision safely", async () => {
    const storage = new MemoryStorage();
    const target = { workspaceId: "ws_1", threadId: "t_1" };

    const firstEntry = queueDraftSave(
      target,
      { baseRevision: 0, text: "First typed", items: [] },
      storage
    );

    let releaseSave!: () => void;
    const saveGate = new Promise<void>((r) => {
      releaseSave = r;
    });

    const client = makeMockClient({
      saveAttachmentDraft: vi.fn(async (input) => {
        if (input.text === "First typed") {
          await saveGate;
        }
        return {
          draft: makeDraftRecord({
            workspaceId: "ws_1",
            threadId: "t_1",
            revision: input.baseRevision + 1,
            text: input.text,
            items: input.items
          }),
          conflicts: []
        };
      })
    });

    const flush1Promise = flushTarget(target, client, storage);

    // Concurrent edit arrives while flush1 is in flight
    const secondEntry = queueDraftSave(
      target,
      { baseRevision: 0, text: "First typed + second edit", items: [] },
      storage
    );
    expect(secondEntry.editToken).toBeGreaterThan(firstEntry.editToken);
    expect(removeOutboxEntryIfMatching(target, firstEntry.queuedAt, firstEntry.editToken, storage)).toBe(false);

    releaseSave();
    const flush1 = await flush1Promise;
    expect(flush1.status).toBe("synced");
    if (flush1.status === "synced") {
      expect(flush1.hadConcurrentEdit).toBe(true);
    }

    // Second edit is STILL in outbox with updated baseRevision=1 so next flush succeeds cleanly
    const remaining = getOutboxEntry(target, storage);
    expect(remaining).not.toBeNull();
    expect(remaining?.text).toBe("First typed + second edit");
    expect(remaining?.baseRevision).toBe(1);

    const flush2 = await flushTarget(target, client, storage);
    expect(flush2.status).toBe("synced");
    if (flush2.status === "synced") {
      expect(flush2.draft.revision).toBe(2);
      expect(flush2.draft.text).toBe("First typed + second edit");
    }
    expect(getOutboxEntry(target, storage)).toBeNull();
  });

  it("drops terminal 4xx outbox entries as rejected while keeping 429/401/408/5xx/network as deferred", async () => {
    const storage = new MemoryStorage();
    const target = { workspaceId: "ws_1", threadId: "t_1" };

    // Retryable statuses keep entry as deferred
    for (const err of [
      new ApiError(429, "Rate limited"),
      new ApiError(401, "Auth expired"),
      new ApiError(408, "Request timeout"),
      new ApiError(503, "Server restarting"),
      new TypeError("Failed to fetch")
    ]) {
      queueDraftSave(target, { baseRevision: 0, text: "keep me", items: [] }, storage);
      const client = makeMockClient({
        saveAttachmentDraft: vi.fn(async () => {
          throw err;
        })
      });
      const res = await flushTarget(target, client, storage);
      expect(res.status).toBe("deferred");
      expect(getOutboxEntry(target, storage)?.text).toBe("keep me");
    }

    // Terminal 4xx statuses drop entry as rejected
    for (const status of [400, 403, 413, 415]) {
      queueDraftSave(target, { baseRevision: 0, text: "bad payload", items: [] }, storage);
      const client = makeMockClient({
        saveAttachmentDraft: vi.fn(async () => {
          throw new ApiError(status, `Bad (${status})`);
        })
      });
      const res = await flushTarget(target, client, storage);
      expect(res).toMatchObject({ status: "rejected", statusCode: status });
      expect(getOutboxEntry(target, storage)).toBeNull();
    }

    // Conflict and already_sent clear the stale outbox entry and surface structured conflict details
    queueDraftSave(target, { baseRevision: 0, text: "stale", items: [] }, storage);
    const conflictClient = makeMockClient({
      saveAttachmentDraft: vi.fn(async () => {
        throw new AttachmentDraftConflictError(409, "conflict", {
          code: "draft_conflict",
          draft: makeDraftRecord({ revision: 2 }),
          conflict: null,
          conflicts: []
        });
      })
    });
    expect((await flushTarget(target, conflictClient, storage)).status).toBe("conflict");
    expect(getOutboxEntry(target, storage)).toBeNull();

    queueDraftSave(target, { baseRevision: 0, text: "post-send", items: [] }, storage);
    const sentClient = makeMockClient({
      saveAttachmentDraft: vi.fn(async () => {
        throw new AttachmentDraftAlreadySentError(409, "already sent", {
          code: "draft_already_sent",
          draft: makeDraftRecord({ revision: 3, clearedAtRevision: 3 }),
          conflict: null,
          conflicts: []
        });
      })
    });
    expect((await flushTarget(target, sentClient, storage)).status).toBe("already_sent");
    expect(getOutboxEntry(target, storage)).toBeNull();
  });

  it("fails fast in promotePreThread when flush is deferred/rejected and preserves preThreadKey", async () => {
    const storage = new MemoryStorage();
    const ptk = getOrCreatePreThreadKey("ws_1", storage);
    queueDraftSave(
      { workspaceId: "ws_1", preThreadKey: ptk },
      { baseRevision: 0, text: "Offline pre-thread draft", items: [] },
      storage
    );

    const promoteSpy = vi.fn();
    const offlineClient = makeMockClient({
      saveAttachmentDraft: vi.fn(async () => {
        throw new TypeError("Network offline");
      }),
      promotePreThreadAttachmentDraft: promoteSpy
    });

    await expect(promotePreThread("ws_1", "t_new", { client: offlineClient, storage })).rejects.toThrow(
      "Network offline"
    );
    expect(promoteSpy).not.toHaveBeenCalled();
    expect(peekPreThreadKey("ws_1", storage)).toBe(ptk);
    expect(getOutboxEntry({ workspaceId: "ws_1", preThreadKey: ptk }, storage)?.text).toBe(
      "Offline pre-thread draft"
    );

    // Once back online, promotePreThread flushes, promotes, and rotates preThreadKey
    const onlineClient = makeMockClient();
    const promoted = await promotePreThread("ws_1", "t_new", { client: onlineClient, storage });
    expect(promoted?.promoted).toBe(true);
    expect(onlineClient.saveAttachmentDraft).toHaveBeenCalledTimes(1);
    expect(onlineClient.promotePreThreadAttachmentDraft).toHaveBeenCalledTimes(1);
    expect(peekPreThreadKey("ws_1", storage)).not.toBe(ptk);
    expect(getOutboxEntry({ workspaceId: "ws_1", preThreadKey: ptk }, storage)).toBeNull();
  });

  it("non-destructively imports legacy browser drafts without deleting luka-hub-composer-drafts-v1", async () => {
    const storage = new MemoryStorage();
    const legacySnapshot = JSON.stringify({
      __hub__: "Legacy hub prompt",
      t_1: "Legacy thread prompt"
    });
    storage.setItem("luka-hub-composer-drafts-v1", legacySnapshot);

    const client = makeMockClient();
    const res1 = await importLegacyWebDraft(
      { workspaceId: "ws_1", preThreadKey: "ptk_12345678" },
      client,
      storage
    );
    expect(res1?.outcome).toBe("imported");
    expect(client.importLegacyAttachmentDraft).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Legacy hub prompt" })
    );

    const res2 = await importLegacyWebDraft({ workspaceId: "ws_1", threadId: "t_1" }, client, storage);
    expect(res2?.outcome).toBe("imported");
    expect(client.importLegacyAttachmentDraft).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Legacy thread prompt" })
    );

    // Legacy localStorage remains untouched for rollback safety
    expect(storage.getItem("luka-hub-composer-drafts-v1")).toBe(legacySnapshot);
  });

  it("translates HTTP 409 draft_conflict and draft_already_sent payloads into typed errors in api.ts", async () => {
    const { saveAttachmentDraft } = await import("../src/api.ts");
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "Revision mismatch",
            code: "draft_conflict",
            draft: makeDraftRecord({ revision: 2, text: "server" }),
            conflict: null,
            conflicts: []
          }),
          { status: 409, headers: { "content-type": "application/json" } }
        )
      );
      await expect(
        saveAttachmentDraft({
          target: { workspaceId: "ws_1", threadId: "t_1" },
          baseRevision: 1,
          text: "client",
          items: []
        })
      ).rejects.toBeInstanceOf(AttachmentDraftConflictError);

      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "Already sent",
            code: "draft_already_sent",
            draft: makeDraftRecord({ revision: 3, clearedAtRevision: 3 }),
            conflict: null,
            conflicts: []
          }),
          { status: 409, headers: { "content-type": "application/json" } }
        )
      );
      await expect(
        saveAttachmentDraft({
          target: { workspaceId: "ws_1", threadId: "t_1" },
          baseRevision: 1,
          text: "client",
          items: []
        })
      ).rejects.toBeInstanceOf(AttachmentDraftAlreadySentError);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
