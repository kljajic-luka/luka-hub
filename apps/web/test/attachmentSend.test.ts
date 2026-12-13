import type { AttachmentDraftItemState, MessageAttachmentReceipt } from "@luka-ai-hub/core/attachments";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAttachmentContentBlob } from "../src/api.ts";
import type { ThreadMessage } from "../src/types.ts";
import { createEmptyStripState, type AttachmentTileView } from "../src/utils/attachmentTileStrip.ts";
import {
  attachmentSendLabel,
  planAttachmentSend,
  receiptDeliveryLabel,
  receiptPreviewKind,
  RECEIPT_PREVIEW_MAX_BYTES,
  removeSentTiles
} from "../src/utils/attachmentSend.ts";
import { mergeFetchedMessagesWithLive } from "../src/utils/threadSessions.ts";

const tile = (id: string, state: AttachmentDraftItemState = "ready", over: Partial<AttachmentTileView> = {}): AttachmentTileView => ({
  item: {
    clientItemId: id,
    attachmentId: state === "uploading" || state === "pending_local" ? null : `att_${id}`,
    uploadId: null,
    filename: `${id}.txt`,
    mimeType: "text/plain",
    sizeBytes: 3,
    acknowledgedBytes: 3,
    state,
    destination: "agent_only",
    workspaceRelPath: null,
    selection: null
  },
  ...over
});

afterEach(() => vi.unstubAllGlobals());

describe("what Send does with the tiles", () => {
  it("freezes ready and redacted files in order", () => {
    expect(planAttachmentSend([])).toEqual({ status: "none" });
    const plan = planAttachmentSend([tile("b"), tile("a", "redacted")]);
    expect(plan).toMatchObject({
      status: "ready",
      items: [{ attachmentId: "att_b", clientItemId: "b" }, { attachmentId: "att_a", clientItemId: "a" }],
      receipts: [{ position: 1, filename: "b.txt" }, { position: 2, filename: "a.txt" }]
    });
  });

  it.each(["pending_local", "uploading", "paused"] as const)("waits for a %s file and names it", (state) => {
    const plan = planAttachmentSend([tile("a"), tile("slow", state)]);
    expect(plan).toMatchObject({ status: "waiting", message: expect.stringContaining("slow.txt") as string });
  });

  it.each(["blocked", "quarantined", "error", "needs_reselect"] as const)("refuses with a %s file, even while another uploads", (state) => {
    const plan = planAttachmentSend([tile("a", "uploading"), tile("bad", state)]);
    expect(plan).toMatchObject({ status: "blocked", message: expect.stringContaining("bad.txt") as string });
  });

  it("takes out only what was sent, and frees its preview", () => {
    const state = {
      ...createEmptyStripState(),
      tiles: [tile("a", "ready", { previewUrl: "blob:a" }), tile("late", "uploading", { previewUrl: "blob:late" })],
      viewerItemId: "a"
    };
    const res = removeSentTiles(state, new Set(["a"]));
    expect(res.state.tiles.map((t) => t.item.clientItemId)).toEqual(["late"]);
    expect(res.state.viewerItemId).toBeNull();
    expect(res.revokedUrls).toEqual(["blob:a"]);
    expect(removeSentTiles(state, new Set(["x"])).state).toBe(state);
  });
});

describe("receipts", () => {
  const receipt = (over: Partial<MessageAttachmentReceipt> = {}): MessageAttachmentReceipt => ({
    attachmentId: "att_1", position: 1, filename: "a.txt", mimeType: "text/plain", sizeBytes: 3, sha256: "", kind: "text", deliveryMode: "inline_text", ...over
  });

  it("says what reached the agent and previews only what is safe and small", () => {
    expect(receiptDeliveryLabel(receipt())).toBe("Text sent");
    expect(receiptDeliveryLabel(receipt({ truncated: true }))).toBe("First part sent");
    expect(receiptDeliveryLabel(receipt({ deliveryMode: "metadata_only" }))).toBe("Name only");
    expect(receiptPreviewKind(receipt({ kind: "code" }))).toBe("text");
    expect(receiptPreviewKind(receipt({ kind: "image" }))).toBe("image");
    expect(receiptPreviewKind(receipt({ kind: "pdf" }))).toBe("none");
    expect(receiptPreviewKind(receipt({ sizeBytes: RECEIPT_PREVIEW_MAX_BYTES + 1 }))).toBe("none");
    expect(attachmentSendLabel([receipt(), receipt(), receipt()])).toBe("a.txt and 2 more");
    expect(attachmentSendLabel([])).toBe("");
  });

  it("fetches the original with the sign-in in a header, never in the address", async () => {
    vi.stubGlobal("localStorage", { getItem: () => "tok-123" });
    const fetchFn = vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(new Response("abc")));
    vi.stubGlobal("fetch", fetchFn);
    expect(await (await fetchAttachmentContentBlob("att_1", { workspaceId: "ws", threadId: "t" })).text()).toBe("abc");
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("/api/attachments/att_1/content?workspaceId=ws&threadId=t");
    expect(init!.headers).toEqual({ authorization: "Bearer tok-123" });
  });

  it("keeps a second files-only message apart from the first", () => {
    const message = (id: string, attachmentId: string): ThreadMessage => ({
      id, threadId: "t", role: "user", agent: "luka", content: "", createdAt: "2026-12-13T00:00:00Z",
      metadata: { attachments: [receipt({ attachmentId })] }
    });
    const local = message("local-u-2", "att_2");
    const run = {
      threadId: "t", workspaceId: "ws", agent: "claude", runId: null, streamingMessageId: "local-a-2",
      abortController: new AbortController(), startedAt: ""
    };
    const merged = mergeFetchedMessagesWithLive([message("m1", "att_1")], [message("m1", "att_1"), local], run);
    expect(merged.map((m) => m.id)).toEqual(["m1", "local-u-2"]);
    expect(mergeFetchedMessagesWithLive([message("m2", "att_2")], [local], run).map((m) => m.id)).toEqual(["m2"]);
  });
});
