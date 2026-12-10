import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Hub-side voice recording store (ADR 0037).
 *
 * Every recording's raw audio and metadata/transcript live in `.hub/voice/`
 * as `<id>.<ext>` and `<id>.json`, kept for 7 days and pruned automatically.
 * Audio stays private on this host.
 */

export const VOICE_RETENTION_DAYS = 7;
export const VOICE_RETENTION_MS = VOICE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const MAX_VOICE_RECORDING_BYTES = 64 * 1024 * 1024;

export type VoiceRecordingStatus = "uploaded" | "transcribed" | "silent" | "error";

export interface VoiceRecordingRecord {
  id: string;
  createdAt: string;
  mimeType: string;
  audioFile: string;
  sizeBytes: number;
  seconds?: number;
  status: VoiceRecordingStatus;
  transcript?: string;
  lastError?: string;
  workspaceId?: string;
  threadId?: string;
  transcribedAt?: string;
}

export interface CreateVoiceRecordingInput {
  audio: Buffer;
  mimeType: string;
  createdAt?: string;
  seconds?: number;
  workspaceId?: string;
  threadId?: string;
}

export interface UpdateVoiceRecordingInput {
  status?: VoiceRecordingStatus;
  seconds?: number;
  transcript?: string;
  lastError?: string | null;
  transcribedAt?: string;
}

const VALID_ID = /^[a-zA-Z0-9_-]{4,80}$/;

export function isValidVoiceRecordingId(id: string): boolean {
  return VALID_ID.test(id);
}

export function extensionForVoiceMime(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/webm") return ".webm";
  if (base === "audio/mp4" || base === "audio/aac" || base === "audio/x-m4a" || base === "audio/m4a") {
    return ".m4a";
  }
  if (base === "audio/ogg") return ".ogg";
  if (base === "audio/wav" || base === "audio/wave" || base === "audio/x-wav") return ".wav";
  if (base === "audio/mpeg" || base === "audio/mp3") return ".mp3";
  return ".audio";
}

function formatRecordingId(createdAt: Date): string {
  const iso = createdAt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
  return `${iso}-${suffix}`;
}

function normalizeIsoTimestamp(raw?: string): Date {
  if (!raw) return new Date();
  const numeric = Number(raw);
  const parsed = Number.isFinite(numeric) && /^\d{10,16}$/.test(raw.trim())
    ? new Date(numeric)
    : new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

async function writeAtomic(targetPath: string, data: string | Buffer): Promise<void> {
  const tmpPath = `${targetPath}.${randomUUID().slice(0, 8)}.tmp`;
  await fs.writeFile(tmpPath, data);
  await fs.rename(tmpPath, targetPath);
}

export class VoiceRecordingStore {
  private lastPruneAt = 0;
  private pruneInFlight: Promise<number> | null = null;
  private readonly retentionMs: number;
  private readonly now: () => number;

  constructor(
    readonly voiceDir: string,
    opts?: { retentionMs?: number; now?: () => number }
  ) {
    this.retentionMs = opts?.retentionMs ?? VOICE_RETENTION_MS;
    this.now = opts?.now ?? (() => Date.now());
  }

  private metaPath(id: string): string {
    if (!isValidVoiceRecordingId(id)) {
      throw new Error(`Invalid voice recording id: ${id}`);
    }
    return path.join(this.voiceDir, `${id}.json`);
  }

  resolveAudioPath(audioFile: string): string {
    const base = path.basename(audioFile);
    if (!base || base !== audioFile || base.startsWith(".")) {
      throw new Error("Invalid voice audio filename");
    }
    const resolvedDir = path.resolve(this.voiceDir);
    const resolvedFile = path.resolve(resolvedDir, base);
    if (path.dirname(resolvedFile) !== resolvedDir) {
      throw new Error("Voice audio path escapes voice directory");
    }
    return resolvedFile;
  }

  async create(input: CreateVoiceRecordingInput): Promise<VoiceRecordingRecord> {
    if (input.audio.length === 0) {
      throw new Error("Recording audio is empty");
    }
    if (input.audio.length > MAX_VOICE_RECORDING_BYTES) {
      throw new Error("Recording exceeds maximum size");
    }
    await fs.mkdir(this.voiceDir, { recursive: true });
    await this.maybePrune();

    const createdDate = normalizeIsoTimestamp(input.createdAt);
    const id = formatRecordingId(createdDate);
    const mimeType = (input.mimeType || "audio/webm").trim() || "audio/webm";
    const audioFile = `${id}${extensionForVoiceMime(mimeType)}`;
    const record: VoiceRecordingRecord = {
      id,
      createdAt: createdDate.toISOString(),
      mimeType,
      audioFile,
      sizeBytes: input.audio.length,
      ...(typeof input.seconds === "number" && Number.isFinite(input.seconds) && input.seconds >= 0
        ? { seconds: input.seconds }
        : {}),
      status: "uploaded",
      ...(input.workspaceId?.trim() ? { workspaceId: input.workspaceId.trim() } : {}),
      ...(input.threadId?.trim() ? { threadId: input.threadId.trim() } : {})
    };

    const audioPath = this.resolveAudioPath(audioFile);
    await writeAtomic(audioPath, input.audio);
    await writeAtomic(this.metaPath(id), `${JSON.stringify(record, null, 2)}\n`);
    return record;
  }

  async get(id: string): Promise<VoiceRecordingRecord | null> {
    if (!isValidVoiceRecordingId(id)) return null;
    try {
      const raw = await fs.readFile(this.metaPath(id), "utf8");
      const parsed = JSON.parse(raw) as VoiceRecordingRecord;
      if (!parsed || typeof parsed !== "object" || parsed.id !== id) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async update(id: string, patch: UpdateVoiceRecordingInput): Promise<VoiceRecordingRecord | null> {
    const existing = await this.get(id);
    if (!existing) return null;

    const next: VoiceRecordingRecord = {
      ...existing,
      ...(patch.status ? { status: patch.status } : {}),
      ...(typeof patch.seconds === "number" && Number.isFinite(patch.seconds) && patch.seconds >= 0
        ? { seconds: patch.seconds }
        : {}),
      ...(typeof patch.transcript === "string" ? { transcript: patch.transcript } : {}),
      ...(patch.transcribedAt ? { transcribedAt: patch.transcribedAt } : {})
    };
    if (patch.lastError === null) {
      delete next.lastError;
    } else if (typeof patch.lastError === "string") {
      next.lastError = patch.lastError;
    }

    await writeAtomic(this.metaPath(id), `${JSON.stringify(next, null, 2)}\n`);
    return next;
  }

  async list(): Promise<VoiceRecordingRecord[]> {
    await this.maybePrune();
    let entries: string[];
    try {
      entries = await fs.readdir(this.voiceDir);
    } catch {
      return [];
    }

    const records: VoiceRecordingRecord[] = [];
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const id = entry.slice(0, -".json".length);
      if (!isValidVoiceRecordingId(id)) continue;
      const rec = await this.get(id);
      if (rec) records.push(rec);
    }
    records.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return records;
  }

  async remove(id: string): Promise<boolean> {
    if (!isValidVoiceRecordingId(id)) return false;
    const existing = await this.get(id);
    let removed = false;
    if (existing) {
      try {
        await fs.rm(this.resolveAudioPath(existing.audioFile), { force: true });
      } catch {
        // Ignore invalid/missing audio file during cleanup.
      }
      removed = true;
    }
    try {
      await fs.rm(this.metaPath(id), { force: true });
      removed = true;
    } catch {
      // Ignore missing meta file.
    }
    return removed;
  }

  private async maybePrune(): Promise<void> {
    const nowMs = this.now();
    if (nowMs - this.lastPruneAt < 5 * 60_000) return;
    await this.pruneExpired();
  }

  /** Deletes recordings (metadata + audio) and orphaned files older than `retentionMs`. */
  async pruneExpired(): Promise<number> {
    if (this.pruneInFlight) return this.pruneInFlight;
    this.pruneInFlight = this.runPrune().finally(() => {
      this.pruneInFlight = null;
    });
    return this.pruneInFlight;
  }

  private async runPrune(): Promise<number> {
    const nowMs = this.now();
    this.lastPruneAt = nowMs;
    const cutoff = nowMs - this.retentionMs;

    let entries: string[];
    try {
      entries = await fs.readdir(this.voiceDir);
    } catch {
      return 0;
    }

    let deleted = 0;
    const liveAudioFiles = new Set<string>();
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      const id = entry.slice(0, -".json".length);
      if (!isValidVoiceRecordingId(id)) continue;
      const rec = await this.get(id);
      if (!rec) continue;
      const createdMs = Date.parse(rec.createdAt);
      if (Number.isFinite(createdMs) && createdMs < cutoff) {
        if (await this.remove(id)) deleted += 1;
      } else {
        liveAudioFiles.add(rec.audioFile);
      }
    }

    // Remove orphaned audio files (or stale temp files) older than cutoff.
    for (const entry of entries) {
      if (entry.endsWith(".json") || liveAudioFiles.has(entry)) continue;
      const fullPath = path.join(this.voiceDir, entry);
      try {
        const stat = await fs.lstat(fullPath);
        if (!stat.isFile() || stat.isSymbolicLink()) continue;
        const ageCutoff = entry.endsWith(".tmp") ? nowMs - 60 * 60_000 : cutoff;
        if (stat.mtimeMs < ageCutoff) {
          await fs.rm(fullPath, { force: true });
        }
      } catch {
        // Ignore transient fs errors.
      }
    }

    return deleted;
  }
}
