// ---- Subscription accounts (usage windows + model/thinking pickers) ----

export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max";
export type AccountAgentId = "claude" | "antigravity" | "codex";

export interface QuotaWindow {
  window: "5h" | "week";
  /** 0..1 of the window used, as the provider reported it. */
  usedFraction: number;
  resetsAt: string | null;
  status?: string;
}

export interface AccountModelOption {
  id: string;
  label: string;
  detail?: string;
  efforts: EffortLevel[];
  defaultEffort?: EffortLevel;
  quotaGroup?: string;
}

export interface AccountQuota {
  readOnlyRefresh?: boolean;
  source: "live" | "last_run" | "none";
  observedAt: string | null;
  groups: Array<{ name: string; windows: QuotaWindow[] }>;
  activeGroup: string | null;
  note?: string;
  error?: string;
  refreshCost?: string;
}

export interface AccountSnapshot {
  resetCheck?: { history?: { at: string; event: string }[]; recovering?: boolean; intervalMinutes?: number; automatic: boolean; enabled: boolean; lastReset: string | null; checkAt: string | null; result: string | null; available: boolean };
  agent: AccountAgentId;
  displayName: string;
  quota: AccountQuota;
  models: AccountModelOption[];
  selection: { model: string; effort: EffortLevel | null; revision?: number };
  cliDefault: { model: string; label: string; effort: EffortLevel | null } | null;
  modelsError?: string;
  /**
   * Antigravity only (ADR 0013): Luka's Google accounts, one row per set-up slot.
   * `quota` above is the active account's (or the host login's when none is active).
   */
  agyAccounts?: AgyAccountInfo[];
  /** Slot agy turns run on; null = the host's own login. */
  activeAccount?: number | null;
}

export interface AgyAccountInfo {
  slot: number;
  /** A1 or A3. */
  label: string;
  email: string | null;
  signedIn: boolean;
  active: boolean;
  quota: AccountQuota;
}

export interface AddAgyAccountResult {
  slot: number;
  label: string;
  /** Run this in a terminal if the hub could not open Terminal. */
  command: string;
  opened: boolean;
  snapshot: AccountSnapshot;
}

/** What `GET /api/threads/:id/quota-wall/:messageId` returns. */
export interface QuotaWallView {
  agent: string;
  window: "5h" | "week";
  /** When the limit reopens (ISO); null when nothing says. */
  resetAt: string | null;
  /** False when the time is an older reading or only the error's own words. */
  confirmed: boolean;
  passed: boolean;
  /** Why the hub cannot wait for this reset; null when it can. */
  waitNote: string | null;
  wait: {
    id: string;
    state: "waiting" | "running" | "done" | "failed" | "missed" | "cancelled" | "unknown";
    /** When the hub sends it (ms). */
    dueAt: number;
    result: string | null;
  } | null;
  /** The request as it is sent again, per engine. Empty when the hub found no request. */
  prompts: Partial<Record<AccountAgentId, string>>;
}
