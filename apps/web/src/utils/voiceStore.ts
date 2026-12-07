/**
 * Never lose a recording (ADR 0021). Every MediaRecorder chunk is written to
 * IndexedDB as it arrives, so a long walking brainstorm survives a network
 * hiccup, a hub restart, a failed transcription or even the page being killed.
 * A recording is deleted only after its text is in the composer.
 */

export interface StoredRecording {
  id: string;
  createdAt: number;
  mimeType: string;
  /** "recording" while chunks arrive; "recorded" once stopped (or recovered). */
  status: "recording" | "recorded";
  seconds?: number;
  lastError?: string;
}

const DB_NAME = "luka-hub-voice";
const DB_VERSION = 1;
const RECORDINGS = "recordings";
const CHUNKS = "chunks";

let dbPromise: Promise<IDBDatabase> | null = null;

export function voiceStoreAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(RECORDINGS)) db.createObjectStore(RECORDINGS, { keyPath: "id" });
        if (!db.objectStoreNames.contains(CHUNKS)) db.createObjectStore(CHUNKS);
      };
      req.onsuccess = () => {
        const db = req.result;
        // WebKit drops the connection when a suspended page (locked iPhone) wakes up: reopen next time.
        db.onclose = () => {
          dbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error("Could not open voice storage"));
      };
    });
  }
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Voice storage write failed"));
    tx.onabort = () => reject(tx.error ?? new Error("Voice storage write aborted"));
  });
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Voice storage read failed"));
  });
}

/** Chunk keys sort as strings: `<id>/<seq padded to 6>`. */
function chunkKey(id: string, seq: number): string {
  return `${id}/${seq.toString().padStart(6, "0")}`;
}

export async function createRecording(mimeType: string): Promise<StoredRecording> {
  const rec: StoredRecording = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    mimeType,
    status: "recording"
  };
  const db = await openDb();
  const tx = db.transaction(RECORDINGS, "readwrite");
  tx.objectStore(RECORDINGS).put(rec);
  await done(tx);
  return rec;
}

export async function appendChunk(id: string, seq: number, chunk: Blob): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(CHUNKS, "readwrite");
  tx.objectStore(CHUNKS).put(chunk, chunkKey(id, seq));
  await done(tx);
}

export async function updateRecording(id: string, patch: Partial<Omit<StoredRecording, "id">>): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(RECORDINGS, "readwrite");
  const store = tx.objectStore(RECORDINGS);
  const current = await request(store.get(id) as IDBRequest<StoredRecording | undefined>);
  if (current) store.put({ ...current, ...patch });
  await done(tx);
}

/** All chunks of a recording, joined in order into one Blob. */
export async function loadRecordingBlob(rec: StoredRecording): Promise<Blob> {
  const db = await openDb();
  const tx = db.transaction(CHUNKS, "readonly");
  const range = IDBKeyRange.bound(`${rec.id}/`, `${rec.id}/￿`);
  const parts = await request(tx.objectStore(CHUNKS).getAll(range) as IDBRequest<Blob[]>);
  return new Blob(parts, { type: rec.mimeType || "audio/mp4" });
}

/**
 * Recordings whose text has not reached the composer yet. A recording left in
 * "recording" state (page killed or reloaded mid-talk) is promoted to "recorded".
 */
export async function listPendingRecordings(activeId?: string | null): Promise<StoredRecording[]> {
  if (!voiceStoreAvailable()) return [];
  const db = await openDb();
  const tx = db.transaction(RECORDINGS, "readwrite");
  const store = tx.objectStore(RECORDINGS);
  const all = await request(store.getAll() as IDBRequest<StoredRecording[]>);
  const pending: StoredRecording[] = [];
  for (const rec of all) {
    if (rec.id === activeId) continue;
    if (rec.status === "recording") {
      rec.status = "recorded";
      store.put(rec);
    }
    pending.push(rec);
  }
  await done(tx);
  return pending.sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteRecording(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([RECORDINGS, CHUNKS], "readwrite");
  tx.objectStore(RECORDINGS).delete(id);
  tx.objectStore(CHUNKS).delete(IDBKeyRange.bound(`${id}/`, `${id}/￿`));
  await done(tx);
}
