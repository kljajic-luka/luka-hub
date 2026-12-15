import type { DigestView, SayBackCard, SayBackState } from "../types/brief.ts";
import type { BrainSyncResult, BrainSyncStatus } from "../types/context.ts";
import type { ResearchRunRecord, ResearchRunsResponse } from "../types/hub.ts";
import type { ThreadMessage } from "../types/messages.ts";
import { apiJson } from "./client.ts";

export async function fetchBrainSyncStatus(): Promise<BrainSyncStatus> {
  const data = await apiJson<{ status: BrainSyncStatus }>("/api/brain/sync");
  return data.status;
}

export async function triggerBrainSync(payload: {
  action: "status" | "pull" | "push" | "sync";
  commitMessage?: string;
  confirmPush?: boolean;
}): Promise<BrainSyncResult> {
  return apiJson<BrainSyncResult>("/api/brain/sync", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchResearchRuns(threadId: string): Promise<ResearchRunsResponse> {
  return apiJson<ResearchRunsResponse>(`/api/research/runs?threadId=${encodeURIComponent(threadId)}`);
}

export async function collectResearchRun(
  runId: string
): Promise<{ run: ResearchRunRecord; weeklyRuns: number }> {
  return apiJson<{ run: ResearchRunRecord; weeklyRuns: number }>(
    `/api/research/runs/${encodeURIComponent(runId)}/collect`,
    { method: "POST" }
  );
}

// ---- Memory files and the memory journal (ADR 0048 D5) ----

export type MemoryWriteSource = "edit" | "state" | "idea" | "adr" | "lesson" | "decision" | "capture" | "review";

export interface MemoryJournalView {
  id: string;
  at: string;
  threadId: string | null;
  source: MemoryWriteSource;
  layer: "global" | "project";
  relPath: string;
  created: boolean;
  charsDelta: number;
  undone: boolean;
}

export async function fetchMemoryFile(opts: {
  workspaceId: string;
  layer: "global" | "project";
  path: string;
}): Promise<{ exists: boolean; content: string }> {
  const q = new URLSearchParams({ workspaceId: opts.workspaceId, layer: opts.layer, path: opts.path });
  return apiJson(`/api/context/memory-file?${q.toString()}`);
}

export async function saveMemoryFile(payload: {
  workspaceId: string;
  threadId?: string | null;
  layer: "global" | "project";
  path: string;
  content: string;
}): Promise<{ entry: MemoryJournalView | null }> {
  return apiJson("/api/context/memory-file", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function fetchMemoryJournal(workspaceId: string, since?: string | null): Promise<{ entries: MemoryJournalView[] }> {
  const q = new URLSearchParams({ workspaceId });
  if (since) q.set("since", since);
  return apiJson(`/api/context/journal?${q.toString()}`);
}

export async function undoMemoryWrite(id: string): Promise<{ entry: MemoryJournalView }> {
  return apiJson(`/api/context/journal/${encodeURIComponent(id)}/undo`, { method: "POST" });
}

/** Allow or block one of a repo's hooks or MCP servers for Claude turns (ADR 0051 decision 4). */
export async function decideRepoGuard(messageId: string, itemId: string, decision: "allow" | "block"): Promise<{ message: ThreadMessage }> {
  return apiJson("/api/repo-guard/decide", {
    method: "POST",
    body: JSON.stringify({ messageId, itemId, decision })
  });
}

// ---------------------------------------------------------------------------
// End-of-Walk Say-Back (ADR 0042 decision 8)

export async function fetchSayBack(threadId: string): Promise<SayBackState> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/say-back`);
}

export async function startSayBack(threadId: string): Promise<SayBackCard> {
  const data = await apiJson<{ card: SayBackCard }>(`/api/threads/${encodeURIComponent(threadId)}/say-back`, {
    method: "POST",
    body: "{}"
  });
  return data.card;
}

export async function sayBackAction(threadId: string, action: "file" | "revert", key: string): Promise<SayBackCard> {
  const data = await apiJson<{ card: SayBackCard }>(
    `/api/threads/${encodeURIComponent(threadId)}/say-back/${action}`,
    { method: "POST", body: JSON.stringify({ key }) }
  );
  return data.card;
}

// ---------------------------------------------------------------------------
// The Sunday review (ADR 0042 decisions 8 and 10)

export async function fetchBrainDigest(force = false): Promise<DigestView> {
  return apiJson(`/api/brain/digest${force ? "?force=1" : ""}`);
}

export async function markBrainDigestSeen(shown: number): Promise<void> {
  await apiJson("/api/brain/digest/seen", { method: "POST", body: JSON.stringify({ shown }) });
}

export async function brainDigestAction(id: string, action: "accept" | "edit" | "drop", statement?: string): Promise<DigestView> {
  return apiJson(`/api/brain/digest/${encodeURIComponent(id)}/${action}`, {
    method: "POST",
    body: JSON.stringify(statement !== undefined ? { statement } : {})
  });
}

export async function undoBrainDigestAction(actionId: string): Promise<DigestView> {
  return apiJson("/api/brain/digest/undo", { method: "POST", body: JSON.stringify({ actionId }) });
}

export type ClaudeStatus = {
  state: "unavailable" | "ready" | "confirm" | "missing" | "blocked" | "waiting" | "unknown";
  id?: string; url?: string; sent?: boolean; expires?: number; email?: string; failure?: string;
};

export function claudeConnection(owner: string, action: string, id?: string, value?: string) {
  return apiJson<ClaudeStatus>("/api/accounts/claude/connection", {
    method: "POST", cache: "no-store", referrerPolicy: "same-origin", redirect: "error", signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ owner, action, id, value })
  });
}
