import { formatPreparedAttachmentBody, type AttachmentPreviewBlock, type MessageAttachmentReceipt } from "@luka-ai-hub/core/attachments";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DocumentPagePicker } from "../src/components/composer/DocumentPagePicker.tsx";
import { canPickPages, documentNotes, isPreviewBlockStale, PAGE_BUTTONS_MAX, readPagesInput, togglePage } from "../src/utils/attachmentPages.ts";
import { planAttachmentSend, receiptDeliveryLabel, receiptOmission } from "../src/utils/attachmentSend.ts";
import { fileTypeLabel, type AttachmentTileView } from "../src/utils/attachmentTileStrip.ts";
import { draftFilesSignature, filesToSend, tilesFromReceipts } from "../src/utils/followUps.ts";

const block = (over: Partial<AttachmentPreviewBlock> = {}): AttachmentPreviewBlock => ({
  position: 1, attachmentId: "att_12345678", filename: "plan.pdf", mimeType: "application/pdf", kind: "pdf", sizeBytes: 9000,
  deliveryMode: "inline_text", formattedBlock: "", estimatedTokens: 40,
  document: { pageCount: 5, sentPages: "2, 4", omittedPages: "1, 3, 5" },
  parts: [
    { type: "gap", pages: "1", why: "not_picked" },
    { type: "text", page: 2, text: "bravo" },
    { type: "gap", pages: "3", why: "not_picked" },
    { type: "text", page: 4, text: "delta" },
    { type: "gap", pages: "5", why: "not_picked" }
  ],
  selection: { pageRange: "2, 4" },
  ...over
});
const receipt = (over: Partial<MessageAttachmentReceipt> = {}): MessageAttachmentReceipt => ({
  attachmentId: "att_12345678", clientItemId: "itm_1", position: 1, filename: "plan.pdf", mimeType: "application/pdf", sizeBytes: 9000,
  sha256: "", kind: "pdf", deliveryMode: "inline_text", document: { pageCount: 5, sentPages: "2, 4", omittedPages: "1, 3, 5" },
  selection: { pageRange: "2, 4" }, ...over
});

describe("picking pages (PR 11)", () => {
  it("reads what he types", () => {
    expect(readPagesInput("", 5)).toEqual({ ok: true, pages: null });
    expect(readPagesInput("2, 4", 5)).toEqual({ ok: true, pages: [2, 4] });
    expect(readPagesInput("1-5", 5)).toEqual({ ok: true, pages: null });
    expect(readPagesInput("2,", 5)).toMatchObject({ ok: false, message: "Write pages like 2, 4-6." });
    expect(readPagesInput("2, 6", 5)).toMatchObject({ ok: false, message: "The last page is 5." });
  });

  it("toggles pages, and goes back to all when none or every one is picked", () => {
    expect(togglePage(null, 4, 5)).toEqual([4]);
    expect(togglePage([4], 2, 5)).toEqual([2, 4]);
    expect(togglePage([4], 4, 5)).toBeNull();
    expect(togglePage([1, 2, 3, 4], 5, 5)).toBeNull();
  });

  it("shows the picked pages, and no wall of buttons for a long document", () => {
    const render = (pageCount: number, picked: number[] | null, emptyPages?: string) =>
      renderToStaticMarkup(createElement(DocumentPagePicker, { pageCount, picked, emptyPages, filename: "plan.pdf", onPick: () => undefined }));
    const some = render(5, [2, 4], "3");
    expect(some).toContain('value="2, 4"');
    expect(some.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(some).toContain('aria-label="Page 3, no readable text"');
    const all = render(5, null);
    expect(all).toContain('placeholder="All 5"');
    expect(all).not.toContain('aria-pressed="true"');
    expect(render(PAGE_BUTTONS_MAX + 1, null)).not.toContain("data-page=");
  });

  it("offers pages only where a choice changes something", () => {
    const of = (document: AttachmentPreviewBlock["document"]) => canPickPages(block({ document }));
    expect(of({ pageCount: 5, emptyPages: "3" })).toBe(true);
    expect(of({ pageCount: 5, emptyPages: "1-5" })).toBe(false);
    expect(of({ pageCount: 1 })).toBe(false);
    expect(of({ pageCount: null })).toBe(false);
    // Too heavy to read whole: fewer pages may still work.
    expect(canPickPages(block({ deliveryMode: "metadata_only", document: { pageCount: 900 } }))).toBe(true);
    expect(canPickPages(null)).toBe(false);
  });

  it("knows when the preview still shows the earlier choice", () => {
    expect(isPreviewBlockStale(block(), { pages: [4, 2] })).toBe(false);
    expect(isPreviewBlockStale(block(), { pageRange: "2" })).toBe(true);
    expect(isPreviewBlockStale(block(), null)).toBe(true);
    expect(isPreviewBlockStale(null, null)).toBe(false);
  });
});

describe("saying what a document sends", () => {
  it("uses one label before and after Send", () => {
    expect(receiptDeliveryLabel(block())).toBe("Pages 2, 4 sent");
    expect(receiptDeliveryLabel(receipt())).toBe("Pages 2, 4 sent");
    const doc = (sentPages: string, omittedPages?: string) => receiptDeliveryLabel(receipt({ document: { pageCount: 40, sentPages, omittedPages } }));
    expect(doc("3", "1, 2, 4-40")).toBe("Page 3 sent");
    expect(doc("1, 3, 5-9, 20", "2")).toBe("8 of 40 pages sent");
    expect(doc("1-40")).toBe("Text sent");
    expect(receiptDeliveryLabel(receipt({ truncated: true }))).toBe("First part sent");
    expect(receiptDeliveryLabel(receipt({ deliveryMode: "metadata_only" }))).toBe("Name only");
  });

  it("gives the reason after Send as well", () => {
    expect(receiptOmission(receipt())).toMatch(/pages 2, 4 of 5/);
    expect(receiptOmission(receipt({ deliveryMode: "metadata_only", reason: "It is locked with a password." }))).toBe("It is locked with a password.");
    expect(receiptOmission(receipt({ document: { pageCount: null } }))).toBeNull();
  });

  it("warns about a cut, a scan and masked text, and stays quiet otherwise", () => {
    expect(documentNotes(block())).toEqual([]);
    const notes = documentNotes(block({
      truncated: true,
      document: { pageCount: 5, sentPages: "1, 2", emptyPages: "3" },
      parts: [{ type: "text", page: 1, text: "a" }, { type: "text", page: 2, text: "b", cut: true }],
      note: "1 string that looks like a secret was replaced with a [REDACTED] mark."
    }));
    expect(notes.map((note) => note.tone)).toEqual(["attention", "neutral", "neutral"]);
    expect(notes[0]!.text).toBe("The text limit is reached on page 2. Pick the pages that matter to fit them in.");
    expect(notes[1]!.text).toBe("Page 3 has no readable text, probably a scan or a picture.");
    expect(documentNotes(block({ deliveryMode: "metadata_only" }))).toEqual([]);
  });

  it("shows the body the agent gets, with the marks for missing pages", () => {
    expect(formatPreparedAttachmentBody(block())).toBe(
      "[Page 1 left out: the user did not pick it]\n[Page 2]\n1 | bravo\n[Page 3 left out: the user did not pick it]\n[Page 4]\n1 | delta\n[Page 5 left out: the user did not pick it]"
    );
  });

  it("names files in his words", () => {
    expect(fileTypeLabel("application/pdf", "a.pdf")).toBe("PDF");
    expect(fileTypeLabel("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "a.docx")).toBe("Word document");
    expect(fileTypeLabel("text/plain", "a.txt")).toBe("text/plain");
  });
});

describe("the page choice stays with the file", () => {
  it("through Send, retry and back into the composer", () => {
    const item = { clientItemId: "itm_1", attachmentId: "att_12345678", uploadId: null, filename: "plan.pdf", mimeType: "application/pdf", sizeBytes: 9000, acknowledgedBytes: 9000, state: "ready", destination: "agent_only", workspaceRelPath: null, selection: { pageRange: "2, 4" } } as const;
    const plan = planAttachmentSend([{ item, previewUrl: null, preparingStage: "ready", isPlaceholder: false, hasEntered: true } as AttachmentTileView]);
    expect(plan).toMatchObject({ status: "ready", items: [{ selection: { pageRange: "2, 4" } }], receipts: [{ selection: { pageRange: "2, 4" } }] });
    expect(filesToSend([receipt()])!.items).toEqual([{ attachmentId: "att_12345678", clientItemId: "itm_1", selection: { pageRange: "2, 4" } }]);
    expect(tilesFromReceipts([receipt()], () => "new")[0]!.selection).toEqual({ pageRange: "2, 4" });
    expect(draftFilesSignature([item])).not.toBe(draftFilesSignature([{ ...item, selection: null }]));
  });
});
