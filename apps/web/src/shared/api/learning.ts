import type {
  CheckBuildState, DecisionRecord, DecisionStatus, LessonEvaluation, LessonProvenance, LessonRecord, LessonVersionRecord, ReviewItemRecord, ReviewItemStatus,
  SessionRetroRecord
} from "../types/learning.ts";
import type { RoleSourceView, WorkspaceContextSummary } from "../types/workspace.ts";
import { apiJson } from "./client.ts";

// ---- Decisions (with supersede history), Lessons, Distill & Review Queue, Outputs ----

export async function fetchDecisions(opts: {
  workspaceId: string;
  status?: DecisionStatus | "all";
}): Promise<{ decisions: DecisionRecord[]; source: RoleSourceView | null }> {
  const params = new URLSearchParams({ workspaceId: opts.workspaceId });
  if (opts.status) params.set("status", opts.status);
  const data = await apiJson<{ decisions: DecisionRecord[]; source?: RoleSourceView }>(
    `/api/decisions?${params.toString()}`
  );
  return { decisions: data.decisions, source: data.source ?? null };
}

export async function fetchDecisionHistory(opts: {
  workspaceId: string;
  topic: string;
}): Promise<DecisionRecord[]> {
  const params = new URLSearchParams({ workspaceId: opts.workspaceId, topic: opts.topic });
  const data = await apiJson<{ records: DecisionRecord[] }>(`/api/decisions/history?${params.toString()}`);
  return data.records;
}

export async function createDecision(payload: {
  workspaceId: string;
  topic: string;
  decision: string;
  why: string;
  supersedes?: string | null;
  changeSummary?: string | null;
  source?: string | null;
}): Promise<{
  record: DecisionRecord;
  superseded?: DecisionRecord;
  summary: WorkspaceContextSummary;
}> {
  return apiJson("/api/decisions", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchLessons(
  workspaceId: string
): Promise<{ lessons: LessonRecord[]; source: RoleSourceView | null }> {
  const data = await apiJson<{ lessons: LessonRecord[]; source?: RoleSourceView }>(
    `/api/lessons?workspaceId=${encodeURIComponent(workspaceId)}`
  );
  return { lessons: data.lessons, source: data.source ?? null };
}

export async function createLesson(payload: {
  workspaceId: string;
  title: string;
  lesson: string;
  context?: string | null;
}): Promise<{ record: LessonRecord; summary: WorkspaceContextSummary }> {
  return apiJson("/api/lessons", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchReviewItems(opts: {
  workspaceId?: string;
  threadId?: string;
  status?: ReviewItemStatus | "all";
}): Promise<ReviewItemRecord[]> {
  const params = new URLSearchParams();
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  if (opts.status) params.set("status", opts.status);
  const data = await apiJson<{ items: ReviewItemRecord[] }>(`/api/review-items?${params.toString()}`);
  return data.items;
}

export async function distillThread(opts: {
  threadId: string;
  agent?: string;
}): Promise<{
  workspaceId: string;
  threadId: string;
  distilledBy: string;
  items: ReviewItemRecord[];
}> {
  return apiJson(`/api/threads/${encodeURIComponent(opts.threadId)}/distill`, {
    method: "POST",
    body: JSON.stringify({ agent: opts.agent })
  });
}

/** End session (ADR 0025): run the session retro now. */
export async function runThreadRetro(threadId: string): Promise<{
  threadId: string;
  retro: SessionRetroRecord;
  items: ReviewItemRecord[];
}> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/retro`, { method: "POST" });
}

export async function fetchThreadRetro(threadId: string): Promise<{ threadId: string; retro: SessionRetroRecord | null }> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/retro`);
}

export async function approveReviewItem(opts: {
  id: string;
  title?: string;
  payload?: Record<string, unknown>;
}): Promise<{ item: ReviewItemRecord; written: unknown; summary: WorkspaceContextSummary }> {
  return apiJson(`/api/review-items/${encodeURIComponent(opts.id)}/approve`, {
    method: "POST",
    body: JSON.stringify({ title: opts.title, payload: opts.payload })
  });
}

export async function dropReviewItem(id: string): Promise<{ item: ReviewItemRecord }> {
  return apiJson(`/api/review-items/${encodeURIComponent(id)}/drop`, {
    method: "POST",
    body: JSON.stringify({})
  });
}

/** Add this check (ADR 0072): starts a session in that project that builds it and lands a PR. */
export async function buildLessonCheck(id: string): Promise<{ item: ReviewItemRecord; build: CheckBuildState | null; error?: string }> {
  return apiJson(`/api/lesson-checks/${encodeURIComponent(id)}/build`, { method: "POST", body: JSON.stringify({}) });
}

/** The chip's state: building, PR open, merged or needs you. */
export async function fetchLessonCheck(id: string): Promise<{ item: ReviewItemRecord; build: CheckBuildState }> {
  return apiJson(`/api/lesson-checks/${encodeURIComponent(id)}`);
}

/** A design proposal becomes a kickoff file in the thread's worktree. */
export async function saveDesignKickoff(id: string): Promise<{ item: ReviewItemRecord; written: { path: string } }> {
  return apiJson(`/api/lesson-checks/${encodeURIComponent(id)}/kickoff`, { method: "POST", body: JSON.stringify({}) });
}

export async function graduateReviewItem(opts: {
  id: string;
  target?: "agents-rule" | "verify-check";
}): Promise<{ item: ReviewItemRecord; written: unknown; summary: WorkspaceContextSummary }> {
  return apiJson(`/api/review-items/${encodeURIComponent(opts.id)}/graduate`, {
    method: "POST",
    body: JSON.stringify({ target: opts.target ?? "agents-rule" })
  });
}

export async function evaluateReviewItem(opts: {
  id: string;
  title?: string;
  payload?: Record<string, unknown>;
}): Promise<{ evaluation: LessonEvaluation; provenance: LessonProvenance }> {
  return apiJson(`/api/review-items/${encodeURIComponent(opts.id)}/evaluate`, {
    method: "POST",
    body: JSON.stringify({ title: opts.title, payload: opts.payload })
  });
}

export async function fetchLessonVersions(workspaceId?: string): Promise<{
  workspaceId: string;
  maxRules: number;
  maxTokens: number;
  active: LessonVersionRecord[];
  versions: LessonVersionRecord[];
}> {
  const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
  return apiJson(`/api/lessons/versions${qs}`);
}

export async function rollbackLessonVersion(
  versionId: string,
  reason?: string
): Promise<{
  workspaceId: string;
  rolledBack: LessonVersionRecord;
  restored: LessonVersionRecord[];
  active: LessonVersionRecord[];
  versions: LessonVersionRecord[];
}> {
  return apiJson(`/api/lessons/versions/${encodeURIComponent(versionId)}/rollback`, {
    method: "POST",
    body: JSON.stringify({ ...(reason ? { reason } : {}) })
  });
}

export async function fetchLearningMetrics(workspaceId?: string): Promise<{
  workspaceId: string | null;
  metrics: { frictionCount: number; firstPassVerifyCount: number; graduatedCheckCount: number };
}> {
  const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
  return apiJson(`/api/learning/metrics${qs}`);
}
