import type { QueuedFollowUp } from "@luka-ai-hub/core/attachments";
import type { ThreadBatonState } from "../types/agents.ts";
import type { MorningBriefRecord } from "../types/brief.ts";
import type { BtwRequest, BtwResponse } from "../types/btw.ts";
import type { PendingReviewSummary } from "../types/learning.ts";
import type { RunSnapshot } from "../types/runs.ts";
import type { ThreadRecord } from "../types/workspace.ts";
import { ApiError, apiJson } from "./client.ts";

// ---- Mascot & Side-Channel /btw ----

export async function askBtw(req: BtwRequest, signal?: AbortSignal): Promise<BtwResponse> {
  return apiJson<BtwResponse>("/api/btw", {
    method: "POST",
    body: JSON.stringify(req),
    signal
  });
}

export interface UnseenThreadUpdate {
  threadId: string;
  kind: "review" | "stopped";
  headline: string;
  finishedAt: string;
}

export interface ThreadQuestionPreview {
  threadId: string;
  question: string;
  askedAt: string;
}

export interface ThreadNameUpdate {
  threadId: string;
  title: string;
  titleSource: ThreadRecord["titleSource"];
  worktreeBranch: string | null;
  at: number;
}

/** Five-state thread status from the hub (ADR 0048 A5); threads not listed are idle. */
export type ThreadStatus = "working" | "needs-you" | "done-unreviewed" | "error" | "idle";

export interface ThreadStatusView {
  threadId: string;
  status: ThreadStatus;
  /** The wait kind ("question" or "plan") or the error in a line. */
  reason: string | null;
  since: string;
  /** While a retry of a failed run works: the failure it has not resolved yet (ADR 0075 F14). */
  failed?: string | null;
}

export async function postThreadStatus(threadId: string, event: "reviewed" | "dismissed"): Promise<void> {
  await apiJson(`/api/threads/${encodeURIComponent(threadId)}/status`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event })
  });
}

/** Craft Lab Save (ADR 0048 A6): the hub commits the tokens on a branch and opens a PR. */
export async function saveCraftLab(body: unknown): Promise<{ branch: string; url: string | null; changes: string[] }> {
  return apiJson("/api/craft/save", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

export async function fetchRunActivity() {
  return apiJson<{
    runs: RunSnapshot[];
    needsReplyThreadIds: string[];
    /** The first open question per thread waiting for Luka (ADR 0038 sidebar). */
    needsReply?: ThreadQuestionPreview[];
    threadStatuses?: ThreadStatusView[];
    /** Names the background namer wrote in the last few minutes (ADR 0038). */
    threadNames?: ThreadNameUpdate[];
    unseenUpdates: UnseenThreadUpdate[];
    batonThreads?: ThreadBatonState[];
    pendingReviewItems?: PendingReviewSummary[];
    /** Follow-ups with files that wait, in every thread (ADR 0064). Missing: the feature is off. */
    followUps?: QueuedFollowUp[];
  }>("/api/runs/active");
}

export async function markThreadReviewed(threadId: string): Promise<void> {
  await apiJson(`/api/threads/${encodeURIComponent(threadId)}/reviewed`, { method: "POST" });
}

// ---- Morning brief (ADR 0024) -------------------------------------------------

export async function fetchMorningBrief(date?: string): Promise<{ enabled: boolean; brief: MorningBriefRecord | null; revision?: number }> {
  if (!date) return apiJson("/api/morning-brief");
  try {
    const data = await apiJson<{ brief: MorningBriefRecord; revision?: number }>(`/api/morning-brief/${encodeURIComponent(date)}`);
    return { enabled: true, brief: data.brief, revision: data.revision };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { enabled: true, brief: null };
    throw error;
  }
}

export async function setMorningBriefVerdict(
  date: string,
  input: { verdict: "approved" | "edited" | "rejected"; markdown?: string; reason?: string }
): Promise<MorningBriefRecord> {
  const data = await apiJson<{ brief: MorningBriefRecord }>(`/api/morning-brief/${encodeURIComponent(date)}/verdict`, {
    method: "POST",
    body: JSON.stringify({ ...input, via: "card" })
  });
  return data.brief;
}
