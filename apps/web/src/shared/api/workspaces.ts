import type {
  AuthIdentity, CommandIssue, CommandRunRecord, DiscoveredRepo, ProjectColor, ThreadRecord, WorkspaceRolePaths, WorkspaceWithMeta
} from "../types/workspace.ts";
import { apiJson } from "./client.ts";

export async function fetchMe(): Promise<AuthIdentity> {
  return (await fetchMeWithPolicy()).identity;
}

export interface HubPolicy {
  /** Every agent turn runs in Edit with full permissions; the Ask/Edit toggle is hidden. */
  alwaysEdit: boolean;
  /** Test-only flag enabling the attachments workflow (default false). */
  attachments: boolean;
  /** Files stand in the words of a finished reply instead of a card under it (ADR 0082, default false). */
  filesInReply: boolean;
}

export async function fetchMeWithPolicy(): Promise<{ identity: AuthIdentity; policy: HubPolicy }> {
  const data = await apiJson<{ identity: AuthIdentity; policy?: Partial<HubPolicy> }>("/api/me");
  return {
    identity: data.identity,
    policy: {
      alwaysEdit: Boolean(data.policy?.alwaysEdit),
      attachments: Boolean(data.policy?.attachments),
      filesInReply: Boolean(data.policy?.filesInReply)
    }
  };
}

export async function fetchWorkspaces(discover = true): Promise<{
  workspaces: WorkspaceWithMeta[];
  discovered: DiscoveredRepo[];
}> {
  const query = discover ? "?discover=1" : "";
  const data = await apiJson<{
    workspaces: WorkspaceWithMeta[];
    discovered?: DiscoveredRepo[];
  }>(`/api/workspaces${query}`);
  return {
    workspaces: data.workspaces,
    discovered: data.discovered ?? []
  };
}

export async function registerWorkspace(payload: {
  path: string;
  name?: string;
  defaultAgent?: string;
}): Promise<WorkspaceWithMeta> {
  const data = await apiJson<{ workspace: WorkspaceWithMeta }>("/api/workspaces", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  return data.workspace;
}

/** Day one: turns an intention into a repo + workspace + kickoff thread (server seeds STATE.md). */
export async function createProject(payload: {
  intention: string;
  name?: string;
  defaultAgent?: string;
}): Promise<{
  workspace: WorkspaceWithMeta;
  thread: ThreadRecord;
  kickoffPrompt: string;
}> {
  return apiJson("/api/projects", { method: "POST", body: JSON.stringify(payload) });
}

/** Saves a repo workspace's file map; `null` resets it to the preset or hub conventions. */
export async function updateWorkspaceRoles(
  id: string,
  roles: WorkspaceRolePaths | null
): Promise<WorkspaceWithMeta> {
  const data = await apiJson<{ workspace: WorkspaceWithMeta }>(
    `/api/workspaces/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ roles })
    }
  );
  return data.workspace;
}

/** Sets the project's optional sidebar dot (ADR 0048 B1); `null` clears it. */
export async function updateWorkspaceColor(id: string, color: ProjectColor | null): Promise<WorkspaceWithMeta> {
  const data = await apiJson<{ workspace: WorkspaceWithMeta }>(`/api/workspaces/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ color })
  });
  return data.workspace;
}

/** Commands Luka runs from a thread's code blocks (ADR 0054). */
export async function fetchCommandRuns(threadId: string): Promise<CommandRunRecord[]> {
  return (await apiJson<{ runs: CommandRunRecord[] }>(`/api/threads/${encodeURIComponent(threadId)}/commands`)).runs;
}

export async function startCommandRun(
  threadId: string,
  payload: { source: string; command: string; confirmed: boolean }
): Promise<{ run: CommandRunRecord } | { needs: CommandIssue }> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/commands`, { method: "POST", body: JSON.stringify(payload) });
}

/** Answers when there is output after `after`, when the run ended, or after about 20 s. */
export async function fetchCommandOutput(id: string, after: number): Promise<{ run: CommandRunRecord; text: string; next: number }> {
  return apiJson(`/api/commands/${encodeURIComponent(id)}/output?after=${after}`);
}

export async function stopCommandRun(id: string): Promise<void> {
  await apiJson(`/api/commands/${encodeURIComponent(id)}/stop`, { method: "POST" });
}

export async function removeWorkspace(id: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/workspaces/${encodeURIComponent(id)}`, {
    method: "DELETE"
  });
}
