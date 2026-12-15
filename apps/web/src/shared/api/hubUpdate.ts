import type { HubUpdateState } from "../types/hub.ts";
import type { ProjectCompany } from "../types/projectCompany.ts";
import { apiJson } from "./client.ts";

// ---- One-tap hub update (ADR 0028) ----

export type HubUpdateStateOrOff = HubUpdateState | { enabled: false };

export async function fetchHubUpdate(): Promise<HubUpdateStateOrOff> {
  return apiJson<HubUpdateStateOrOff>("/api/hub/update");
}

export async function checkHubUpdate(): Promise<HubUpdateState> {
  return apiJson<HubUpdateState>("/api/hub/update/check", { method: "POST" });
}

export async function applyHubUpdate(): Promise<HubUpdateState> {
  return apiJson<HubUpdateState>("/api/hub/update", { method: "POST" });
}

export async function fetchCompany(): Promise<{ enabled: boolean; projects: ProjectCompany[] }> {
  return apiJson<{ enabled: boolean; projects: ProjectCompany[] }>("/api/company");
}

export async function decideProposal(project: string, id: number, decision: "go" | "later" | "never"): Promise<ProjectCompany> {
  const res = await apiJson<{ project: ProjectCompany }>(`/api/company/${encodeURIComponent(project)}/findings/${id}/decision`, {
    method: "POST",
    body: JSON.stringify({ decision })
  });
  return res.project;
}

export async function rollbackHubUpdate(to: string): Promise<HubUpdateState> {
  return apiJson<HubUpdateState>("/api/hub/update/rollback", { method: "POST", body: JSON.stringify({ to }) });
}

/** The server's boot id: a new one means it restarted. Public, so it works mid-restart. */
export async function fetchHealthBoot(): Promise<string | null> {
  const res = await fetch("/api/health", { cache: "no-store" });
  if (!res.ok) return null;
  const data = (await res.json()) as { boot?: string };
  return data.boot ?? null;
}
