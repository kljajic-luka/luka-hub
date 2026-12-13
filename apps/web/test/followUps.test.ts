import type { AttachmentDraftItem, MessageAttachmentReceipt, QueuedFollowUp } from "@luka-ai-hub/core/attachments";
import { describe, expect, it } from "vitest";
import type { AttachmentDraftSyncClient, DraftSyncStorage } from "../src/utils/attachmentDraftSync.ts";
import { flushTargetInTurn, queueDraftSave } from "../src/utils/attachmentDraftSync.ts";
import { createEmptyStripState } from "../src/utils/attachmentTileStrip.ts";
import {
  addMissingTiles,
  filesToSend,
  joinDraftTexts,
  mergeStoredFollowUps,
  putTilesFirst,
  requestBefore,
  retrySendId,
  sameMessage,
  tilesFromReceipts,
  type QueuedPrompt
} from "../src/utils/followUps.ts";

const file = (name: string): MessageAttachmentReceipt => ({
  attachmentId: `att_${name}`, clientItemId: `itm_${name}`, position: 1, filename: `${name}.txt`, mimeType: "text/plain",
  sizeBytes: 3, sha256: "", kind: "text", deliveryMode: "inline_text"
});
const stored = (id: string, over: Partial<QueuedFollowUp> = {}): QueuedFollowUp => ({
  id, threadId: "t", workspaceId: "w", text: id, files: [file(id)], options: { agent: "claude", mode: "edit" },
  paused: false, deviceId: "dev", createdAt: "", ...over
});
const words = (id: string): QueuedPrompt => ({ id, text: id, agent: "claude", threadId: "t" });
const merge = (local: QueuedPrompt[], held: QueuedFollowUp[], over: { gone?: string[]; askedAt?: number } = {}) =>
  mergeStoredFollowUps(local, held, { gone: new Set(over.gone), askedAt: over.askedAt ?? 100, now: 200 });
const ids = (list: QueuedPrompt[]) => list.map((q) => q.id);

describe("the page's queue and the hub's", () => {
  it("shows what the hub holds, with its files, engine and mode", () => {
    const [chip] = merge([], [stored("a", { paused: true })]);
    expect(chip).toMatchObject({ id: "a", keep: "stored", paused: true, agent: "claude", mode: "edit", files: { items: [{ attachmentId: "att_a", clientItemId: "itm_a" }] } });
  });

  it("returns the same list when nothing changed", () => {
    const list = merge([words("x")], [stored("a")]);
    expect(merge(list, [stored("a")])).toBe(list);
    const plain = [words("x")];
    expect(merge(plain, [])).toBe(plain);
  });

  it("follows the hub's order and leaves text-only follow-ups in their places", () => {
    const list = merge([], [stored("a"), stored("b")]);
    const mixed = [list[0]!, words("x"), list[1]!];
    expect(ids(merge(mixed, [stored("b"), stored("a"), stored("c")]))).toEqual(["b", "x", "a", "c"]);
  });

  it("drops what another device sent, and never brings back what left here", () => {
    const list = merge([words("x")], [stored("a"), stored("b")]);
    expect(ids(merge(list, [stored("b")], { askedAt: 300 }))).toEqual(["x", "b"]);
    expect(ids(merge([], [stored("a")], { gone: ["a"] }))).toEqual([]);
  });

  it("keeps a new one that an older answer does not know yet", () => {
    const saving: QueuedPrompt = { ...words("n"), keep: "saving", files: filesToSend([file("n")]) };
    expect(ids(merge([saving], []))).toEqual(["n"]);
    expect(merge([saving], [stored("n")])[0]).toMatchObject({ keep: "stored", storedAt: 200 });
    expect(ids(merge([{ ...saving, keep: "stored", storedAt: 150 }], [], { askedAt: 100 }))).toEqual(["n"]);
    expect(ids(merge([{ ...saving, keep: "stored", storedAt: 150 }], [], { askedAt: 160 }))).toEqual([]);
  });

  it("stays paused until he sends it, on whichever side it was paused", () => {
    const list = merge([], [stored("a")]);
    expect(merge(list, [stored("a", { paused: true })])[0]!.paused).toBe(true);
    const here = [{ ...list[0]!, paused: true }];
    expect(merge(here, [stored("a")])).toBe(here);
  });
});

describe("files on their way back into the composer", () => {
  let n = 0;
  const tiles = (...names: string[]) => tilesFromReceipts(names.map(file), () => `new_${(n += 1)}`);

  it("puts them first, in order, and keeps what is there", () => {
    const now = putTilesFirst(createEmptyStripState(), tiles("new"));
    const back = putTilesFirst(now.state, tiles("b", "a"));
    expect(back.state.tiles.map((t) => t.item.filename)).toEqual(["b.txt", "a.txt", "new.txt"]);
    expect(back.state.tiles[0]!.item).toMatchObject({ state: "ready", destination: "agent_only", workspaceRelPath: null });
    // Twice is once.
    expect(putTilesFirst(back.state, tiles("a")).state.tiles.map((t) => t.item.filename)).toEqual(["a.txt", "b.txt", "new.txt"]);
  });

  it("adds only what another device has more", () => {
    const { state } = putTilesFirst(createEmptyStripState(), tiles("a"));
    expect(addMissingTiles(state, tiles("a") as AttachmentDraftItem[]).state).toBe(state);
    expect(addMissingTiles(state, tiles("b", "a")).state.tiles.map((t) => t.item.filename)).toEqual(["a.txt", "b.txt"]);
  });

  it("keeps both devices' words without saying anything twice", () => {
    expect(joinDraftTexts("", "there")).toBe("there");
    expect(joinDraftTexts("here", "")).toBe("here");
    expect(joinDraftTexts("look at this", "look at this now")).toBe("look at this now");
    expect(joinDraftTexts("look at this now", "look at this")).toBe("look at this now");
    expect(joinDraftTexts("mine", "theirs")).toBe("mine\ntheirs");
  });
});

describe("sending a request again", () => {
  const list = [
    { id: "u1", role: "user", content: "", metadata: { attachments: [file("a")] } },
    { id: "e1", role: "assistant", content: "" },
    { id: "u2", role: "user", content: "later" }
  ];
  it("finds the message a failed reply answered", () => {
    expect(requestBefore(list, "e1")?.id).toBe("u1");
    expect(requestBefore(list, "unknown")?.id).toBe("u2");
  });
  it("names the same retry on two devices, and another one once the thread moved on", () => {
    expect(retrySendId(list, "e1", "claude")).toBe("retry-e1-claude-1");
    expect(retrySendId(list, "e1", "codex")).not.toBe(retrySendId(list, "e1", "claude"));
    expect(retrySendId(list.slice(0, 2), "e1", "claude")).not.toBe(retrySendId(list, "e1", "claude"));
    expect(retrySendId(list, "x".repeat(200), "claude")).toHaveLength(100);
  });
  it("recognises its own draft in what another device sent", () => {
    const sent = { text: "read ", files: [file("a"), file("b")] };
    expect(sameMessage({ text: " read", attachmentIds: ["att_a", "att_b"] }, sent)).toBe(true);
    expect(sameMessage({ text: "read", attachmentIds: ["att_b", "att_a"] }, sent)).toBe(false);
    expect(sameMessage({ text: "read it", attachmentIds: ["att_a", "att_b"] }, sent)).toBe(false);
  });
  it("has no files to send for a message without any", () => {
    expect(filesToSend([])).toBeUndefined();
  });
});

describe("one save at a time per draft", () => {
  it("saves the newer edit on the revision the first save made", async () => {
    const map = new Map<string, string>();
    const storage: DraftSyncStorage = {
      getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value), removeItem: (key) => void map.delete(key)
    };
    const bases: number[] = [];
    let revision = 4;
    const client = {
      saveAttachmentDraft: async (input: { baseRevision: number; text: string }) => {
        bases.push(input.baseRevision);
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (input.baseRevision !== revision) throw new Error("conflict");
        revision += 1;
        return { draft: { revision, text: input.text, items: [] }, conflicts: [] };
      }
    } as unknown as AttachmentDraftSyncClient;
    const target = { workspaceId: "w", threadId: "t" };
    queueDraftSave(target, { baseRevision: 4, text: "one", items: [] }, storage);
    const first = flushTargetInTurn(target, client, storage);
    await Promise.resolve();
    await Promise.resolve();
    queueDraftSave(target, { baseRevision: 4, text: "two", items: [] }, storage);
    const second = flushTargetInTurn(target, client, storage);
    expect((await first).status).toBe("synced");
    expect(await second).toMatchObject({ status: "synced", draft: { revision: 6, text: "two" } });
    expect(bases).toEqual([4, 5]);
  });
});
