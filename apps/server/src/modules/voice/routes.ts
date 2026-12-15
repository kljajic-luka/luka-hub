/**
 * Voice input (ADR 0007) and recent recordings (ADR 0037). The PWA records, converts to 16 kHz
 * mono WAV and posts it here; a local whisper.cpp server turns it into text. Raw audio and its
 * transcript are kept in `.hub/voice/` for 7 days. Audio never leaves this host.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { SharedRouteDeps } from "../../infra/context.js";
import { createBodyLimitMiddleware, HttpError, readJsonBody } from "../../infra/http.js";
import { TranscriberUnavailableError, isWav, type Transcriber } from "../../transcribe.js";
import {
  MAX_VOICE_RECORDING_BYTES,
  VOICE_RETENTION_DAYS,
  VoiceRecordingStore,
  isValidVoiceRecordingId,
  type VoiceRecordingStatus
} from "../../voiceStore.js";

/** ~5 minutes of 16 kHz mono 16-bit WAV, with headroom. */
const MAX_TRANSCRIBE_BYTES = 12 * 1024 * 1024;

export interface VoiceModuleOptions {
  hubDir: string;
  transcriber?: Transcriber;
  /** Override 7-day retention for `.hub/voice/` recordings (mainly for tests). */
  retentionMs?: number;
}

export interface VoiceModule {
  registerRoutes(infra: Pick<SharedRouteDeps, "app">): void;
  /** Stops the hourly clean-up of expired recordings. */
  close(): void;
}

/** Opens the recordings folder and starts its hourly clean-up; routes are mounted separately. */
export function createVoiceModule(opts: VoiceModuleOptions): VoiceModule {
  const { transcriber } = opts;
  const store = new VoiceRecordingStore(path.join(opts.hubDir, ".hub", "voice"), {
    retentionMs: opts.retentionMs
  });
  void store.pruneExpired().catch(() => undefined);
  const pruneTimer = setInterval(() => {
    void store.pruneExpired().catch(() => undefined);
  }, 60 * 60_000);
  pruneTimer.unref?.();

  return {
    close: () => clearInterval(pruneTimer),
    registerRoutes: (infra) => registerVoiceRoutes(infra, transcriber, store)
  };
}

function registerVoiceRoutes(
  infra: Pick<SharedRouteDeps, "app">,
  transcriber: Transcriber | undefined,
  store: VoiceRecordingStore
): void {
  const { app } = infra;

  app.get("/api/transcribe/status", (c) => {
    if (!transcriber) {
      return c.json({ available: false, running: false, reason: "Voice input is not configured on this hub" });
    }
    return c.json(transcriber.status());
  });

  app.post("/api/transcribe/warm", async (c) => {
    if (!transcriber) throw new HttpError(503, "Voice input is not configured on this hub");
    try {
      await transcriber.warm();
    } catch (err) {
      if (err instanceof TranscriberUnavailableError) throw new HttpError(503, err.message);
      throw err;
    }
    return c.json({ ok: true });
  });

  app.post(
    "/api/transcribe",
    createBodyLimitMiddleware(MAX_TRANSCRIBE_BYTES, { error: "Recording too long" }),
    async (c) => {
      if (!transcriber) throw new HttpError(503, "Voice input is not configured on this hub");
      const audio = Buffer.from(await c.req.arrayBuffer());
      if (audio.length > MAX_TRANSCRIBE_BYTES) throw new HttpError(413, "Recording too long");
      if (!isWav(audio)) throw new HttpError(400, "Expected a WAV recording");
      try {
        const result = await transcriber.transcribe(audio);
        return c.json(result);
      } catch (err) {
        if (err instanceof TranscriberUnavailableError) throw new HttpError(503, err.message);
        throw new HttpError(502, err instanceof Error ? err.message : "Transcription failed");
      }
    }
  );

  // Recent voice recordings (ADR 0037): raw audio + metadata/transcripts saved in `.hub/voice/` for 7 days.
  app.get("/api/voice/recordings", async (c) => {
    const recordings = await store.list();
    return c.json({ recordings, retentionDays: VOICE_RETENTION_DAYS });
  });

  app.post(
    "/api/voice/recordings",
    createBodyLimitMiddleware(MAX_VOICE_RECORDING_BYTES, { error: "Recording too large" }),
    async (c) => {
      const audio = Buffer.from(await c.req.arrayBuffer());
      if (audio.length === 0) throw new HttpError(400, "Recording audio is empty");
      if (audio.length > MAX_VOICE_RECORDING_BYTES) throw new HttpError(413, "Recording too large");
      const mimeType = c.req.query("mimeType") || c.req.header("content-type") || "audio/webm";
      const createdAt = c.req.query("createdAt");
      const secondsRaw = c.req.query("seconds");
      const secondsParsed = secondsRaw !== undefined ? Number(secondsRaw) : undefined;
      const seconds =
        secondsParsed !== undefined && Number.isFinite(secondsParsed) && secondsParsed >= 0
          ? secondsParsed
          : undefined;
      const workspaceId = c.req.query("workspaceId");
      const threadId = c.req.query("threadId");
      const recording = await store.create({
        audio,
        mimeType,
        createdAt,
        seconds,
        workspaceId,
        threadId
      });
      return c.json({ recording }, 201);
    }
  );

  app.patch("/api/voice/recordings/:id", async (c) => {
    const id = c.req.param("id");
    if (!isValidVoiceRecordingId(id)) throw new HttpError(400, "Invalid recording id");
    const body = await readJsonBody<{
      status?: string;
      seconds?: number;
      transcript?: string;
      lastError?: string | null;
      transcribedAt?: string;
    }>(c);
    const validStatuses = new Set<VoiceRecordingStatus>(["uploaded", "transcribed", "silent", "error"]);
    if (body.status !== undefined && !validStatuses.has(body.status as VoiceRecordingStatus)) {
      throw new HttpError(400, "Invalid recording status");
    }
    if (body.seconds !== undefined && (typeof body.seconds !== "number" || !Number.isFinite(body.seconds) || body.seconds < 0)) {
      throw new HttpError(400, "Invalid recording duration");
    }
    if (body.transcript !== undefined && typeof body.transcript !== "string") {
      throw new HttpError(400, "Invalid transcript");
    }
    if (body.lastError !== undefined && body.lastError !== null && typeof body.lastError !== "string") {
      throw new HttpError(400, "Invalid lastError");
    }
    const updated = await store.update(id, {
      status: body.status as VoiceRecordingStatus | undefined,
      seconds: body.seconds,
      transcript: body.transcript,
      lastError: body.lastError,
      transcribedAt: typeof body.transcribedAt === "string" ? body.transcribedAt : undefined
    });
    if (!updated) throw new HttpError(404, `Unknown recording: ${id}`);
    return c.json({ recording: updated });
  });

  app.get("/api/voice/recordings/:id/audio", async (c) => {
    const id = c.req.param("id");
    if (!isValidVoiceRecordingId(id)) throw new HttpError(400, "Invalid recording id");
    const rec = await store.get(id);
    if (!rec) throw new HttpError(404, `Unknown recording: ${id}`);
    let absPath: string;
    try {
      absPath = store.resolveAudioPath(rec.audioFile);
    } catch {
      throw new HttpError(403, "Recording audio path is invalid");
    }
    let content: Buffer;
    try {
      const stat = await fs.lstat(absPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new HttpError(403, "Recording audio must be a regular file");
      }
      content = await fs.readFile(absPath);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(404, "Recording audio file not found on disk");
    }

    const total = content.length;
    const baseHeaders: Record<string, string> = {
      "content-type": rec.mimeType || "application/octet-stream",
      "accept-ranges": "bytes",
      "content-disposition": `inline; filename="${rec.audioFile}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=3600"
    };
    const rangeHeader = c.req.header("range");
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (!match || (match[1] === "" && match[2] === "")) {
        return new Response(null, {
          status: 416,
          headers: { "content-range": `bytes */${total}` }
        });
      }
      const start = match[1] === "" ? Math.max(0, total - Number(match[2])) : Number(match[1]);
      const end = match[1] === "" || match[2] === "" ? total - 1 : Math.min(total - 1, Number(match[2]));
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
        return new Response(null, {
          status: 416,
          headers: { "content-range": `bytes */${total}` }
        });
      }
      const slice = content.subarray(start, end + 1);
      return new Response(new Uint8Array(slice), {
        status: 206,
        headers: {
          ...baseHeaders,
          "content-range": `bytes ${start}-${end}/${total}`,
          "content-length": String(slice.length)
        }
      });
    }
    return new Response(new Uint8Array(content), {
      status: 200,
      headers: { ...baseHeaders, "content-length": String(total) }
    });
  });

  app.delete("/api/voice/recordings/:id", async (c) => {
    const id = c.req.param("id");
    if (!isValidVoiceRecordingId(id)) throw new HttpError(400, "Invalid recording id");
    const removed = await store.remove(id);
    if (!removed) throw new HttpError(404, `Unknown recording: ${id}`);
    return c.json({ ok: true });
  });
}
