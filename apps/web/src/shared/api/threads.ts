import type { AccountAgentId, QuotaWallView } from "../types/accounts.ts";
import type { PersonaEngine, ThreadBatonState, ThreadStateView } from "../types/agents.ts";
import type { HandoffIntentMode, HandoffSeamPayload, ThreadMessage } from "../types/messages.ts";
import type { RunSnapshotWithState } from "../types/runs.ts";
import type { ThreadMode, ThreadRecord } from "../types/workspace.ts";
import { apiJson } from "./client.ts";

export async function fetchThreads(workspaceId?: string, opts?: { signal?: AbortSignal }): Promise<ThreadRecord[]> {
  const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
  const data = await apiJson<{ threads: ThreadRecord[] }>(`/api/threads${query}`, opts?.signal ? { signal: opts.signal } : undefined);
  return data.threads;
}

export async function createThread(payload: {
  workspaceId: string;
  title?: string;
  /** The server uses these words to make a temporary title. */
  titlePrompt?: string;
  activeAgent?: string;
  mode?: ThreadMode;
  /** "prompt": the title is the placeholder cut from the first prompt (ADR 0038). */
  titleSource?: "prompt";
  personaEngine?: PersonaEngine;
  /** Names the request: asking again with it gives the same thread back (Calm 10b). */
  clientCreateId?: string;
}): Promise<ThreadRecord> {
  return (await apiJson<{ thread: ThreadRecord }>("/api/threads", { method: "POST", body: JSON.stringify(payload) })).thread;
}

export async function fetchThread(id: string, opts?: { signal?: AbortSignal }): Promise<{
  thread: ThreadRecord;
  messages: ThreadMessage[];
  activeRun?: RunSnapshotWithState | null;
  baton?: ThreadBatonState | null;
}> {
  return apiJson(`/api/threads/${encodeURIComponent(id)}`, opts?.signal ? { signal: opts.signal } : undefined);
}

export async function fetchThreadState(id: string): Promise<ThreadStateView | null> {
  const data = await apiJson<{ state: ThreadStateView | null }>(
    `/api/threads/${encodeURIComponent(id)}/state`
  );
  return data.state;
}

export async function fetchThreadBaton(id: string): Promise<ThreadBatonState> {
  const data = await apiJson<{ baton: ThreadBatonState }>(
    `/api/threads/${encodeURIComponent(id)}/baton`
  );
  return data.baton;
}

export async function updateThreadBaton(
  id: string,
  patch: { enabled?: boolean; turnBudget?: number; sessionAgent?: "claude" | "antigravity" }
): Promise<ThreadBatonState> {
  const data = await apiJson<{ baton: ThreadBatonState }>(
    `/api/threads/${encodeURIComponent(id)}/baton`,
    {
      method: "PATCH",
      body: JSON.stringify(patch)
    }
  );
  return data.baton;
}

export async function stopThreadBaton(
  id: string
): Promise<{ baton: ThreadBatonState; cancelledRun: boolean }> {
  return apiJson(`/api/threads/${encodeURIComponent(id)}/baton/stop`, {
    method: "POST"
  });
}

export async function pollGrokDrop(): Promise<{
  configured?: boolean;
  polled: boolean;
  ingested: number;
  skipped: number;
  notModified: boolean;
}> {
  return apiJson("/api/agents/grok/poll", { method: "POST" });
}

export async function updateThread(
  id: string,
  patch: {
    title?: string;
    /** The server uses these words to name a thread that is still untitled. */
    titlePrompt?: string;
    activeAgent?: string;
    mode?: ThreadMode;
    titleSource?: "prompt";
    personaEngine?: PersonaEngine | "auto";
    /** ADR 0048 B4. */
    pinned?: boolean;
    /** With `pinned: true`: put back an earlier pin time (Undo after Archive, ADR 0079). */
    pinnedAt?: string;
    archived?: boolean;
    workspaceId?: string;
    /** `had_preference_correction` (ADR 0042 decision 14). */
    preferenceCorrection?: boolean;
    /** The Brainstorm chip (ADR 0042). */
    kind?: "brainstorm" | "execution";
  }
): Promise<ThreadRecord> {
  const data = await apiJson<{ thread: ThreadRecord }>(`/api/threads/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
  return data.thread;
}

export async function deleteThread(id: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/threads/${encodeURIComponent(id)}`, {
    method: "DELETE"
  });
}

export async function resetThreadSession(id: string, agent?: string): Promise<ThreadRecord> {
  const data = await apiJson<{ thread: ThreadRecord }>(
    `/api/threads/${encodeURIComponent(id)}/reset-session`,
    {
      method: "POST",
      body: JSON.stringify(agent ? { agent } : {})
    }
  );
  return data.thread;
}

/** The out-of-usage card's state for one failed reply (agents plan, slice d). */
export async function fetchQuotaWall(threadId: string, messageId: string): Promise<QuotaWallView> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/quota-wall/${encodeURIComponent(messageId)}`);
}

/** Wait for reset: the hub keeps the request and sends it once, one minute after the limit reopens. */
export async function waitForReset(threadId: string, messageId: string): Promise<QuotaWallView> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/quota-wall/${encodeURIComponent(messageId)}/wait`, { method: "POST" });
}

export async function cancelResetWait(threadId: string, messageId: string): Promise<QuotaWallView> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/quota-wall/${encodeURIComponent(messageId)}/wait`, { method: "DELETE" });
}

export async function compactThreadSession(
  id: string,
  agent?: string
): Promise<{
  thread: ThreadRecord;
  summary: string;
  message: ThreadMessage;
  method: "deterministic";
}> {
  return apiJson(`/api/threads/${encodeURIComponent(id)}/compact`, {
    method: "POST",
    body: JSON.stringify(agent ? { agent } : {})
  });
}

export function fetchHandoffPreview(
  id: string, to: AccountAgentId, intent: HandoffIntentMode, signal?: AbortSignal
): Promise<HandoffSeamPayload> {
  const query = new URLSearchParams({ to, intent });
  return apiJson(`/api/threads/${encodeURIComponent(id)}/handoff-preview?${query}`, { signal });
}
