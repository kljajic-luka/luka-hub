import { describe, expect, it } from "vitest";
import { heavySendConsentHolds, heavySendFilesSignature, type HeavySendConsent } from "../src/utils/attachmentReview.ts";

// ADR 0075 F55: a "Send anyway" binds the exact words as well as the draft, engine, files and order.
describe("heavy send consent", () => {
  const files = heavySendFilesSignature([
    { attachmentId: "att_log", selection: null },
    { attachmentId: "att_zip" }
  ]);
  const now = { draftKey: "thread-1", words: "Where does the tempo drift?", engine: "antigravity", files };
  const consent: HeavySendConsent = { approvalKey: "key-1", ...now };

  it("holds for the very send it was given for", () => {
    expect(heavySendConsentHolds(consent, now)).toBe(true);
  });

  it("never holds for other words: a cut text, newer typing or a deleted paste", () => {
    expect(heavySendConsentHolds(consent, { ...now, words: "Where d" })).toBe(false);
    expect(heavySendConsentHolds(consent, { ...now, words: `${now.words} And why?` })).toBe(false);
    expect(heavySendConsentHolds({ ...consent, words: "x".repeat(4000) }, { ...now, words: "" })).toBe(false);
  });

  it("never holds after a reorder, another page choice or a file more or less", () => {
    const reordered = heavySendFilesSignature([{ attachmentId: "att_zip" }, { attachmentId: "att_log" }]);
    const otherPages = heavySendFilesSignature([
      { attachmentId: "att_log", selection: { kind: "pages", pages: [1, 2] } },
      { attachmentId: "att_zip" }
    ]);
    const fewer = heavySendFilesSignature([{ attachmentId: "att_log" }]);
    for (const changed of [reordered, otherPages, fewer]) {
      expect(heavySendConsentHolds(consent, { ...now, files: changed })).toBe(false);
    }
  });

  it("never holds for another engine or another draft", () => {
    expect(heavySendConsentHolds(consent, { ...now, engine: "claude" })).toBe(false);
    expect(heavySendConsentHolds(consent, { ...now, draftKey: "thread-2" })).toBe(false);
  });

  it("holds for nothing when there was no yes", () => {
    expect(heavySendConsentHolds(null, now)).toBe(false);
    expect(heavySendConsentHolds(undefined, now)).toBe(false);
  });

  it("treats a missing page choice and an empty one alike", () => {
    expect(heavySendFilesSignature([{ attachmentId: "a" }])).toBe(heavySendFilesSignature([{ attachmentId: "a", selection: null }]));
  });
});
