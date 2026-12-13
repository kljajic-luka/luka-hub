import type { AccountAgentId, AccountSnapshot, AgyAccountInfo, EffortLevel, QuotaWindow, ThreadMessage } from "../types.ts";

/**
 * Smart Capacity Switcher (ADR 0012 + 0013): when the selected quota pool runs low, rank
 * the ways to keep going: another agy pool, another of Luka's Google accounts, or a
 * handoff to the other agent. Pure functions so the banner and the header popover agree,
 * and so the ranking is unit tested. Nothing here switches by itself.
 */

/** Show the switcher at or below this much 5-hour quota left (>= 85% used). */
export const LOW_REMAINING = 0.15;
/** Another agy pool must have more than this left on its 5-hour window to be offered. */
export const POOL_HOP_MIN_REMAINING = 0.25;
/** A pool with less than this left on its weekly window is not worth hopping to. */
const WEEK_MIN_REMAINING = 0.1;
/** 1 - 0.85 is 0.15000000000000002 in floating point; exactly 85% used must still count as low. */
const EPSILON = 1e-9;

/** Tie-break bonuses (ADR 0013, decision 5): most room left wins; keeping the conversation breaks ties. */
const SAME_CONVERSATION_BONUS = 0.05;
const TRIES_SAME_CONVERSATION_BONUS = 0.03;
const SAME_POOL_BONUS = 0.02;

function isLow(remaining: number): boolean {
  return remaining <= LOW_REMAINING + EPSILON;
}

export type CapacityOptionKind = "pool_hop" | "account_switch" | "cross_agent";

export interface CapacityOption {
  id: string;
  kind: CapacityOptionKind;
  label: string;
  detail: string;
  /** Agent the thread continues on. */
  targetAgent: AccountAgentId;
  model?: string;
  effort?: EffortLevel | null;
  /** Google account slot agy should run on (ADR 0013). */
  account?: number;
  /** 0..1 of the 5-hour window left on the target pool; null when there is no reading. */
  remaining: number | null;
  /** Shown as a hint only. Never offered as an action. */
  disabled?: boolean;
  recommended?: boolean;
}

export interface CapacityTrigger {
  reason: "low" | "rate_limited";
  agent: AccountAgentId;
  groupName: string | null;
  /** The active Google account's badge (A1 or A3) for Antigravity; null on the host login. */
  accountLabel: string | null;
  /** 5-hour remaining on the active pool, when known. */
  remaining: number | null;
  /** Dismissal is per quota window (low) or per failed turn (rate limited). */
  dismissKey: string;
}

/** Fraction left in a window. A window that rolled over since the reading is full again. */
export function windowRemaining(w: QuotaWindow | undefined, now = Date.now()): number | null {
  if (!w) return null;
  const reset = w.resetsAt ? Date.parse(w.resetsAt) : Number.NaN;
  if (Number.isFinite(reset) && reset <= now) return 1;
  return Math.min(1, Math.max(0, 1 - w.usedFraction));
}

/**
 * Antigravity's check is free, so a pick re-reads it live. Claude is re-read live only when
 * the server promises the prompt-free read (`readOnlyRefresh`) and no run is going; an older
 * server offering a paid probe must only get a snapshot request.
 */
export function quotaRefreshOnPick(opts: {
  agent: string;
  snapshot: AccountSnapshot | undefined;
  busy?: boolean;
  now?: number;
}): "live" | "reload" | "none" {
  if (opts.agent === "antigravity") return "live";
  if (opts.agent !== "claude") return "none";
  return opts.snapshot?.quota.readOnlyRefresh && !opts.busy ? "live" : "reload";
}

function group(snap: AccountSnapshot, name: string | null | undefined) {
  return snap.quota.groups.find((g) => g.name === name) ?? null;
}

function groupRemaining(snap: AccountSnapshot, name: string | null | undefined, now: number) {
  const g = group(snap, name);
  return {
    five: windowRemaining(g?.windows.find((w) => w.window === "5h"), now),
    week: windowRemaining(g?.windows.find((w) => w.window === "week"), now)
  };
}

export function pct(fraction: number): number {
  return Math.round(fraction * 100);
}

export function shortPoolName(name: string): string {
  return name.replace(/\s+models?$/i, "").replace(/\s+and\s+/i, " & ").trim() || name;
}

/** Codex is never a capacity target of its own (picked by hand, kickoff slice 2); from Codex the way out is Claude. */
function otherAgent(agent: AccountAgentId): AccountAgentId {
  return agent === "claude" ? "antigravity" : "claude";
}

/** The active Google account's row, when one is picked. */
export function activeAgyAccount(snap: AccountSnapshot | undefined): AgyAccountInfo | null {
  return snap?.agyAccounts?.find((a) => a.active) ?? null;
}

/** The agy snapshot as seen from another account: same models, that account's quota. */
function viewOf(agy: AccountSnapshot, account: AgyAccountInfo): AccountSnapshot {
  return { ...agy, quota: account.quota };
}

/** A pool worth moving to: real room on the 5-hour window and some weekly room. */
function hasRoom(five: number | null, week: number | null): five is number {
  return five !== null && five > POOL_HOP_MIN_REMAINING && !(week !== null && week < WEEK_MIN_REMAINING);
}

function displayName(agent: AccountAgentId, accounts: AccountSnapshot[]): string {
  return accounts.find((a) => a.agent === agent)?.displayName ?? (agent === "claude" ? "Claude Code" : agent === "codex" ? "Codex" : "Antigravity");
}

/** The usage signal on the latest assistant turn, when it ended on a quota limit. */
export function isQuotaError(msg: ThreadMessage | undefined): boolean {
  const usage = msg?.metadata?.usage;
  if (!usage) return false;
  return usage.code === "rate_limited" || usage.code === "quota_exceeded" || usage.status === "rate_limited";
}

/**
 * Whether the switcher should show for the selected agent: its active pool is at or
 * below 15% on the 5-hour window, or the thread's latest turn on it hit a quota limit.
 */
export function capacityTrigger(opts: {
  accounts: AccountSnapshot[] | null;
  selectedAgent: string;
  threadId?: string | null;
  messages?: ThreadMessage[];
  now?: number;
}): CapacityTrigger | null {
  const agent = opts.selectedAgent;
  if (agent !== "claude" && agent !== "antigravity" && agent !== "codex") return null;
  const snap = opts.accounts?.find((a) => a.agent === agent);
  const now = opts.now ?? Date.now();
  const activeGroup = snap?.quota.activeGroup ?? null;
  const remaining = snap ? groupRemaining(snap, activeGroup, now).five : null;
  const accountLabel = agent === "antigravity" ? (activeAgyAccount(snap)?.label ?? null) : null;

  const lastAssistant = [...(opts.messages ?? [])].reverse().find((m) => m.role === "assistant");
  if (lastAssistant && lastAssistant.agent === agent && isQuotaError(lastAssistant)) {
    return {
      reason: "rate_limited",
      agent,
      groupName: activeGroup,
      accountLabel,
      remaining,
      dismissKey: `rl:${opts.threadId ?? "none"}:${lastAssistant.id}`
    };
  }

  if (snap && remaining !== null && isLow(remaining)) {
    const five = group(snap, activeGroup)?.windows.find((w) => w.window === "5h");
    return {
      reason: "low",
      agent,
      groupName: activeGroup,
      accountLabel,
      remaining,
      dismissKey: `low:${agent}${accountLabel ? `:${accountLabel}` : ""}:${activeGroup ?? "-"}:${five?.resetsAt ?? "-"}`
    };
  }
  return null;
}

/** Prefer a strong general model in a pool: Opus, then Sonnet/Pro, else the first listed. */
function pickModelForPool(snap: AccountSnapshot, poolName: string) {
  const models = snap.models.filter((m) => m.quotaGroup === poolName);
  return (
    models.find((m) => /opus/i.test(m.label)) ??
    models.find((m) => /sonnet|pro\b/i.test(m.label)) ??
    models[0] ??
    null
  );
}

function effortFor(model: { efforts: EffortLevel[]; defaultEffort?: EffortLevel }): EffortLevel | null {
  return model.efforts.length > 0 ? (model.defaultEffort ?? null) : null;
}

function cleanModelLabel(label: string): string {
  return label.replace(/\s*\([^)]*\)\s*$/, "");
}

/**
 * Ranked ways to keep going, most 5-hour room first, the first one marked recommended.
 * Options that keep the same agy conversation get a small tie-break bonus (ADR 0013).
 * Only options with real capacity (or no reading yet, for Claude) are returned.
 */
export function rankCapacityOptions(opts: {
  accounts: AccountSnapshot[] | null;
  selectedAgent: string;
  /** Cross-agent handoff needs a thread to compact and carry over. */
  hasThread: boolean;
  /** Whether an agent can run on this hub (telemetry `available`). Defaults to yes. */
  isAgentAvailable?: (agent: AccountAgentId) => boolean;
  now?: number;
}): CapacityOption[] {
  const accounts = opts.accounts ?? [];
  const from = opts.selectedAgent;
  if (from !== "claude" && from !== "antigravity" && from !== "codex") return [];
  const now = opts.now ?? Date.now();
  const available = opts.isAgentAvailable ?? (() => true);
  const scored: Array<CapacityOption & { score: number }> = [];

  const agy = accounts.find((a) => a.agent === "antigravity");
  const otherAgyAccounts = (agy?.agyAccounts ?? []).filter((a) => a.signedIn && !a.active);

  // Path A: another quota pool on the same Google account, same `agy --conversation`.
  if (from === "antigravity" && agy) {
    for (const g of agy.quota.groups) {
      if (g.name === agy.quota.activeGroup) continue;
      const { five, week } = groupRemaining(agy, g.name, now);
      if (!hasRoom(five, week)) continue;
      const model = pickModelForPool(agy, g.name);
      if (!model) continue;
      scored.push({
        id: `pool:${g.name}`,
        kind: "pool_hop",
        label: `Switch to ${cleanModelLabel(model.label)}`,
        detail: `in agy · ${pct(five)}% 5h left · same session`,
        targetAgent: "antigravity",
        model: model.id,
        effort: effortFor(model),
        remaining: five,
        score: five + SAME_CONVERSATION_BONUS
      });
    }
  }

  // Path A2 (ADR 0013): another of Luka's Google accounts, best pool there; the next
  // turn tries to resume the same conversation, else continues with a handoff brief.
  if (from === "antigravity" && agy) {
    for (const account of otherAgyAccounts) {
      const view = viewOf(agy, account);
      let best: { name: string; five: number; score: number } | null = null;
      for (const g of account.quota.groups) {
        const { five, week } = groupRemaining(view, g.name, now);
        if (!hasRoom(five, week)) continue;
        const score = five + (g.name === agy.quota.activeGroup ? SAME_POOL_BONUS : 0);
        if (!best || score > best.score) best = { name: g.name, five, score };
      }
      if (!best) continue;
      const samePool = best.name === agy.quota.activeGroup;
      const model = samePool ? null : pickModelForPool(agy, best.name);
      if (!samePool && !model) continue;
      scored.push({
        id: `account:${account.slot}`,
        kind: "account_switch",
        label: `Switch to ${account.label}${model ? ` · ${cleanModelLabel(model.label)}` : ""}`,
        detail: `${account.email ?? "Google account"} · ${shortPoolName(best.name)} ${pct(best.five)}% 5h left · tries same conversation`,
        targetAgent: "antigravity",
        account: account.slot,
        ...(model ? { model: model.id, effort: effortFor(model) } : {}),
        remaining: best.five,
        score: best.score + TRIES_SAME_CONVERSATION_BONUS
      });
    }
  }

  // Path B: compacted handoff to the other agent in the same thread and worktree.
  const to = otherAgent(from);
  const toSnap = accounts.find((a) => a.agent === to);
  if (opts.hasThread && toSnap && available(to)) {
    let poolName = toSnap.quota.activeGroup;
    let { five, week } = groupRemaining(toSnap, poolName, now);
    let model: string | undefined;
    let effort: EffortLevel | null | undefined;
    let account: AgyAccountInfo | undefined;
    if (to === "antigravity") {
      // Land on the agy pool with the most room, on any signed-in account.
      const candidates: Array<{ name: string; five: number; week: number | null; account?: AgyAccountInfo }> = [];
      for (const g of toSnap.quota.groups) {
        const r = groupRemaining(toSnap, g.name, now);
        if (r.five !== null) candidates.push({ name: g.name, five: r.five, week: r.week });
      }
      for (const acc of otherAgyAccounts) {
        for (const g of acc.quota.groups) {
          const r = groupRemaining(viewOf(toSnap, acc), g.name, now);
          if (r.five !== null) candidates.push({ name: g.name, five: r.five, week: r.week, account: acc });
        }
      }
      let best: (typeof candidates)[number] | null = null;
      for (const c of candidates) {
        if (c.week !== null && c.week < WEEK_MIN_REMAINING) continue;
        if (!best || c.five > best.five) best = c;
      }
      if (best && (best.name !== poolName || best.account)) {
        const m = best.name === poolName ? null : pickModelForPool(toSnap, best.name);
        if (m || best.name === poolName) {
          if (m) {
            model = m.id;
            effort = effortFor(m);
          }
          poolName = best.name;
          five = best.five;
          week = best.week;
          account = best.account;
        }
      }
    }
    const exhausted = (five !== null && isLow(five)) || (week !== null && week < WEEK_MIN_REMAINING);
    if (!exhausted) {
      const name = displayName(to, accounts);
      const poolText = to === "antigravity" && poolName && toSnap.quota.groups.length > 1 ? ` · ${shortPoolName(poolName)}` : "";
      scored.push({
        id: `agent:${to}`,
        kind: "cross_agent",
        label: `Hand off to ${name}${account ? ` · ${account.label}` : ""}`,
        detail:
          five === null
            ? `same thread & worktree · no recent usage reading`
            : `same thread & worktree${poolText} · ${pct(five)}% 5h left`,
        targetAgent: to,
        ...(model ? { model } : {}),
        ...(effort !== undefined ? { effort } : {}),
        ...(account ? { account: account.slot } : {}),
        remaining: five,
        // A compaction costs a little context fidelity; an unknown reading ranks mid-way.
        score: five ?? 0.3
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  let recommended = false;
  return scored.map((entry) => {
    const opt: CapacityOption = { ...entry };
    delete (opt as Partial<typeof entry>).score;
    if (!opt.disabled && !recommended) {
      recommended = true;
      opt.recommended = true;
    }
    return opt;
  });
}

/**
 * What the strip above the composer shows (agents plan, slice d). After a turn that stopped on
 * a limit, the card at that turn offers the other engines, so the strip keeps only the moves
 * inside the same engine and hides when there are none. When a pool is only low and nothing
 * here has room, the strip names the engine that does instead of saying nothing has room.
 */
export function capacityBanner(
  trigger: CapacityTrigger,
  options: CapacityOption[],
  /** The engine with the most room besides this one; `left` is null with no reading. */
  elsewhere: { name: string; left: number | null } | null
): { show: boolean; options: CapacityOption[]; note: string } {
  const open = options.filter((o) => !o.disabled);
  if (trigger.reason === "rate_limited") {
    const inside = open.filter((o) => o.kind !== "cross_agent").map((o, i) => ({ ...o, recommended: i === 0 }));
    return { show: inside.length > 0, options: inside, note: "Keep working in this thread:" };
  }
  if (open.length > 0) return { show: true, options: open, note: "Keep working in this thread:" };
  return {
    show: true,
    options: [],
    note: !elsewhere
      ? "No engine has room right now."
      : elsewhere.left === null
        ? `${elsewhere.name} is available; the hub has no usage reading for it.`
        : `${elsewhere.name} has room, ${pct(elsewhere.left)}% left.`
  };
}

// ---- Dismissals: per quota window / failed turn, kept for this browser session ----

const DISMISS_STORAGE_KEY = "luka-hub.capacityDismissed";
const MAX_DISMISSED = 50;

export function loadDismissedCapacityKeys(storage: Pick<Storage, "getItem"> | null = safeSessionStorage()): string[] {
  try {
    const raw = storage?.getItem(DISMISS_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

export function saveDismissedCapacityKeys(
  keys: string[],
  storage: Pick<Storage, "setItem"> | null = safeSessionStorage()
): void {
  try {
    storage?.setItem(DISMISS_STORAGE_KEY, JSON.stringify(keys.slice(-MAX_DISMISSED)));
  } catch {
    // Private mode or quota: the dismissal still holds in memory.
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}
