// iPhone audit 18, attachment intake: native picks, the one-row tray, its status line, long
// paste, future-tense labels before Send and grouped sent files (F56, F57, F60, F61, S24).
import type { AttachmentDraftItem, MessageAttachmentReceipt } from "@luka-ai-hub/core/attachments";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AttachmentTileStrip } from "../src/components/composer/AttachmentTileStrip.tsx";
import { SentAttachmentReceipts } from "../src/components/composer/SentAttachmentReceipts.tsx";
import { TrayStatusLine } from "../src/components/composer/TrayStatusLine.tsx";
import { collapsesSentFiles, previewDeliveryLabel, receiptDeliveryLabel, sentFilesSummary } from "../src/utils/attachmentSend.ts";
import {
  addPlaceholderTiles,
  createEmptyStripState,
  removeTile,
  traySummary,
  undoRemoveTile,
  type AttachmentStripState
} from "../src/utils/attachmentTileStrip.ts";
import { createAttachmentUploadManager, type AttachmentUploadApi, type MobileUploadConfirmRequest } from "../src/utils/attachmentUploader.ts";
import { blockingTileLine, pickComposerStatus } from "../src/utils/composerStatus.ts";
import { isLongPaste, longPasteOffer, removePastedSpan, restorePastedSpan } from "../src/utils/longPaste.ts";
import { NATIVE_PICK_URL, postNativeAttachmentPicker } from "../src/utils/nativeComposer.ts";
import { createPickDeduper, readNativePickedFiles } from "../src/utils/nativePick.ts";

function item(over: Partial<AttachmentDraftItem> & { clientItemId: string }): AttachmentDraftItem {
  return {
    attachmentId: null,
    uploadId: null,
    filename: `${over.clientItemId}.png`,
    mimeType: "image/png",
    sizeBytes: 1000,
    acknowledgedBytes: 1000,
    state: "ready",
    destination: "agent_only",
    workspaceRelPath: null,
    selection: null,
    statusNote: null,
    safetyStatus: null,
    sha256: null,
    ...over
  };
}

function strip(items: AttachmentDraftItem[]): AttachmentStripState {
  return addPlaceholderTiles(createEmptyStripState(), items.map((i) => ({ item: i, isPlaceholder: false }))).state;
}

const noop = () => undefined;
const handlers = {
  onRemove: noop, onUndo: noop, onDismissUndo: noop, onReorder: noop, onMoveDelta: noop, onCancel: noop, onRetry: noop,
  onOpenViewer: noop, onCloseViewer: noop, onSelectPages: noop, onSelectSize: noop
};

describe("native picks (F56 A, decision D1)", () => {
  it("asks for the picker with the room left, and only from bridge 3", () => {
    const posted: unknown[] = [];
    const win = { __lukaNativeComposer: 3, webkit: { messageHandlers: { lukaApp: { postMessage: (m: unknown) => posted.push(m) } } } } as unknown as Window;
    expect(postNativeAttachmentPicker("photos", "t1", win, 16)).toBe(true);
    expect(posted).toEqual([{ cmd: "composerAttach", source: "photos", key: "t1", limit: 16 }]);
    (win as unknown as { __lukaNativeComposer: number }).__lukaNativeComposer = 2;
    expect(postNativeAttachmentPicker("photos", "t1", win, 16)).toBe(false);
    expect(posted).toHaveLength(1);
  });

  it("reads only the app's own pick addresses, in picked order, and counts what it could not read", async () => {
    const id = (n: number) => `luka-pick://file/0000000${n}-aaaa-bbbb-cccc-dddddddddddd`;
    const fetched: string[] = [];
    const fake = async (url: string) => {
      fetched.push(url);
      if (url === id(3)) return { ok: false, blob: async () => new Blob([]) };
      return { ok: true, blob: async () => new Blob([url.slice(-1)], { type: "image/png" }) };
    };
    const read = await readNativePickedFiles(
      [
        { filename: "a/../first.png", mimeType: "image/png", url: id(1) },
        { filename: "second.png", mimeType: "image/png", url: id(2) },
        { filename: "gone.png", url: id(3) },
        { filename: "elsewhere.png", url: "https://example.com/x.png" },
        { filename: "file.png", url: "file:///private/var/mobile/x.png" }
      ],
      fake
    );
    expect(read.files.map((f) => f.name)).toEqual(["first.png", "second.png"]);
    expect(read.missing).toBe(3);
    // Never another scheme: a page cannot be made to read a web address or a device path.
    expect(fetched).toEqual([id(1), id(2), id(3)]);
    expect(NATIVE_PICK_URL.test("luka-pick://file/../../etc")).toBe(false);
  });

  it("drops a second answer to the same pick", () => {
    const d = createPickDeduper();
    expect(d.claim("p1")).toBe(true);
    expect(d.claim("p1")).toBe(false);
    expect(d.claim("p2")).toBe(true);
    expect(d.claim(undefined)).toBe(true);
  });

  it("asks once before a large pasted or picked batch, and uploads nothing before the yes or for a refused batch", () => {
    const init = vi.fn(async () => {
      throw new Error("no upload expected");
    });
    const api = {
      initAttachmentUpload: init,
      fetchAttachmentUploadStatus: vi.fn(),
      uploadAttachmentChunk: vi.fn(),
      completeAttachmentUpload: vi.fn(),
      abortAttachmentUpload: vi.fn()
    } as unknown as AttachmentUploadApi;
    let state = createEmptyStripState();
    let asked: MobileUploadConfirmRequest | null = null;
    const notices: string[] = [];
    const mgr = createAttachmentUploadManager({
      api,
      host: {
        getItems: () => state.tiles.map((t) => t.item),
        updateStrip: (_k, apply) => {
          state = apply(state).state;
        },
        onDraftChanged: noop,
        onNotice: (m) => notices.push(m),
        isMobileUpload: () => true,
        requestMobileUploadConfirm: (req) => {
          asked = req;
        }
      }
    });
    const sized = (name: string, bytes: number, type = "image/png") => {
      const f = new File(["x"], name, { type });
      Object.defineProperty(f, "size", { value: bytes });
      return f;
    };
    const scope = { workspaceId: "ws", threadId: "t1" };
    mgr.enqueueFiles({ targetKey: "t1", scope, source: "paste", files: [sized("a.png", 14e6), sized("b.png", 14e6)] });
    expect(asked).not.toBeNull();
    expect(init).not.toHaveBeenCalled();
    expect(state.tiles).toHaveLength(0);
    asked!.cancel();
    expect(init).not.toHaveBeenCalled();

    // Refused before any upload: too large, a video.
    asked = null;
    mgr.enqueueFiles({ targetKey: "t1", scope, source: "files", files: [sized("huge.bin", 51 * 1024 * 1024, "application/octet-stream")] });
    mgr.enqueueFiles({ targetKey: "t1", scope, source: "camera", files: [sized("clip.mov", 1000, "video/quicktime")] });
    expect(init).not.toHaveBeenCalled();
    expect(asked).toBeNull();
    expect(notices).toHaveLength(2);
    // Twenty-one: the twenty-first is refused and said, the limit is unchanged.
    mgr.enqueueFiles({ targetKey: "t1", scope, source: "photos", files: Array.from({ length: 21 }, (_, n) => sized(`p${n}.png`, 10)) });
    expect(state.tiles).toHaveLength(20);
    expect(notices).toHaveLength(3);
    mgr.dispose();
  });
});

describe("the tray's one status line (F57 B, decision D6)", () => {
  it("a blocking warning outranks every calmer line, and exactly one line is returned", () => {
    const all = {
      blocking: "1 file can't be sent",
      longPaste: true,
      picking: "photos" as const,
      upload: { done: 1, total: 3 },
      handoff: { engine: "Codex" },
      cost: { text: "~12k added tokens (est.)", tone: "neutral" as const }
    };
    expect(pickComposerStatus(all)).toEqual({ kind: "blocking", text: "1 file can't be sent", tone: "danger" });
    expect(pickComposerStatus({ ...all, blocking: null })?.kind).toBe("longPaste");
    expect(pickComposerStatus({ ...all, blocking: null, longPaste: false })?.text).toBe("Opening Photos…");
    expect(pickComposerStatus({ upload: { done: 1, total: 3 }, handoff: { engine: "Codex" } })?.text).toBe("Adding 2 of 3");
    expect(pickComposerStatus({ handoff: { engine: "Codex" }, cost: { text: "Send asks once", tone: "attention" } })?.kind).toBe("cost");
    expect(pickComposerStatus({ handoff: { engine: "Codex" }, cost: all.cost })?.kind).toBe("handoff");
    expect(pickComposerStatus({ upload: { done: 3, total: 3 } })).toBeNull();
    expect(pickComposerStatus({})).toBeNull();
    expect(pickComposerStatus(all)).toEqual(pickComposerStatus(all));
  });

  it("names each blocking state without file contents", () => {
    expect(blockingTileLine(["ready", "blocked", "quarantined", "quarantined"])).toBe("1 file can't be sent · 2 files are held for a check");
    expect(blockingTileLine(["ready", "uploading"])).toBeNull();
  });

  it("switching engine is only ever a tap: the hand-off line offers the brief, never a switch", () => {
    const html = renderToStaticMarkup(createElement(TrayStatusLine, {
      status: { kind: "handoff", text: "Next send goes to Codex with a brief", tone: "neutral" },
      undoPaste: false, handoffOpen: false,
      onAttachPaste: noop, onKeepPaste: noop, onUndoPaste: noop, onToggleHandoff: noop
    }));
    expect(html).toContain("Brief");
    expect(html).not.toMatch(/Switch to/);
  });
});

describe("the one-row tray (F60 B, decision D2)", () => {
  const four = strip([
    item({ clientItemId: "a", filename: "one.png" }),
    item({ clientItemId: "b", filename: "two.png" }),
    item({ clientItemId: "c", filename: "notes.pdf", mimeType: "application/pdf" }),
    item({ clientItemId: "d", filename: "log.txt", mimeType: "text/plain" })
  ]);

  it("says how many, shows three thumbnails, and names every file in order for VoiceOver", () => {
    const s = traySummary(four.tiles);
    expect(s).toMatchObject({ count: 4, countLabel: "4 files", more: 1, detail: "2 pictures · 1 PDF · 1 text", attention: false });
    expect(s.thumbs.map((t) => t.item.clientItemId)).toEqual(["a", "b", "c"]);
    expect(s.ariaLabel).toBe("4 files attached, in order: one.png, two.png, notes.pdf, log.txt. 2 pictures · 1 PDF · 1 text. Open the list");
    const adding = strip([item({ clientItemId: "a" }), item({ clientItemId: "b", state: "uploading", acknowledgedBytes: 10 })]);
    expect(traySummary(adding.tiles).detail).toBe("Adding 2 of 2");
  });

  it("on the phone, two or more files render one summary row with no per-file controls", () => {
    const html = renderToStaticMarkup(createElement(AttachmentTileStrip, { state: four, placement: "dock", ...handlers }));
    expect(html).toContain("data-tray-summary");
    expect(html).not.toContain("data-attachment-tile=");
    expect(html).not.toContain("Move one.png");
    expect(html).not.toContain("Remove one.png");
    // The Mac keeps its tiles.
    const card = renderToStaticMarkup(createElement(AttachmentTileStrip, { state: four, placement: "card", ...handlers }));
    expect(card).not.toContain("data-tray-summary");
    expect((card.match(/data-attachment-tile=/g) ?? []).length).toBe(4);
  });

  it("removing one file keeps the others in order, and Undo puts it back where it was", () => {
    const removed = removeTile(four, "b").state;
    expect(removed.tiles.map((t) => t.item.clientItemId)).toEqual(["a", "c", "d"]);
    const back = undoRemoveTile(removed).state;
    expect(back.tiles.map((t) => t.item.clientItemId)).toEqual(["a", "b", "c", "d"]);
  });

  it("puts the status line in the tray, and Undo of a removal takes its place on the phone", () => {
    const line = createElement("div", { "data-attachment-status": "upload" }, "Adding 2 of 4");
    const html = renderToStaticMarkup(createElement(AttachmentTileStrip, { state: four, placement: "dock", statusLine: line, ...handlers }));
    expect(html).toContain('data-attachment-status="upload"');
    const undone = removeTile(four, "a").state;
    const withUndo = renderToStaticMarkup(createElement(AttachmentTileStrip, { state: undone, placement: "dock", statusLine: line, ...handlers }));
    expect(withUndo).toContain("data-attachment-undo");
    expect(withUndo).not.toContain("data-attachment-status");
  });
});

describe("future tense before Send (F60, ADR 0064 §9 addendum)", () => {
  const blocks = [
    { deliveryMode: "inline_text" as const, truncated: false },
    { deliveryMode: "inline_text" as const, truncated: true },
    { deliveryMode: "metadata_only" as const, truncated: false },
    { deliveryMode: "inline_text" as const, truncated: false, document: { pageCount: 9, sentPages: "2, 4-6", omittedPages: "1, 3, 7-9" } },
    { deliveryMode: "inline_text" as const, truncated: false, kind: "image" as const, imageDelivery: "native" as const }
  ];

  it("never says sent or only in the past before anything went", () => {
    for (const block of blocks) {
      const label = previewDeliveryLabel(block as Parameters<typeof previewDeliveryLabel>[0]);
      expect(label).toMatch(/^(Will send|Reading)/);
      expect(label).not.toMatch(/\bsent\b/);
    }
    expect(previewDeliveryLabel(blocks[0] as Parameters<typeof previewDeliveryLabel>[0])).toBe("Will send its text");
    expect(previewDeliveryLabel(blocks[3] as Parameters<typeof previewDeliveryLabel>[0])).toBe("Will send pages 2, 4-6");
    // The receipt keeps its own words.
    expect(receiptDeliveryLabel(blocks[0] as Parameters<typeof receiptDeliveryLabel>[0])).toBe("Text sent");
  });
});

describe("long paste (F61 A, decisions D3, D4)", () => {
  const long = "x".repeat(2000);
  it("offers from 2,000 characters or 25 lines, never for a single link or a replaced selection", () => {
    expect(isLongPaste("y".repeat(1999))).toBe(false);
    expect(isLongPaste(long)).toBe(true);
    expect(isLongPaste(Array(25).fill("l").join("\n"))).toBe(true);
    expect(isLongPaste(Array(24).fill("l").join("\n"))).toBe(false);
    expect(isLongPaste(`https://example.com/${"a".repeat(2100)}`)).toBe(false);
    expect(longPasteOffer("Look: ", `Look: ${long}`)).toEqual({ start: 6, text: long });
    expect(longPasteOffer("ab", "ab c")).toBeNull();
    expect(longPasteOffer("selected words", `selected ${long}`)).toBeNull();
  });

  it("takes out only the pasted words, and only if they are still there; Undo puts them back", () => {
    const draft = `Why? ${long} thanks`;
    const paste = { start: 5, text: long };
    expect(removePastedSpan(draft, paste)).toEqual({ text: "Why?  thanks", start: 5 });
    expect(removePastedSpan(`Edited ${long.slice(1)}`, paste)).toBeNull();
    expect(restorePastedSpan("Why?  thanks", paste)).toBe(draft);
    // He typed in front of it meanwhile: found by its words.
    expect(removePastedSpan(`New. Why? ${long} thanks`, paste)?.text).toBe("New. Why?  thanks");
  });
});

describe("sent files grouped (S24, decision D7)", () => {
  const receipt = (n: number, over: Partial<MessageAttachmentReceipt> = {}) => ({
    attachmentId: `att_${n}`, filename: `f${n}.png`, mimeType: "image/png", sizeBytes: 100, kind: "image",
    deliveryMode: "inline_text", truncated: false, imageDelivery: "native", ...over
  }) as unknown as MessageAttachmentReceipt;

  it("collapses from three, or from two on a narrow phone", () => {
    expect(collapsesSentFiles(2, false)).toBe(false);
    expect(collapsesSentFiles(3, false)).toBe(true);
    expect(collapsesSentFiles(2, true)).toBe(true);
    expect(collapsesSentFiles(1, true)).toBe(false);
  });

  it("names the worst thing that happened to any file", () => {
    const list = [receipt(1), receipt(2), receipt(3, { kind: "pdf", filename: "a.pdf", mimeType: "application/pdf", imageDelivery: undefined }),
      receipt(4, { kind: "text", filename: "b.txt", mimeType: "text/plain", deliveryMode: "metadata_only", imageDelivery: undefined })];
    expect(sentFilesSummary(list, false)).toBe("4 files · 2 pictures, 1 PDF, 1 text · 1 name only");
    expect(sentFilesSummary(list, true)).toBe("4 files · 2 pictures, 1 PDF, 1 text");
    const html = renderToStaticMarkup(createElement(SentAttachmentReceipts, { receipts: list, scope: null, sending: false }));
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("data-sent-attachments");
    const two = renderToStaticMarkup(createElement(SentAttachmentReceipts, { receipts: list.slice(0, 2), scope: null, sending: false }));
    expect(two).toContain("data-sent-attachments");
    expect(two).not.toContain("data-sent-group");
  });
});
