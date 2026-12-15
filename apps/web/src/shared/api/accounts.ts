import type { AccountAgentId, AccountSnapshot, AddAgyAccountResult, EffortLevel } from "../types/accounts.ts";
import type { SwitchCapacityResult } from "../types/workspace.ts";
import { apiJson } from "./client.ts";

// ---- Subscription accounts ----

export async function fetchAccounts(): Promise<AccountSnapshot[]> {
  return (await apiJson<{ accounts: AccountSnapshot[] }>("/api/accounts")).accounts ?? [];
}

export interface BackgroundSpendRow {
  agent: string;
  kind: string;
  calls: number;
  /** Null when no call reported its tokens. */
  tokens: number | null;
  models: string[];
}

/** The hub's own model calls today, by engine and kind. */
export async function fetchBackgroundSpend(): Promise<BackgroundSpendRow[]> {
  return (await apiJson<{ rows: BackgroundSpendRow[] }>("/api/usage/background")).rows;
}

export async function refreshAccount(agent: AccountAgentId): Promise<AccountSnapshot> {
  return apiJson<AccountSnapshot>(`/api/accounts/${agent}/refresh`, { method: "POST" });
}

export function setAutoStart(agent: AccountAgentId, enabled: boolean) {
  return apiJson<AccountSnapshot>(`/api/accounts/${agent}/reset-check`, {
    method: "PUT",
    body: JSON.stringify({ enabled, automatic: true, includedOnly: enabled, personalQuotaProfile: agent === "codex" && enabled })
  });
}

export async function saveAccountSelection(
  agent: AccountAgentId,
  selection: { model?: string; effort?: EffortLevel | null },
  threadId?: string
): Promise<AccountSnapshot> {
  return apiJson<AccountSnapshot>(`/api/accounts/${agent}/selection`, {
    method: "PUT",
    body: JSON.stringify({ ...selection, threadId })
  });
}

/** ADR 0013: run agy turns on this Google account (only on Luka's click). */
export async function setActiveAgyAccount(slot: number): Promise<AccountSnapshot> {
  return apiJson<AccountSnapshot>("/api/accounts/antigravity/active-account", {
    method: "PUT",
    body: JSON.stringify({ slot })
  });
}

/** ADR 0013: prepare the next account folder and open agy's sign-in in Terminal. */
export async function addAgyAccount(slot?: number): Promise<AddAgyAccountResult> {
  return apiJson<AddAgyAccountResult>("/api/accounts/antigravity/add-account", {
    method: "POST",
    body: JSON.stringify(slot ? { slot } : {})
  });
}

/**
 * Smart Capacity Switcher (ADR 0012 + 0013): agy pool hop or Google account switch in
 * place, or a compacted cross-agent handoff.
 */
export async function switchThreadCapacity(
  threadId: string,
  opts: { targetAgent: AccountAgentId; model?: string; effort?: EffortLevel | null; account?: number }
): Promise<SwitchCapacityResult> {
  return apiJson<SwitchCapacityResult>(`/api/threads/${encodeURIComponent(threadId)}/switch-capacity`, {
    method: "POST",
    body: JSON.stringify(opts)
  });
}
