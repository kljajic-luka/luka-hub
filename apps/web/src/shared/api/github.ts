import type { BranchPrInfo } from "../types/branchPr.ts";
import { apiJson } from "./client.ts";

// ---- Branch Pull Requests (ADR 0039) ----

export type { BranchPrInfo, PrCheckStatus } from "../types/branchPr.ts";

export async function fetchBranchPr(workspaceId: string, threadId?: string | null): Promise<{
  branch: string;
  pr: BranchPrInfo | null;
}> {
  const params = new URLSearchParams({ workspaceId });
  if (threadId) params.set("threadId", threadId);
  return apiJson(`/api/git/pr?${params.toString()}`);
}

export async function publishBranchPr(payload: {
  workspaceId: string;
  threadId?: string | null;
  title?: string;
  body?: string;
  draft?: boolean;
}): Promise<{
  workspaceId: string;
  threadId: string | null;
  created: boolean;
  branch: string;
  pr: BranchPrInfo;
}> {
  return apiJson("/api/git/pr/publish", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function mergeBranchPr(payload: {
  workspaceId: string;
  threadId?: string | null;
  prNumber?: number;
  reviewed?: {head: string; base: string; checks: string};
  waitForChecks?: boolean;
}): Promise<{
  workspaceId: string;
  threadId: string | null;
  status: "merged" | "auto_merge_enabled" | "pending";
  branch: string;
  pr: BranchPrInfo;
  message: string;
}> {
  return apiJson("/api/git/pr/merge", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}
