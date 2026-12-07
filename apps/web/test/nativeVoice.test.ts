import { describe, expect, it, vi } from "vitest";
import {
  READ_CHUNK_BYTES,
  base64ToBytes,
  importNativeRecording,
  nativeVoice,
  type ImportStore,
  type NativeRecording
} from "../src/utils/nativeVoice.ts";

/** A stand-in for the iPhone app's `lukaVoice` handler, backed by one in-memory file. */
function fakeApp(file: Uint8Array) {
  const calls: Array<Record<string, unknown>> = [];
  const files = new Map<string, Uint8Array>([["ios-1", file]]);
  const handler = {
    postMessage: (msg: Record<string, unknown>) => {
      calls.push(msg);
      switch (msg.cmd) {
        case "status":
          return Promise.resolve({ state: "idle", elapsed: 0, id: null, inputName: "AirPods", maxSeconds: 1800, pending: [] });
        case "read": {
          const data = files.get(msg.id as string);
          if (!data) return Promise.reject(new Error("Recording not found on the phone"));
          const start = msg.offset as number;
          const slice = data.subarray(start, start + (msg.length as number));
          return Promise.resolve(Buffer.from(slice).toString("base64"));
        }
        case "delete":
          files.delete(msg.id as string);
          return Promise.resolve({ ok: true });
        default:
          return Promise.reject(new Error(`Unknown command ${String(msg.cmd)}`));
      }
    }
  };
  const win = { webkit: { messageHandlers: { lukaVoice: handler } } } as unknown as Window;
  return { win, calls, files };
}

function rec(bytes: number): NativeRecording {
  return { id: "ios-1", createdAt: 1_700_000_000_000, seconds: 312.5, bytes, mimeType: "audio/mp4" };
}

function memoryStore(failures = 0) {
  const chunks: Blob[] = [];
  const updates: unknown[] = [];
  let left = failures;
  const store: ImportStore = {
    available: () => true,
    create: async (mimeType) => {
      if (left > 0) {
        left -= 1;
        throw new Error("Connection to Indexed Database server lost");
      }
      return { id: "idb-1", createdAt: Date.now(), mimeType, status: "recording" };
    },
    append: async (_id, _seq, chunk) => {
      chunks.push(chunk);
    },
    update: async (_id, patch) => {
      updates.push(patch);
    }
  };
  return { store, chunks, updates };
}

describe("nativeVoice", () => {
  it("is null outside the iPhone app", () => {
    expect(nativeVoice({} as Window)).toBeNull();
    expect(nativeVoice(undefined)).toBeNull();
  });

  it("talks to the app's handler", async () => {
    const { win, calls } = fakeApp(new Uint8Array([1]));
    const status = await nativeVoice(win)!.status();
    expect(status.inputName).toBe("AirPods");
    expect(calls).toEqual([{ cmd: "status" }]);
  });

  it("explains an old app whose handler gives no reply", async () => {
    const win = { webkit: { messageHandlers: { lukaVoice: { postMessage: () => undefined } } } } as unknown as Window;
    await expect(nativeVoice(win)!.start()).rejects.toThrow(/Update the app/);
  });

  it("reads a large file in 1 MB pieces and rebuilds it exactly", async () => {
    const size = READ_CHUNK_BYTES * 2 + 1234;
    const file = new Uint8Array(size).map((_, i) => (i * 31) % 251);
    const { win, calls } = fakeApp(file);
    const blob = await nativeVoice(win)!.load(rec(size));
    expect(blob.type).toBe("audio/mp4");
    expect(Buffer.from(await blob.arrayBuffer()).equals(Buffer.from(file))).toBe(true);
    expect(calls.filter((c) => c.cmd === "read").map((c) => c.offset)).toEqual([0, READ_CHUNK_BYTES, READ_CHUNK_BYTES * 2]);
  });

  it("decodes base64", () => {
    expect(Array.from(base64ToBytes("AAEC/w=="))).toEqual([0, 1, 2, 255]);
  });
});

describe("importNativeRecording", () => {
  it("saves into IndexedDB with the app's time and length, then deletes the app's copy", async () => {
    const file = new Uint8Array([9, 8, 7, 6]);
    const { win, files } = fakeApp(file);
    const { store, chunks, updates } = memoryStore();
    const result = await importNativeRecording(nativeVoice(win)!, rec(4), store);
    expect(result?.stored).toMatchObject({ id: "idb-1", createdAt: 1_700_000_000_000, status: "recorded" });
    expect(chunks).toHaveLength(1);
    expect(updates).toEqual([{ createdAt: 1_700_000_000_000, seconds: 312.5, status: "recorded" }]);
    expect(files.has("ios-1")).toBe(false);
  });

  it("keeps the app's copy when IndexedDB refuses it", async () => {
    const { win, files } = fakeApp(new Uint8Array([1, 2]));
    const { store } = memoryStore(2);
    const result = await importNativeRecording(nativeVoice(win)!, rec(2), store);
    expect(result?.stored).toBeNull();
    expect(result?.blob.size).toBe(2);
    expect(files.has("ios-1")).toBe(true);
  });

  it("tries IndexedDB again once (the connection drops when the phone wakes)", async () => {
    const { win, files } = fakeApp(new Uint8Array([1, 2]));
    const { store, chunks } = memoryStore(1);
    const result = await importNativeRecording(nativeVoice(win)!, rec(2), store);
    expect(result?.stored).not.toBeNull();
    expect(chunks).toHaveLength(1);
    expect(files.has("ios-1")).toBe(false);
  });

  it("imports the same recording only once at a time", async () => {
    const { win } = fakeApp(new Uint8Array([1, 2]));
    const native = nativeVoice(win)!;
    const { store } = memoryStore();
    const create = vi.spyOn(store, "create");
    const [a, b] = await Promise.all([
      importNativeRecording(native, rec(2), store),
      importNativeRecording(native, rec(2), store)
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
