import type { ContextBudgetMeta, ContextPayload } from "../types/context.ts";
import type { WorkspaceContextSummary } from "../types/workspace.ts";
import { apiJson } from "./client.ts";

export async function fetchContext(workspaceId: string): Promise<ContextPayload> {
  return apiJson<ContextPayload>(`/api/context?workspaceId=${encodeURIComponent(workspaceId)}`);
}

export async function fetchContextBundle(workspaceId: string): Promise<
  ContextBudgetMeta & { workspaceId: string; bundle: string }
> {
  return apiJson(`/api/context/bundle?workspaceId=${encodeURIComponent(workspaceId)}`);
}

export async function captureContext(payload: {
  kind: "idea" | "adr" | "state";
  workspaceId: string;
  threadId?: string;
  messageId?: string;
  content?: string;
  assist?: boolean;
  agent?: string;
  title?: string;
  body?: string;
  context?: string;
  decision?: string;
  consequences?: string;
  done?: string[];
  inFlight?: string[];
  next?: string[];
  openQuestions?: string[];
  mergeState?: boolean;
}): Promise<{
  kind: "idea" | "adr" | "state";
  workspaceId: string;
  assisted: boolean;
  distilledBy?: string;
  idea?: { path: string; filename: string };
  adr?: { number: number; filename: string; path: string };
  state?: string;
  summary: WorkspaceContextSummary;
}> {
  return apiJson("/api/context/capture", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function updateStateDirect(payload: {
  workspaceId: string;
  done: string[];
  inFlight: string[];
  next: string[];
  openQuestions: string[];
}): Promise<{ state: string; summary: WorkspaceContextSummary }> {
  return apiJson("/api/context/state", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function appendIdeaDirect(payload: {
  workspaceId: string;
  agent: string;
  title: string;
  body: string;
}): Promise<{ path: string; filename: string }> {
  return apiJson("/api/context/ideas", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function addAdrDirect(payload: {
  workspaceId: string;
  title: string;
  context: string;
  decision: string;
  consequences: string;
}): Promise<{ number: number; filename: string; path: string }> {
  return apiJson("/api/context/adr", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}
