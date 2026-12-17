/**
 * The Luka Hub iPhone app's native recorder (ADR 0022). Inside the app, the page sees
 * `window.webkit.messageHandlers.lukaVoice`; each `postMessage({ cmd, ... })` returns a Promise.
 * The app records to an m4a file that keeps going while the phone is locked, and keeps
 * the file until the page has copied it into IndexedDB and deletes it.
 */

export type NativeVoiceState = "idle" | "starting" | "recording" | "paused";

export interface NativeRecording {
  id: string;
  /** ms since epoch */
  createdAt: number;
  seconds: number;
  bytes: number;
  mimeType: string;
}

export interface NativeVoiceStatus {
  state: NativeVoiceState;
  elapsed: number;
  id: string | null;
  inputName: string;
  maxSeconds: number;
  /** Finished recordings still on the phone. */
  pending: NativeRecording[];
}

/** Detail of the `lukavoice` window event the app sends on every state change. */
export interface NativeVoiceEvent extends NativeVoiceStatus {
  event: "started" | "paused" | "resumed" | "stopped" | "stopped-remotely" | "limit" | "error" | "input";
}

interface MessageHandler {
  postMessage: (message: unknown) => Promise<unknown> | void;
}

type WebkitWindow = Window & { webkit?: { messageHandlers?: Record<string, MessageHandler | undefined> } };

/** Bytes per `read` call: 1 MB of audio is ~1.4 MB of base64 over the bridge. */
export const READ_CHUNK_BYTES = 1_000_000;

export interface NativeVoice {
  status: () => Promise<NativeVoiceStatus>;
  /** Opens the audio session ahead of a tap (finger down). Older apps ignore it. */
  prepare: () => void;
  start: () => Promise<NativeRecording>;
  stop: () => Promise<NativeRecording>;
  /** Copies a finished recording off the phone into a Blob. */
  load: (rec: NativeRecording) => Promise<Blob>;
  remove: (id: string) => Promise<void>;
}

export function hasNativeSettingsBridge(
  win: Window | undefined = typeof window === "undefined" ? undefined : window
): boolean {
  return Boolean((win as WebkitWindow | undefined)?.webkit?.messageHandlers?.lukaVoice);
}

/** Opens the iOS native Settings sheet when running inside LukaHub WKWebView. */
export async function openNativeSettings(
  win: Window | undefined = typeof window === "undefined" ? undefined : window,
  // A ready hub update, said in Settings (ADR 0075 F18). An older app ignores it.
  extra?: { update: string }
): Promise<boolean> {
  const handler = (win as WebkitWindow | undefined)?.webkit?.messageHandlers?.lukaVoice;
  if (!handler) return false;
  try {
    await handler.postMessage({ cmd: "settings", ...(extra ? { update: extra.update } : {}) });
    return true;
  } catch {
    return false;
  }
}

export function nativeVoice(win: Window | undefined = typeof window === "undefined" ? undefined : window): NativeVoice | null {
  const handler = (win as WebkitWindow | undefined)?.webkit?.messageHandlers?.lukaVoice;
  if (!handler) return null;
  const call = async <T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> => {
    const reply = handler.postMessage({ cmd, ...args });
    if (!reply || typeof (reply as Promise<unknown>).then !== "function") {
      throw new Error("The iPhone app's recorder did not answer. Update the app.");
    }
    return (await reply) as T;
  };
  return {
    status: () => call<NativeVoiceStatus>("status"),
    prepare: () => {
      void call("prepare").catch(() => undefined);
    },
    start: () => call<NativeRecording>("start"),
    stop: () => call<NativeRecording>("stop"),
    load: async (rec) => {
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for (let offset = 0; offset < rec.bytes; offset += READ_CHUNK_BYTES) {
        const b64 = await call<string>("read", { id: rec.id, offset, length: READ_CHUNK_BYTES });
        const bytes = base64ToBytes(b64);
        if (bytes.length === 0) break;
        parts.push(bytes);
      }
      return new Blob(parts, { type: rec.mimeType || "audio/mp4" });
    },
    remove: async (id) => {
      await call("delete", { id });
    }
  };
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** The parts of `voiceStore.ts` an import needs (injectable for tests). */
export interface ImportStore {
  available: () => boolean;
  create: (mimeType: string) => Promise<{ id: string; createdAt: number; mimeType: string; status: "recording" | "recorded" }>;
  append: (id: string, seq: number, chunk: Blob) => Promise<void>;
  update: (id: string, patch: { createdAt?: number; seconds?: number; status?: "recording" | "recorded" }) => Promise<void>;
}

const importing = new Set<string>();

/**
 * Copies a finished recording from the app into IndexedDB (the ADR 0021 "never lose" store),
 * then deletes the app's copy. If IndexedDB can't take it, the app keeps its file and
 * `stored` is null. Returns null when the same recording is already being imported.
 */
export async function importNativeRecording(
  native: NativeVoice,
  rec: NativeRecording,
  store: ImportStore
): Promise<{ blob: Blob; stored: Awaited<ReturnType<ImportStore["create"]>> | null } | null> {
  if (importing.has(rec.id)) return null;
  importing.add(rec.id);
  try {
    const blob = await native.load(rec);
    let stored: Awaited<ReturnType<ImportStore["create"]>> | null = null;
    // Two tries: right after the phone wakes, WebKit may have dropped the IndexedDB connection.
    for (let attempt = 0; attempt < 2 && !stored && store.available(); attempt += 1) {
      try {
        const created = await store.create(blob.type || rec.mimeType || "audio/mp4");
        await store.append(created.id, 0, blob);
        await store.update(created.id, { createdAt: rec.createdAt, seconds: rec.seconds, status: "recorded" });
        stored = { ...created, createdAt: rec.createdAt, status: "recorded" };
      } catch {
        stored = null;
      }
    }
    if (stored) await native.remove(rec.id).catch(() => undefined);
    return { blob, stored };
  } finally {
    importing.delete(rec.id);
  }
}
