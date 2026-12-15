import { ApiError, apiJson, buildHeaders, getSavedToken, readErrorText } from "./client.ts";
import { readSseFrames } from "./stream.ts";
import type { TidyOutcomeReport, TidyStreamEvent } from "../types/tidy.ts";

// Voice input (ADR 0007): local whisper.cpp on the hub host.

export interface VoiceStatus {
  available: boolean;
  running: boolean;
  model?: string;
  language?: string;
  reason?: string;
}

export async function fetchVoiceStatus(): Promise<VoiceStatus> {
  return apiJson<VoiceStatus>("/api/transcribe/status");
}

/** Loads the speech model while the user is still talking. Errors are ignored. */
export async function warmVoice(): Promise<void> {
  try {
    await apiJson<{ ok: boolean }>("/api/transcribe/warm", { method: "POST" });
  } catch {
    // The transcribe call reports any real problem.
  }
}

/**
 * Tidy up v3 (ADR 0061): one streamed call that only cleans the words. Yields the server's
 * events as they come; never sends anything to an agent. Aborting the signal cancels the call.
 */
export async function* streamTidy(
  /** `mode: "restructure"` groups an already tidied text; `source` is the text before Tidy up. */
  req: { text: string; workspaceId?: string; threadId?: string; mode?: "restructure"; source?: string },
  signal?: AbortSignal
): AsyncIterable<TidyStreamEvent> {
  const res = await fetch("/api/prompt/tidy/stream", {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify(req),
    ...(signal ? { signal } : {})
  });
  if (!res.ok || !res.body) {
    const errText = await readErrorText(res);
    throw new ApiError(res.status, errText || `Tidy up failed (${res.status})`);
  }
  for await (const frame of readSseFrames(res, signal)) {
    yield { event: frame.type as string, data: frame.data } as unknown as TidyStreamEvent;
  }
}

/** The last seven days of Tidy up in one line, or null when it was not used. */
export async function fetchTidyWeek(): Promise<string | null> {
  return (await apiJson<{ line: string | null }>("/api/prompt/tidy/week")).line;
}

/** What Luka did with a tidy (sent as is, edited, undone), for the run log. Best effort. */
export async function reportTidyOutcome(runId: string, report: TidyOutcomeReport): Promise<void> {
  try {
    await apiJson(`/api/prompt/tidy/runs/${encodeURIComponent(runId)}/outcome`, { method: "POST", body: JSON.stringify(report) });
  } catch {
    // The first report wins (409 after); the log is never worth an error in the composer.
  }
}

/** `missedSeconds`: speech the engine heard but couldn't turn into words, even on a second pass. */
export async function transcribeAudio(wav: Blob): Promise<{ text: string; ms: number; missedSeconds?: number }> {
  return apiJson<{ text: string; ms: number; missedSeconds?: number }>("/api/transcribe", {
    method: "POST",
    headers: { "content-type": "audio/wav" },
    body: wav
  });
}

export type HubVoiceRecordingStatus = "uploaded" | "transcribed" | "silent" | "error";

export interface HubVoiceRecording {
  id: string;
  createdAt: string;
  mimeType: string;
  audioFile: string;
  sizeBytes: number;
  seconds?: number;
  status: HubVoiceRecordingStatus;
  transcript?: string;
  lastError?: string;
  workspaceId?: string;
  threadId?: string;
  transcribedAt?: string;
}

export async function fetchVoiceRecordings(): Promise<{
  recordings: HubVoiceRecording[];
  retentionDays: number;
}> {
  return apiJson("/api/voice/recordings");
}

export async function saveVoiceRecording(
  audio: Blob,
  meta?: {
    mimeType?: string;
    createdAt?: number | string;
    seconds?: number;
    workspaceId?: string;
    threadId?: string;
  }
): Promise<HubVoiceRecording> {
  const mimeType = meta?.mimeType || audio.type || "audio/webm";
  const params = new URLSearchParams();
  params.set("mimeType", mimeType);
  if (meta?.createdAt !== undefined) params.set("createdAt", String(meta.createdAt));
  if (typeof meta?.seconds === "number" && Number.isFinite(meta.seconds)) {
    params.set("seconds", String(meta.seconds));
  }
  if (meta?.workspaceId) params.set("workspaceId", meta.workspaceId);
  if (meta?.threadId) params.set("threadId", meta.threadId);
  const data = await apiJson<{ recording: HubVoiceRecording }>(`/api/voice/recordings?${params.toString()}`, {
    method: "POST",
    headers: { "content-type": mimeType },
    body: audio
  });
  return data.recording;
}

export async function updateVoiceRecording(
  id: string,
  patch: {
    status?: HubVoiceRecordingStatus;
    seconds?: number;
    transcript?: string;
    lastError?: string | null;
    transcribedAt?: string;
  }
): Promise<HubVoiceRecording> {
  const data = await apiJson<{ recording: HubVoiceRecording }>(
    `/api/voice/recordings/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch)
    }
  );
  return data.recording;
}

export async function fetchVoiceRecordingBlob(id: string): Promise<Blob> {
  const headers: Record<string, string> = {};
  const token = getSavedToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`/api/voice/recordings/${encodeURIComponent(id)}/audio`, { headers });
  if (!res.ok) {
    throw new ApiError(res.status, `Could not load recording audio (${res.status})`);
  }
  return res.blob();
}

export async function deleteVoiceRecording(id: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/voice/recordings/${encodeURIComponent(id)}`, {
    method: "DELETE"
  });
}
