import { describe, expect, it } from "vitest";
import type { QueuedPrompt } from "../src/utils/followUps.ts";
import {
  QUEUED_TEXT_MAX_AGE_MS,
  QUEUED_TEXT_MAX_ITEMS,
  fromStoredTexts,
  loadQueuedTexts,
  saveQueuedTexts,
  toStoredTexts
} from "../src/utils/queuedTexts.ts";

const NOW = 1_800_000_000_000;
const words = (id: string, over: Partial<QueuedPrompt> = {}): QueuedPrompt => ({ id, text: `say ${id}`, agent: "claude", threadId: "t1", ...over });

function fakeStorage(initial?: string) {
  let value = initial ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => { value = next; },
    removeItem: () => { value = null; },
    raw: () => value
  };
}

describe("follow-ups kept in the browser", () => {
  it("brings a queued correction back after a reload, in the same thread, once", () => {
    const storage = fakeStorage();
    const savedAt = new Map<string, number>();
    const queued = words("q-1", { text: "Keep my headline", threadId: "thread-9", persona: "pm", provenance: "typed" as never });
    saveQueuedTexts(storage, [queued], savedAt, NOW);

    // A new page: nothing in memory, only the browser's storage.
    const { items } = loadQueuedTexts(storage, NOW + 5_000);
    expect(items).toEqual([queued]);
    expect(items.filter((item) => item.id === "q-1")).toHaveLength(1);
  });

  it("keeps the order, and the pause a person set", () => {
    const storage = fakeStorage();
    saveQueuedTexts(storage, [words("a"), words("b", { paused: true }), words("c")], new Map(), NOW);
    const { items } = loadQueuedTexts(storage, NOW);
    expect(items.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(items[1]!.paused).toBe(true);
  });

  it("leaves out follow-ups with files (the hub keeps those) and the page's own flags", () => {
    const withFiles = words("f", { files: { items: [], receipts: [] }, keep: "stored" });
    const stored = toStoredTexts([withFiles, words("w", { unconfirmed: true, interrupted: true, takingBack: true, keep: undefined })], NOW);
    expect(stored.map((s) => s.id)).toEqual(["w"]);
    expect(Object.keys(stored[0]!)).not.toEqual(expect.arrayContaining(["unconfirmed", "interrupted", "takingBack", "files"]));
  });

  it("keeps what he marked in files, also without words, and drops one whose marks cannot be read", () => {
    const pick = { kind: "pick" as const, id: "out-1", version: 2, title: "Lagoon" };
    const queued = [words("a", { fileMarks: [pick] }), words("b", { text: "", fileMarks: [pick] })];
    const stored = toStoredTexts(queued, NOW);
    expect(fromStoredTexts(stored, NOW)).toEqual(queued);
    expect(toStoredTexts([words("c", { text: "" })], NOW)).toEqual([]);
    expect(fromStoredTexts([{ ...stored[0], fileMarks: [{ kind: "pin" }] }], NOW)).toEqual([]);
  });

  it("drops one that is older than a day, and keeps the age of one saved again", () => {
    const storage = fakeStorage();
    const savedAt = new Map<string, number>();
    saveQueuedTexts(storage, [words("old")], savedAt, NOW);
    // Saved again an hour later: still its first age, not a new one.
    saveQueuedTexts(storage, [words("old")], savedAt, NOW + 3_600_000);
    expect(savedAt.get("old")).toBe(NOW);
    expect(loadQueuedTexts(storage, NOW + QUEUED_TEXT_MAX_AGE_MS - 1).items).toHaveLength(1);
    expect(loadQueuedTexts(storage, NOW + QUEUED_TEXT_MAX_AGE_MS + 1).items).toHaveLength(0);
  });

  it("clears the storage when the queue is empty", () => {
    const storage = fakeStorage();
    const savedAt = new Map<string, number>();
    saveQueuedTexts(storage, [words("a")], savedAt, NOW);
    expect(storage.raw()).not.toBeNull();
    saveQueuedTexts(storage, [], savedAt, NOW);
    expect(storage.raw()).toBeNull();
  });

  it("ignores damaged or foreign data instead of failing the page", () => {
    expect(loadQueuedTexts(fakeStorage("not json"), NOW).items).toEqual([]);
    expect(loadQueuedTexts(fakeStorage("{}"), NOW).items).toEqual([]);
    expect(loadQueuedTexts(undefined, NOW).items).toEqual([]);
    const raw = [
      { id: "ok", text: "x", agent: "claude", threadId: "t", savedAt: NOW },
      { id: "ok", text: "same id twice", agent: "claude", threadId: "t", savedAt: NOW },
      { id: "no-agent", text: "x", threadId: "t", savedAt: NOW },
      { id: "future", text: "x", agent: "claude", threadId: "t", savedAt: NOW + 10 * 60_000 },
      null,
      "text"
    ];
    expect(fromStoredTexts(raw, NOW).map((item) => item.id)).toEqual(["ok"]);
  });

  it("keeps at most a few, the newest", () => {
    const many = Array.from({ length: QUEUED_TEXT_MAX_ITEMS + 5 }, (_, i) => words(`q${i}`));
    const stored = toStoredTexts(many, NOW);
    expect(stored).toHaveLength(QUEUED_TEXT_MAX_ITEMS);
    expect(stored.at(-1)!.id).toBe(`q${QUEUED_TEXT_MAX_ITEMS + 4}`);
  });

  it("does not throw when the browser refuses to write", () => {
    const blocked = { getItem: () => null, setItem: () => { throw new Error("quota"); }, removeItem: () => undefined };
    expect(() => saveQueuedTexts(blocked, [words("a")], new Map(), NOW)).not.toThrow();
  });
});
