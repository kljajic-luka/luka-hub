import type { GrokRequestRecord, PersonaInfo } from "../types/agents.ts";
import type { PersonalToolsSnapshot, TelemetryPayload } from "../types/context.ts";
import type { RunOutputKind, RunOutputRecord, ThreadMessage } from "../types/messages.ts";
import { ApiError, apiJson, buildHeaders, getSavedToken, readErrorText } from "./client.ts";

export async function fetchOutputs(opts: {
  workspaceId?: string;
  threadId?: string;
  runId?: string;
  /** One file, by its path in the run's folder. */
  path?: string;
  kind?: RunOutputKind;
}): Promise<RunOutputRecord[]> {
  const params = new URLSearchParams();
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  if (opts.runId) params.set("runId", opts.runId);
  if (opts.path) params.set("path", opts.path);
  if (opts.kind) params.set("kind", opts.kind);
  const data = await apiJson<{ outputs: RunOutputRecord[] }>(`/api/outputs?${params.toString()}`);
  return data.outputs;
}

export type OutputContent = Pick<RunOutputRecord, "id" | "version">;

/** A file written again keeps its id, so the version is what makes a browser load it anew. */
export function getOutputContentUrl({ id, version }: OutputContent): string {
  return `/api/outputs/${encodeURIComponent(id)}/content${version ? `?v=${version}` : ""}`;
}

/**
 * What a tile draws. A picture is its own until the hub has made a small copy, and a drawing (SVG)
 * always is. Null: this file has no picture, so its tile is a title.
 */
export function getOutputStillUrl(output: OutputContent & Pick<RunOutputRecord, "kind" | "mimeType" | "state" | "still">): string | null {
  const { id, kind, mimeType, state, still, version } = output;
  if (kind !== "image" && kind !== "mockup") return null;
  // While the run works the next event says when the small copy is there.
  const known = still ?? !state;
  if (version && known && !mimeType.startsWith("image/svg")) return `/api/outputs/${encodeURIComponent(id)}/still?v=${version}`;
  return kind === "image" ? getOutputContentUrl(output) : null;
}

function notifyMissing(id: string) {
  window.dispatchEvent(new CustomEvent("hub-output-missing", { detail: id }));
}

// Image errors do not expose the HTTP status. Check before treating a decode
// failure as deletion. HEAD also guards iframe and download-only previews.
// Asks for the file, not a version: the hub keeps only the last few of those.
export async function outputAvailable(id: string): Promise<boolean> {
  try {
    const res = await fetch(getOutputContentUrl({ id }), { method: "HEAD", headers: buildHeaders(), cache: "no-store" });
    if (res.status === 404 || res.status === 403) notifyMissing(id);
    return res.ok;
  } catch {
    return false; // Allow retry without marking the file missing.
  }
}

export async function fetchOutputText(output: OutputContent): Promise<string> {
  const token = getSavedToken();
  const res = await fetch(getOutputContentUrl(output), {
    cache: "no-store",
    headers: token ? { authorization: `Bearer ${token}` } : undefined
  });
  if (res.status === 404 || res.status === 403) await outputAvailable(output.id);
  if (!res.ok) {
    throw new ApiError(res.status, await readErrorText(res));
  }
  return res.text();
}

export async function deleteOutput(id: string): Promise<void> {
  await apiJson(`/api/outputs/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function fetchTelemetry(
  workspaceId: string,
  refreshTools = false
): Promise<TelemetryPayload> {
  const params = new URLSearchParams({ workspaceId });
  if (refreshTools) params.set("refresh", "1");
  return apiJson<TelemetryPayload>(`/api/telemetry?${params.toString()}`);
}

export async function fetchTools(refresh = false): Promise<PersonalToolsSnapshot> {
  const data = await apiJson<{ tools: PersonalToolsSnapshot }>(
    `/api/tools${refresh ? "?refresh=1" : ""}`
  );
  return data.tools;
}

export async function fetchPersonas(workspaceId: string): Promise<PersonaInfo[]> {
  const data = await apiJson<{ personas: PersonaInfo[] }>(
    `/api/personas?workspaceId=${encodeURIComponent(workspaceId)}`
  );
  return data.personas;
}

export async function fetchGrokPending(opts: {
  workspaceId?: string;
  threadId?: string;
  status?: "pending" | "replied" | "all";
}): Promise<GrokRequestRecord[]> {
  const params = new URLSearchParams();
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  if (opts.status) params.set("status", opts.status);
  const data = await apiJson<{ requests: GrokRequestRecord[] }>(
    `/api/agents/grok/pending?${params.toString()}`
  );
  return data.requests;
}

/** "Copy Grok-Safe Pack" (ADR 0042 decision 11): the redacted core for a Grok Private Chat. */
export async function fetchGrokSafePack(): Promise<{ text: string; tokens: number; maxTokens: number }> {
  return apiJson("/api/brain/grok-pack");
}

export async function packGrokPrompt(payload: {
  prompt: string;
  persona?: string;
  workspaceId: string;
  threadId?: string;
  createRequest?: boolean;
}): Promise<{
  persona: PersonaInfo;
  packedPrompt: string;
  request?: GrokRequestRecord | null;
}> {
  return apiJson("/api/agents/grok/pack", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function submitGrokReply(payload: {
  id: string;
  reply: string;
  workspaceId?: string;
  threadId?: string;
  personaId?: string;
}): Promise<{
  response: { text: string };
  request: GrokRequestRecord | null;
  message: ThreadMessage | null;
}> {
  return apiJson("/api/agents/grok/reply", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}
