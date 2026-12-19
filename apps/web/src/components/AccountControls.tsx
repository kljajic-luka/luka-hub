import { newerSelection, selectionWrites } from "../utils/selectionWrites.ts";
import { ClaudeRecovery } from "./ClaudeConnection.tsx";
import * as Popover from "@radix-ui/react-popover";
import { Brain, Check, ChevronDown, Loader2, Plus, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addAgyAccount as addAgyAccountRequest,
  fetchAccounts,
  refreshAccount,
  saveAccountSelection,
  setAutoStart,
  setActiveAgyAccount
} from "../api.ts";
import type { CapacityOption } from "../utils/capacity.ts";
import type { ModelChangeHint } from "../utils/sendHints.ts";
import { activeAgyAccount, pct, quotaRefreshOnPick } from "../utils/capacity.ts";
import { USAGE_STALE_MS, usageSignal } from "../utils/usageWarning.ts";
import { BackgroundSpend } from "./BackgroundSpend.tsx";
import { CapacityOptionIcon } from "./CapacitySwitcherBanner.tsx";
import type {
  AccountAgentId,
  AccountModelOption,
  AccountSnapshot,
  AddAgyAccountResult,
  AgyAccountInfo,
  EffortLevel,
  ThreadRecord,
  QuotaWindow
} from "../types.ts";

/**
 * Subscription usage + model/thinking pickers (ADR 0008).
 * - UsageStrip: the selected account's 5-hour and weekly bars above the composer.
 * - ModelPicker / ThinkingPicker: composer chips; the pick is saved on the hub, so
 *   every device can restore the thread's next model and thinking level.
 * - AccountUsageList: every account and quota group, for the agent menu and the strip popover.
 * Every percentage is the provider's own number; nothing here estimates usage.
 */

export const EFFORT_ORDER: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];
export const EFFORT_LABEL: Record<EffortLevel, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max"
};
const EFFORT_SHORT: Record<EffortLevel, string> = {
  low: "Low",
  medium: "Med",
  high: "High",
  xhigh: "XHigh",
  max: "Max"
};
const EFFORT_HINT: Record<EffortLevel, string> = {
  low: "Quick answers, lightest on quota",
  medium: "Balanced",
  high: "Thinks longer on hard problems",
  xhigh: "Deep reasoning, uses more quota",
  max: "Longest thinking, heaviest on quota"
};

/** Engines with a subscription account: usage bars, model and thinking pickers, capacity switch. */
export function isAccountAgent(agent: string | null | undefined): agent is AccountAgentId {
  return agent === "claude" || agent === "antigravity" || agent === "codex";
}

// ---- data hook -----------------------------------------------------------

export interface AccountsState {
  accounts: AccountSnapshot[] | null;
  refreshing: AccountAgentId | null;
  refresh: (agent: AccountAgentId) => Promise<void>;
  select: (agent: AccountAgentId, pick: { model?: string; effort?: EffortLevel | null }) => Promise<void>;
  savePair: (agent: AccountAgentId, pair: Pick<AccountSnapshot["selection"], "model" | "effort">) => Promise<AccountSnapshot["selection"] | null>;
  /** Puts a snapshot the hub returned (e.g. from a capacity switch) in place. */
  apply: (snap: AccountSnapshot, threadId?: string) => void;
  waitForSelection: (threadId: string | null, agent: string) => Promise<void> | undefined;
  /** Google account being switched to or added (ADR 0013). */
  accountBusy: number | "add" | null;
  /** Runs agy turns on this Google account. Resolves true when the hub accepted it. */
  pickAgyAccount: (slot: number) => Promise<boolean>;
  /** Opens agy's sign-in for the next free account (or `slot`, to redo one). */
  addAgyAccount: (slot?: number) => Promise<AddAgyAccountResult | null>;
  /** The sign-in started from this browser, while it is still pending. */
  signIn: AddAgyAccountResult | null;
}

/** The active Google account's badge (A1..A3), when agy runs on one of the hub's accounts. */
export function activeAgyAccountLabel(accounts: AccountSnapshot[] | null | undefined): string | null {
  return activeAgyAccount(accounts?.find((a) => a.agent === "antigravity"))?.label ?? null;
}

export function useAccounts({
  busy,
  selectedAgent,
  thread,
  onError
}: {
  busy: boolean;
  selectedAgent: string;
  thread: ThreadRecord | null;
  onError: (message: string) => void;
}): AccountsState {
  const [accounts, setAccounts] = useState<AccountSnapshot[] | null>(null);
  const [refreshing, setRefreshing] = useState<AccountAgentId | null>(null);

  // A read started before a confirmed write cannot roll the default picker back.
  const generation = useRef(0);
  const replace = useCallback((snap: AccountSnapshot) => {
    generation.current++;
    setAccounts((prev) => (prev ? prev.map((a) => (a.agent === snap.agent ? snap : a)) : [snap]));
  }, []);

  const load = useCallback(async () => {
    try {
      const request = ++generation.current;
      const result = await fetchAccounts();
      if (request === generation.current) setAccounts(result);
    } catch {
      // Keep the last good numbers; the strip shows their age.
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 60_000);
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const refreshSnapshot = useCallback(async (agent: AccountAgentId) => {
    const request = generation.current;
    const result = await refreshAccount(agent);
    if (request === generation.current) replace(result);
    else await load();
  }, [load, replace]);

  // A finished turn changes usage: Claude reports it during the run; agy's check is free.
  const wasBusy = useRef(busy);
  const agentRef = useRef(selectedAgent);
  agentRef.current = selectedAgent;
  useEffect(() => {
    if (wasBusy.current && !busy) {
      if (agentRef.current === "antigravity") {
        void refreshSnapshot("antigravity").catch(load);
      } else {
        void load();
      }
    }
    wasBusy.current = busy;
  }, [busy, load, refreshSnapshot]);

  // Picking an agent refreshes its usage by itself (F1), so the strip is never the other
  // agent's old reading. Quiet: a failed automatic check keeps the last numbers, no toast.
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const pickedAgent = useRef(selectedAgent);
  useEffect(() => {
    if (pickedAgent.current === selectedAgent) return;
    pickedAgent.current = selectedAgent;
    if (!isAccountAgent(selectedAgent)) return;
    const plan = quotaRefreshOnPick({
      agent: selectedAgent,
      snapshot: accountsRef.current?.find((a) => a.agent === selectedAgent),
      busy: busyRef.current
    });
    if (plan === "live") {
      setRefreshing(selectedAgent);
      void refreshSnapshot(selectedAgent)
        .catch(load)
        .finally(() => setRefreshing((cur) => (cur === selectedAgent ? null : cur)));
    } else if (plan === "reload") {
      void load();
    }
  }, [load, refreshSnapshot, selectedAgent]);

  const refresh = useCallback(
    async (agent: AccountAgentId) => {
      setRefreshing(agent);
      try {
        await refreshSnapshot(agent);
      } catch (err) {
        onError(err instanceof Error ? `Usage check: ${err.message}` : "Usage check failed");
      } finally {
        setRefreshing(null);
      }
    },
    [onError, refreshSnapshot]
  );

  const threadId = thread?.id;
  const [confirmed, setConfirmed] = useState<Record<string, AccountSnapshot["selection"]>>({});
  const [writes] = useState(selectionWrites);
  const apply = useCallback((snap: AccountSnapshot, id?: string) => {
    const revision = snap.selection.revision;
    if (id && revision !== undefined) {
      // Keep quota/catalog refreshes global. Only the addressed thread gets the pick.
      const key = `${id}/${snap.agent}`;
      if (snap.agent === "antigravity" && snap.activeAccount !== accountsRef.current?.find(a => a.agent === snap.agent)?.activeAccount) {
        void load();
      }
      setConfirmed((prev) => (prev[key]?.revision ?? 0) >= revision
        ? prev : { ...prev, [key]: snap.selection });
    } else {
      replace(snap);
    }
  }, [load, replace]);

  const scopedAccounts = useMemo(() => accounts?.map((snap) => {
    const key = `${thread?.id ?? ""}/${snap.agent}`;
    const saved = thread?.modelSelections?.[snap.agent];
    const local = confirmed[key];
    const latest = newerSelection(local, saved);
    if (!latest) return snap;
    const selection = latest;
    const group = snap.models.find((m) => m.id === selection.model)?.quotaGroup;
    return { ...snap, selection, quota: { ...snap.quota, activeGroup: group ?? snap.quota.activeGroup } };
  }) ?? null, [accounts, confirmed, thread]);

  const waitForSelection = useCallback((id: string | null, agent: string) =>
    writes.wait(`${id ?? ""}/${agent}`), [writes]);

  const savePair = useCallback(
    async (agent: AccountAgentId, pick: { model?: string; effort?: EffortLevel | null }) => {
      try {
        return await writes.save(`${threadId ?? ""}/${agent}`, async () => {
          const saved = await saveAccountSelection(agent, pick, threadId);
          apply(saved, threadId);
          return saved.selection;
        });
      } catch (err) {
        onError(err instanceof Error ? err.message : "Could not save the model. Check your connection and retry.");
        return null;
      }
    }, [apply, onError, threadId, writes]
  );
  const select = useCallback<AccountsState["select"]>(async (agent, pick) => {
    await savePair(agent, pick);
  }, [savePair]);

  const [accountBusy, setAccountBusy] = useState<number | "add" | null>(null);
  const [signIn, setSignIn] = useState<AddAgyAccountResult | null>(null);

  const pickAgyAccount = useCallback(
    async (slot: number) => {
      setAccountBusy(slot);
      try {
        replace(await setActiveAgyAccount(slot));
        return true;
      } catch (err) {
        onError(err instanceof Error ? err.message : "Could not switch the Google account");
        return false;
      } finally {
        setAccountBusy(null);
      }
    },
    [onError, replace]
  );

  const addAgyAccount = useCallback(
    async (slot?: number) => {
      setAccountBusy("add");
      try {
        const res = await addAgyAccountRequest(slot);
        replace(res.snapshot);
        setSignIn({ ...res, snapshot: res.snapshot });
        return res;
      } catch (err) {
        onError(err instanceof Error ? err.message : "Could not start the Google sign-in");
        return null;
      } finally {
        setAccountBusy(null);
      }
    },
    [onError, replace]
  );

  // While a sign-in started here is pending, check every few seconds (free, no model
  // turn) so the row fills in by itself once Luka finishes in Terminal.
  const agySnap = accounts?.find((a) => a.agent === "antigravity");
  const pendingSlot = signIn ? agySnap?.agyAccounts?.find((a) => a.slot === signIn.slot) : undefined;
  const signInDone = Boolean(pendingSlot?.signedIn);
  useEffect(() => {
    if (!signIn) return;
    if (signInDone) {
      setSignIn(null);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - startedAt > 15 * 60_000) {
        window.clearInterval(timer);
        return;
      }
      if (document.visibilityState === "visible") void refreshSnapshot("antigravity").catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [refreshSnapshot, signIn, signInDone]);

  return { accounts: scopedAccounts, refreshing, refresh, select, savePair, apply, waitForSelection, accountBusy, pickAgyAccount, addAgyAccount, signIn };
}

// ---- formatting ----------------------------------------------------------

function formatDuration(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

function formatResetAt(iso: string, precise = false): string {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: precise ? "2-digit" : undefined });
  if (d.toDateString() === now.toDateString()) return time;
  return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

function formatAge(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  if (ms < 90_000) return "just now";
  return `${formatDuration(ms)} ago`;
}

export function shortGroupName(name: string): string {
  return name.replace(/\s+models?$/i, "").replace(/\s+and\s+/i, " & ").trim() || name;
}

interface MeterState {
  pct: number;
  /** The window rolled over after the reading, so the old number no longer applies. */
  rolledOver: boolean;
  resetText: string;
  resetTitle: string;
}

export function meterState(w: QuotaWindow, now = Date.now()): MeterState {
  const reset = w.resetsAt ? Date.parse(w.resetsAt) : Number.NaN;
  const rolledOver = Number.isFinite(reset) && reset <= now;
  const pct = rolledOver ? 0 : Math.round(Math.min(1, Math.max(0, w.usedFraction)) * 100);
  let resetText = "not started";
  let resetTitle = "No usage in this window yet";
  if (rolledOver) {
    resetText = "reset since last reading";
    resetTitle = `Reset at ${formatResetAt(w.resetsAt!)}`;
  } else if (Number.isFinite(reset)) {
    resetText = `resets in ${formatDuration(reset - now)}`;
    resetTitle = `Resets ${formatResetAt(w.resetsAt!)}`;
  }
  return { pct, rolledOver, resetText, resetTitle };
}

export function fillColor(pct: number): string {
  if (pct >= 90) return "var(--color-danger)";
  if (pct >= 75) return "var(--color-attention)";
  return "var(--color-fg)";
}

const WINDOW_LABEL: Record<QuotaWindow["window"], string> = { "5h": "5-hour", week: "Weekly" };

// ---- meters --------------------------------------------------------------

function Meter({ w, size = "md" }: { w: QuotaWindow | undefined; size?: "md" | "sm" }) {
  const label = w ? WINDOW_LABEL[w.window] : "";
  if (!w) return null;
  const s = meterState(w);
  return (
    <div className="min-w-0 flex-1" title={`${label}: ${s.pct}% used. ${s.resetTitle}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className={`truncate font-medium text-fg-2 ${size === "md" ? "text-meta" : "text-caption"}`}>
          {label}
        </span>
        <span
          className={`shrink-0 font-semibold tabular-nums ${size === "md" ? "text-ui" : "text-meta"}`}
          style={{ color: s.pct >= 75 ? fillColor(s.pct) : "var(--color-fg)" }}
        >
          {s.rolledOver ? "—" : `${s.pct}%`}
        </span>
      </div>
      <div
        role="meter"
        aria-label={`${label} usage`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={s.pct}
        aria-valuetext={`${s.pct}% used, ${s.resetText}`}
        className={`mt-1 w-full overflow-hidden rounded-full bg-surface-selected ${size === "md" ? "h-[7px]" : "h-[5px]"}`}
      >
        <div
          className="h-full rounded-full transition-[width] duration-[var(--dur-meter)] ease-[var(--ease-out)]"
          style={{ width: `${Math.max(s.pct, s.pct > 0 ? 2 : 0)}%`, background: fillColor(s.pct) }}
        />
      </div>
      <div className="mt-1 truncate text-caption text-fg-3">{s.resetText}</div>
    </div>
  );
}

export function windowsOf(snap: AccountSnapshot, groupName?: string | null) {
  const group = snap.quota.groups.find((g) => g.name === (groupName ?? snap.quota.activeGroup)) ?? snap.quota.groups[0];
  return {
    group,
    five: group?.windows.find((w) => w.window === "5h"),
    week: group?.windows.find((w) => w.window === "week")
  };
}

export function sourceText(snap: AccountSnapshot): string {
  if (snap.agent === "claude" && snap.quota.observedAt &&
      (snap.quota.error || snap.quota.source !== "live" || Date.now() - Date.parse(snap.quota.observedAt) >= 60_000)) {
    return `saved · ${formatAge(snap.quota.observedAt) ?? "earlier"}`;
  }
  if (snap.quota.source === "live") return `live · ${formatAge(snap.quota.observedAt) ?? "now"}`;
  if (snap.quota.source === "last_run") return `last run · ${formatAge(snap.quota.observedAt) ?? "earlier"}`;
  return "no reading yet";
}

/** One engine's allowance at a glance (ADR 0075 F45): what is left, when it resets, how fresh. */
export interface EngineAllowance {
  agent: string;
  name: string;
  /** "18% left", "Out of usage", "No reading" or "Reset since reading". */
  left: string;
  /** The window that is fuller, when there is a reading: "5-hour" or "Weekly". */
  window: string | null;
  /** "resets in 2h 10m", or "Reset unknown". */
  reset: string;
  /** "live · now", "saved · 3h ago", "no reading yet", as the full list says it. */
  source: string;
  /** The reading is missing, failed or older than a day: the numbers may be wrong. */
  stale: boolean;
  tone: "ok" | "warn" | "out" | "unknown";
}

export function engineAllowance(snap: AccountSnapshot, now = Date.now()): EngineAllowance {
  const { five, week } = windowsOf(snap);
  const read = snap.quota.source !== "none" ? [five, week].filter((w): w is QuotaWindow => Boolean(w) && Number.isFinite(w!.usedFraction)) : [];
  const meters = read.map((w) => ({ w, m: meterState(w, now) }));
  const current = meters.filter((x) => !x.m.rolledOver).sort((a, b) => b.m.pct - a.m.pct)[0];
  const observed = Date.parse(snap.quota.observedAt ?? "");
  const stale = Boolean(snap.quota.error) || !Number.isFinite(observed) || now - observed >= USAGE_STALE_MS;
  const base = { agent: snap.agent, name: snap.displayName, source: sourceText(snap), stale };
  if (!current) {
    if (meters.length > 0) return { ...base, left: "Reset since reading", window: null, reset: "Check again for the new window", tone: "unknown" };
    return { ...base, left: "No reading", window: null, reset: "Reset unknown", tone: "unknown" };
  }
  const out = current.w.status === "rejected" || current.m.pct >= 100;
  const reset = Number.isFinite(Date.parse(current.w.resetsAt ?? "")) ? current.m.resetText : "Reset unknown";
  return {
    ...base,
    left: out ? "Out of usage" : `${100 - current.m.pct}% left`,
    window: WINDOW_LABEL[current.w.window],
    reset,
    tone: out ? "out" : current.m.pct >= 80 ? "warn" : "ok"
  };
}

/** The daily question, one row per engine: how much is left and when it comes back. */
function UsageGlance({ accounts, now = Date.now() }: { accounts: AccountSnapshot[]; now?: number }) {
  return (
    <ul aria-label="Allowance by engine" className="px-1 pb-1" data-usage-glance>
      {accounts.map((snap) => {
        const a = engineAllowance(snap, now);
        const color = a.tone === "out" ? "var(--color-danger-fg)" : a.tone === "warn" ? "var(--color-attention)" : undefined;
        return (
          <li key={a.agent} className="flex min-h-[44px] items-center justify-between gap-3 border-t border-hairline px-2 py-1.5 first:border-t-0" data-usage-engine={a.agent}>
            <span className="min-w-0">
              <span className="block truncate text-ui font-medium text-fg">{a.name}</span>
              <span className="block truncate text-caption text-fg-3">{a.stale && a.tone !== "unknown" ? `Last reading · ${a.source}` : a.source}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-ui font-semibold tabular-nums" style={{ color }}>
                {a.left}{a.window && <span className="font-normal text-fg-3"> · {a.window}</span>}
              </span>
              <span className="block text-caption text-fg-3">{a.reset}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function EmptyMeters({ snap }: { snap: AccountSnapshot }) {
  return (
    <div className="min-w-0 flex-1 text-meta leading-snug text-fg-3">
      {snap.quota.error ? (
        <span className="text-attention">{snap.quota.error}</span>
      ) : (
        snap.quota.note ?? "No usage reading yet."
      )}
    </div>
  );
}

function RefreshButton({
  snap,
  refreshing,
  onRefresh,
  className = ""
}: {
  snap: AccountSnapshot;
  refreshing: boolean;
  onRefresh: () => void;
  className?: string;
}) {
  const title =
    snap.agent === "claude"
      ? `Check Claude usage now. ${snap.quota.refreshCost ?? ""}`.trim()
      : `Check ${snap.displayName} usage now (free, no model turn)`;
  return (
    <button
      type="button"
      onClick={onRefresh}
      disabled={refreshing}
      aria-label={`Check ${snap.displayName} usage now`}
      title={title}
      className={`btn-icon btn-icon-sm shrink-0 ${className}`}
    >
      {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
    </button>
  );
}

function CheckCountdown({ check }: { check: NonNullable<AccountSnapshot["resetCheck"]> }) {
  const [now, setNow] = useState(Date.now);
  const ring = useRef<SVGSVGElement>(null);
  const confirmed = check.result?.startsWith("Confirmed") || check.result === "Window confirmed";
  const previous = useRef(confirmed ? check.lastReset : null);
  useEffect(() => {
    if (!check.checkAt) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [check.checkAt]);
  useEffect(() => {
    if (!confirmed || previous.current === check.lastReset) return;
    previous.current = check.lastReset;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const pulse = ring.current?.animate?.([{ transform: "scale(1)" }, { transform: "scale(1.12)" },
      { transform: "scale(1)" }], { duration: 240, easing: "ease-out" });
    return () => pulse?.cancel();
  }, [confirmed, check.lastReset]);
  const seconds = check.checkAt ? Math.max(0, Math.ceil((Date.parse(check.checkAt) - now) / 1000)) : 0;
  const remaining = Math.min(1, seconds / ((check.intervalMinutes ?? 300) * 60));
  const label = seconds >= 3600 ? `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m`
    : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="my-1 flex items-start gap-2 tabular-nums">
      <svg ref={ring} aria-hidden="true" viewBox="0 0 28 28" className="h-7 w-7 shrink-0 text-fg-2" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="14" cy="14" r="11" opacity=".15" />
        <circle cx="14" cy="14" r="11" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - remaining}
          transform="rotate(-90 14 14)" strokeLinecap="round" className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-200" />
        {confirmed && <path d="m10 14 3 3 5-6" strokeLinecap="round" strokeLinejoin="round" />}
      </svg>
      <div>
        <p className="text-fg-2">{check.checkAt ? seconds
          ? `${check.recovering ? "Retry" : "Next check"} in ${label} · ${formatResetAt(check.checkAt)}`
          : "Awaiting check result" : "Waiting for a new reset"}</p>
        {check.result && <p role="status">{check.result}{check.lastReset && ` · Reset ${formatResetAt(check.lastReset)}`}</p>}
        {!!check.history?.length && (
          <details className="mt-1">
            <summary className="text-fg-2">Recent checks</summary>
            <ol className="mt-1 space-y-1">
              {check.history.map(({ at, event }, i) => (
                <li key={`${at}-${i}`}><time dateTime={at}>{formatResetAt(at, true)}</time> · {event}</li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </div>
  );
}

function ResetCheck({ snap, apply }: { snap: AccountSnapshot; apply: AccountsState["apply"] }) {
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const check = snap.resetCheck;
  useEffect(() => { setError(""); }, [snap.quota.observedAt]);
  const reason = snap.agent === "claude" ? "Needs a personal Claude reading with weekly usage and overage off."
    : snap.agent === "antigravity" ? "Needs an active Google account and Gemini quota."
    : "Needs personal ChatGPT Plus with a five-hour window.";
  const model = snap.agent === "claude" ? "Haiku" : snap.agent === "codex" ? "GPT-6 Luna" : "Gemini Hydrogen";
  const save = async (enabled: boolean) => {
    setSaving(true);
    setError("");
    try {
      apply(await setAutoStart(snap.agent, enabled));
      setConfirming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Refresh usage and try again.");
    } finally { setSaving(false); }
  };
  return (
    <div className="mt-1.5 text-caption leading-snug text-fg-3">
      <label className="flex min-h-8 items-center gap-2 text-fg-2">
        <input type="checkbox" aria-label={`Auto-start quota window for ${snap.displayName}`}
          checked={!!check?.automatic} disabled={saving || (!check?.available && !check?.enabled)}
          onChange={() => check?.automatic ? void save(false) : setConfirming(!confirming)} />
        Auto-start quota window{snap.agent === "codex" && " · personal Plus profile"}
        {check?.automatic && <span className="ml-auto">{model}</span>}
      </label>
      {!check?.available && !check?.enabled && <p>{reason}</p>}
      {(confirming || (check?.enabled && !check.automatic && check.available)) && (
        <div className="space-y-1">
          <p>Send “Reply only OK” with {model} Low now if idle and one minute after eligible resets, including overnight. Uses weekly allowance. A zero cost cannot be guaranteed. Other devices may start the window first.</p>
          {snap.agent === "antigravity" && <p>Gemini only. Google may save a CLI conversation. First-message activation is unverified.</p>}
          {snap.agent === "codex" && <p>Kickoff uses only the dedicated personal Plus profile. It can differ from chat. Sign in once with <code>mkdir -p -m 700 ~/.codex-quota &amp;&amp; CODEX_HOME="$HOME/.codex-quota" codex login</code>.</p>}
          <p>Confirm this is your personal account and paid usage and automatic credit purchases are off.</p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-sm" disabled={saving} onClick={() => void save(true)}>Confirm and enable</button>
            {!check?.enabled && <button type="button" className="btn btn-sm" disabled={saving} onClick={() => setConfirming(false)}>Cancel</button>}
          </div>
        </div>
      )}
      {check?.enabled && !check.automatic && <button type="button" className="btn btn-sm" onClick={() => void save(false)}>Stop read-only checks</button>}
      {check?.enabled && <CheckCountdown check={check} />}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/** Full usage for every account and quota group (strip popover + agent menu). */
export function AccountUsageList({
  apply,
  accounts,
  refreshing,
  onRefresh,
  highlight
}: {
  apply: AccountsState["apply"];
  accounts: AccountSnapshot[];
  refreshing: AccountAgentId | null;
  onRefresh: (agent: AccountAgentId) => void;
  highlight?: string;
}) {
  return (
    <div className="space-y-1">
      {accounts.map((snap) => (
        <section
          key={snap.agent}
          className={`rounded-lg px-3 py-2.5 ${highlight === snap.agent ? "bg-surface-raised" : ""}`}
        >
          <div className="flex items-center gap-2">
            <span className="text-ui font-medium text-fg">{snap.displayName}</span>
            {activeAgyAccount(snap) && <AgyAccountBadge label={activeAgyAccount(snap)!.label} active />}
            <span className="truncate text-caption text-fg-3">{sourceText(snap)}</span>
            <RefreshButton
              snap={snap}
              refreshing={refreshing === snap.agent}
              onRefresh={() => onRefresh(snap.agent)}
              className="ml-auto"
            />
          </div>
          {snap.quota.groups.length === 0 ? (
            <div className="mt-1.5">
              <EmptyMeters snap={snap} />
            </div>
          ) : (
            snap.quota.groups.map((g) => {
              const { five, week } = windowsOf(snap, g.name);
              const active = g.name === snap.quota.activeGroup;
              return (
                <div key={g.name} className="mt-2">
                  {snap.quota.groups.length > 1 && (
                    <div className="mb-1 flex items-center gap-1.5 text-caption text-fg-3">
                      {shortGroupName(g.name)}
                      {active && (
                        <span className="rounded-full bg-surface-selected px-1.5 text-caption text-fg-2">
                          current model
                        </span>
                      )}
                    </div>
                  )}
                  <div className="flex gap-4">
                    <Meter w={five} size="sm" />
                    <Meter w={week} size="sm" />
                  </div>
                </div>
              );
            })
          )}
          {snap.agent === "claude" && <ClaudeRecovery place="usage" />}
          <ResetCheck snap={snap} apply={apply} />
          {snap.agent === "claude" && snap.quota.source !== "none" && (
            <p role="status" className={`mt-1.5 text-caption leading-snug ${snap.quota.error ? "text-attention" : "text-fg-3"}`}>
              {snap.quota.error ?? snap.quota.note}
            </p>
          )}
        </section>
      ))}
    </div>
  );
}

/** Which Google account agy runs on (ADR 0013): A1 or A3. */
export function AgyAccountBadge({
  label,
  active = false,
  title,
  className = ""
}: {
  label: string;
  active?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title ?? `Antigravity runs on Google account ${label}`}
      className={`inline-flex h-[16px] shrink-0 items-center rounded-xs px-1 text-caption font-semibold leading-none tabular-nums ${
        active
          ? "bg-fg text-surface-raised"
          : "border border-hairline text-fg-2"
      } ${className}`}
    >
      {label}
    </span>
  );
}

/** One pool's 5-hour bar, small enough to put the accounts side by side. */
function PoolBar({ name, w }: { name: string; w: QuotaWindow | undefined }) {
  const s = w ? meterState(w) : null;
  const used = s && !s.rolledOver ? s.pct : 0;
  return (
    <span className="min-w-0 flex-1" title={s ? `${name} 5-hour: ${used}% used, ${s.resetText}` : `${name}: no reading`}>
      <span className="flex items-baseline justify-between gap-1.5 text-caption">
        <span className="truncate text-fg-3">{shortGroupName(name)}</span>
        <span className="shrink-0 tabular-nums" style={{ color: used >= 75 ? fillColor(used) : "var(--color-fg-2)" }}>
          {s ? (s.rolledOver ? "—" : `${used}%`) : "?"}
        </span>
      </span>
      <span className="mt-0.5 block h-[4px] overflow-hidden rounded-full bg-surface-selected">
        <span
          className="block h-full rounded-full transition-[width] duration-[var(--dur-meter)] ease-[var(--ease-out)]"
          style={{ width: `${Math.max(used, used > 0 ? 4 : 0)}%`, background: fillColor(used) }}
        />
      </span>
    </span>
  );
}

function AgyAccountRow({ account, state }: { account: AgyAccountInfo; state: AccountsState }) {
  const busy = state.accountBusy !== null;
  return (
    <div className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 ${account.active ? "bg-surface-raised" : ""}`}>
      <AgyAccountBadge label={account.label} active={account.active} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-meta text-fg">
          {account.email ?? (account.signedIn ? "Signed in" : "Waiting for sign-in")}
        </div>
        {account.signedIn ? (
          <div className="mt-1 flex gap-3">
            {account.quota.groups.map((g) => (
              <PoolBar key={g.name} name={g.name} w={g.windows.find((w) => w.window === "5h")} />
            ))}
          </div>
        ) : (
          <div className="text-caption leading-snug text-fg-3">
            Finish the sign-in in its Terminal window.{" "}
            <button
              type="button"
              disabled={busy}
              onClick={() => void state.addAgyAccount(account.slot)}
              className="underline decoration-dotted underline-offset-2 hover:text-fg"
            >
              Open it again
            </button>
          </div>
        )}
      </div>
      {account.active ? (
        <span className="inline-flex shrink-0 items-center gap-1 text-caption text-fg-2">
          <Check className="h-3.5 w-3.5" /> In use
        </span>
      ) : (
        <button
          type="button"
          disabled={!account.signedIn || busy}
          onClick={() => void state.pickAgyAccount(account.slot)}
          className="btn btn-sm btn-ghost !h-6 shrink-0 !px-2.5 !text-caption"
          aria-label={`Use Google account ${account.label}${account.email ? ` (${account.email})` : ""} for Antigravity`}
        >
          {state.accountBusy === account.slot ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
          Use
        </button>
      )}
    </div>
  );
}

/** Luka's Google AI Pro accounts side by side (ADR 0013): bars, active marker, switch, add. */
function GoogleAccountsSection({ state }: { state: AccountsState }) {
  const agy = state.accounts?.find((a) => a.agent === "antigravity");
  if (!agy) return null;
  const rows = agy.agyAccounts ?? [];
  const signedIn = rows.filter((r) => r.signedIn).length;
  const pending = state.signIn;
  return (
    <section className="mx-1 mt-1 border-t border-hairline px-1 pb-1 pt-2">
      <div className="menu-label !px-1 !pt-0">Google accounts</div>
      {rows.length === 0 ? (
        <p className="px-1 pb-1 text-caption leading-snug text-fg-3">
          Add your Google AI Pro accounts to run Antigravity on any of them. Each one signs in once, in its own hub folder.
        </p>
      ) : (
        agy.activeAccount == null &&
        signedIn > 0 && (
          <p className="px-1 pb-1 text-caption leading-snug text-fg-3">
            Antigravity still runs on this Mac&apos;s own login. Pick an account to switch.
          </p>
        )
      )}
      <div className="space-y-0.5">
        {rows.map((r) => (
          <AgyAccountRow key={r.slot} account={r} state={state} />
        ))}
      </div>
      {pending && !pending.opened && (
        <div className="mx-1 mt-1.5 rounded-md bg-surface-raised px-2 py-1.5 text-caption leading-snug text-fg-3">
          Terminal did not open. Run this to sign in {pending.label}:
          <code className="mt-1 block select-all break-all text-caption text-fg-2">{pending.command}</code>
        </div>
      )}
      {signedIn < 3 && (
        <button
          type="button"
          disabled={state.accountBusy !== null}
          onClick={() => void state.addAgyAccount()}
          className="menu-item mt-0.5 !px-2"
        >
          {state.accountBusy === "add" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-3" />
          ) : (
            <Plus className="h-3.5 w-3.5 text-fg-3" />
          )}
          <span className="min-w-0 flex-1">
            <span className="font-medium">Add Google account</span>
            <span className="block text-caption leading-snug text-fg-3">
              Opens agy&apos;s sign-in in Terminal ({signedIn} of 3 signed in)
            </span>
          </span>
        </button>
      )}
    </section>
  );
}

/** Quick switches for the selected agent (ADR 0012 + 0013). */
function CapacitySection({
  options,
  busyId,
  onPick
}: {
  options: CapacityOption[];
  busyId: string | null;
  onPick?: (option: CapacityOption) => void;
}) {
  const actions = onPick ? options.filter((o) => !o.disabled) : [];
  if (actions.length === 0) return null;
  return (
    <section className="mx-1 mt-1 border-t border-hairline px-2 pb-1 pt-2">
      <div className="menu-label !px-0 !pt-0">Keep working</div>
      <div className="space-y-0.5">
        {actions.map((o) => (
          <button
            key={o.id}
            type="button"
            disabled={busyId !== null}
            onClick={() => onPick?.(o)}
            className="menu-item !items-start !px-2"
          >
            <span className="mt-0.5 text-fg-3">
              {busyId === o.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CapacityOptionIcon kind={o.kind} className="h-3.5 w-3.5" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="font-medium">{o.label}</span>
                {o.recommended && (
                  <span className="rounded-full bg-surface-selected px-1.5 text-caption text-fg-2">
                    Recommended
                  </span>
                )}
              </span>
              <span className="block text-caption leading-snug text-fg-3">{o.detail}</span>
            </span>
            {o.remaining !== null && (
              <span className="mt-0.5 shrink-0 text-caption tabular-nums text-fg-3">{pct(o.remaining)}%</span>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Compact usage pill in the top header bar: shows mini 5h/W bars and opens the full accounts popover. */
export function UsageHeaderPill({
  state,
  selectedAgent,
  capacityOptions = [],
  capacityBusyId = null,
  onPickCapacity,
  phone = false,
  anchorOnly = false,
  openSignal = 0,
  calm = false
}: {
  state: AccountsState;
  selectedAgent: string;
  /**
   * Calm UI (ADR 0066 decision 9): the pill shows only at 80% of a window, out of usage, or
   * when the reading is missing or old. Below that an empty anchor keeps its place, so the
   * same popover still opens from the title menu and the palette.
   */
  calm?: boolean;
  /** Counts up when something else asks for the popover (the supervisor's "Open Usage"). */
  openSignal?: number;
  /** Home already shows this exact warning with a route to the same recovery controls. */
  phone?: boolean;
  anchorOnly?: boolean;
  /** Ranked recovery options for the selected agent (see utils/capacity.ts). */
  capacityOptions?: CapacityOption[];
  capacityBusyId?: string | null;
  onPickCapacity?: (option: CapacityOption) => void;
}) {
  const snap = state.accounts?.find((a) => a.agent === selectedAgent);
  const account = selectedAgent === "antigravity" ? activeAgyAccount(snap) : null;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const [open, setOpen] = useState(false);
  // F45: on the phone the glance comes first and the full tables wait behind Details.
  const [details, setDetails] = useState(false);
  useEffect(() => { if (!open) setDetails(false); }, [open]);
  // Whatever asked for the popover gets the focus back when it closes.
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (openSignal <= 0) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  }, [openSignal]);
  // Only newer servers promise a prompt-free Claude refresh. Keep closed menus passive.
  const usage = useRef(state);
  usage.current = state;
  useEffect(() => {
    if (!open) return;
    const check = () => {
      const { accounts, refreshing, refresh } = usage.current;
      const quota = accounts?.find(a => a.agent === "claude")?.quota;
      if (!quota?.readOnlyRefresh || refreshing || document.visibilityState !== "visible") return;
      if (!quota.error && quota.observedAt && Date.now() - Date.parse(quota.observedAt) < 60_000 &&
          !quota.groups.some(g => g.windows.some(w => w.resetsAt && Date.parse(w.resetsAt) <= Date.now()))) return;
      void refresh("claude");
    };
    check();
    const timer = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [open]);
  if (!snap || !state.accounts) return null;

  const { group, five, week } = windowsOf(snap);
  const fiveState = five ? meterState(five) : null;
  const weekState = week ? meterState(week) : null;
  const groupLabel = snap.quota.groups.length > 1 && group ? shortGroupName(group.name) : null;

  const tooltip = [
    `${snap.displayName}${account ? ` on ${account.label}${account.email ? ` (${account.email})` : ""}` : ""}${groupLabel ? ` (${groupLabel})` : ""}`,
    fiveState ? `5-hour: ${fiveState.rolledOver ? "reset" : `${fiveState.pct}%`} (${fiveState.resetText})` : null,
    weekState ? `Weekly: ${weekState.rolledOver ? "reset" : `${weekState.pct}%`} (${weekState.resetText})` : null
  ]
    .filter(Boolean)
    .join(" · ");

  const signal = calm ? usageSignal(snap) : null;
  const quiet = anchorOnly || (calm && !signal);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {quiet ? (
        <Popover.Anchor asChild>
          <span data-usage-anchor data-usage-title={tooltip} data-usage-pill={phone || undefined} title={phone ? tooltip : undefined} aria-hidden className="h-8 w-0 shrink-0" />
        </Popover.Anchor>
      ) : (
      <Popover.Trigger asChild>
        <button
          type="button"
          title={tooltip}
          data-usage-signal={signal?.kind}
          data-usage-pill
          className="hit-44 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-surface-raised px-2 text-meta font-medium text-fg-2 transition-colors hover:bg-surface-hover hover:text-fg data-[state=open]:bg-surface-hover sm:gap-2 sm:px-2.5"
        >
          <span className="sr-only">{snap.displayName} usage{account ? ` on Google account ${account.label}` : ""}. Show all accounts </span>
          {account && <AgyAccountBadge label={account.label} active title={account.email ?? undefined} />}
          {fiveState || weekState ? (
            <>
              {fiveState && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="hidden text-caption text-fg-3 sm:inline">5h</span>
                  <span className="h-[4px] w-5 overflow-hidden rounded-full bg-surface-selected sm:w-7">
                    <span
                      className="block h-full rounded-full transition-[width] duration-[var(--dur-meter)] ease-[var(--ease-out)]"
                      style={{
                        width: `${Math.max(fiveState.pct, fiveState.pct > 0 ? 6 : 0)}%`,
                        background: fillColor(fiveState.pct)
                      }}
                    />
                  </span>
                  <span
                    className="tabular-nums"
                    style={{
                      color: fiveState.pct >= 75 ? fillColor(fiveState.pct) : "var(--color-fg)"
                    }}
                  >
                    {fiveState.rolledOver ? "—" : `${fiveState.pct}%`}
                  </span>
                </span>
              )}
              {weekState && (
                <span className="hidden items-center gap-1.5 sm:inline-flex">
                  <span className="text-fg-3">·</span>
                  <span className="text-caption text-fg-3">W</span>
                  <span className="h-[4px] w-7 overflow-hidden rounded-full bg-surface-selected">
                    <span
                      className="block h-full rounded-full transition-[width] duration-[var(--dur-meter)] ease-[var(--ease-out)]"
                      style={{
                        width: `${Math.max(weekState.pct, weekState.pct > 0 ? 6 : 0)}%`,
                        background: fillColor(weekState.pct)
                      }}
                    />
                  </span>
                  <span
                    className="tabular-nums"
                    style={{
                      color: weekState.pct >= 75 ? fillColor(weekState.pct) : "var(--color-fg-2)"
                    }}
                  >
                    {weekState.rolledOver ? "—" : `${weekState.pct}%`}
                  </span>
                </span>
              )}
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-caption text-fg-3">
              <span className="dot bg-fg-3" />
              Usage
            </span>
          )}
        </button>
      </Popover.Trigger>
      )}
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-label="Usage across accounts"
          onCloseAutoFocus={(e) => {
            // Opened from the title menu, the row that opened it is gone: its button stands in.
            const back = opener.current?.isConnected ? opener.current : calm ? document.querySelector<HTMLElement>('[data-craft="title-menu"]') : null;
            opener.current = null;
            if (!back) return;
            e.preventDefault();
            back.focus();
          }}
          className="menu anim-pop max-h-[var(--radix-popover-content-available-height)] w-[min(26rem,calc(100vw-24px))] overflow-y-auto p-1.5"
        >
          {/* F45: an obvious way out on every device, not only a tap outside. */}
          <div className="flex items-center justify-between gap-2">
            <div className="menu-label">Usage across accounts</div>
            <Popover.Close asChild>
              <button type="button" aria-label="Close usage" className="btn-icon btn-icon-sm hit-44 shrink-0" data-usage-close>
                <X className="h-4 w-4" aria-hidden />
              </button>
            </Popover.Close>
          </div>
          {phone && <UsageGlance accounts={state.accounts} />}
          {phone && (
            <button type="button" className="btn btn-ghost btn-sm mx-1 mb-1 min-h-[44px] w-[calc(100%-8px)] justify-between"
              aria-expanded={details} onClick={() => setDetails((d) => !d)} data-usage-details>
              {details ? "Hide details" : "Details"}
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${details ? "rotate-180" : ""}`} aria-hidden />
            </button>
          )}
          {(!phone || details) && (
            <>
              <AccountUsageList
                apply={state.apply}
                accounts={state.accounts}
                refreshing={state.refreshing}
                onRefresh={(a) => void state.refresh(a)}
                highlight={snap.agent}
              />
              <BackgroundSpend />
              <GoogleAccountsSection state={state} />
              <CapacitySection options={capacityOptions} busyId={capacityBusyId} onPick={onPickCapacity} />
            </>
          )}
          <p className="px-3 pb-1.5 pt-1 text-caption leading-snug text-fg-3">
            Usage checks are free and send no prompt.
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ---- pickers -------------------------------------------------------------

const chipClass =
  "inline-flex h-8 min-w-0 items-center gap-1 rounded-md px-1.5 text-ui sm:gap-1.5 sm:px-2 font-medium text-fg transition-colors hover:bg-surface-hover data-[state=open]:bg-surface-hover disabled:opacity-50 disabled:hover:bg-transparent";

function modelLabel(snap: AccountSnapshot, id: string): string {
  return snap.models.find((m) => m.id === id)?.label ?? (id || "Default");
}

/**
 * One short "model · thinking" label for the phone composer chip, e.g.
 * "Opus 5.5 · High". Null when the agent has no subscription account (Grok).
 */
export function compactSelectionLabel(state: AccountsState, selectedAgent: string): string | null {
  const snap = state.accounts?.find((a) => a.agent === selectedAgent);
  if (!snap) return null;
  const model = snap.models.find((m) => m.id === snap.selection.model);
  // "Claude Opus 5.5" → "Opus 5.5": the agent icon already says Claude.
  const name = (model?.label ?? (snap.selection.model || "Default")).replace(/^Claude\s+/i, "");
  const effort = snap.selection.effort;
  if (!model || model.efforts.length === 0) return name;
  return `${name} · ${effort ? EFFORT_SHORT[effort] : "Auto"}`;
}

export function ModelPicker({
  state,
  selectedAgent,
  hint
}: {
  state: AccountsState;
  selectedAgent: string;
  /** Set inside a warm thread over the threshold: another model rereads it, a thinking level does not. */
  hint?: ModelChangeHint | null;
}) {
  const snap = state.accounts?.find((a) => a.agent === selectedAgent);
  if (!snap) return null;
  const current = snap.selection.model;
  const efforts = snap.models.find((m) => m.id === current)?.efforts ?? [];
  const groups = new Map<string, AccountModelOption[]>();
  for (const m of snap.models) {
    const key = m.quotaGroup ?? "";
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`Model: ${modelLabel(snap, current)}. Change model`}
          title={`${snap.displayName} model`}
          className={chipClass}
          disabled={snap.models.length === 0}
        >
          <span className="max-w-[112px] truncate sm:max-w-[170px]">{modelLabel(snap, current)}</span>
          <ChevronDown className="hidden h-3.5 w-3.5 shrink-0 text-fg-3 sm:block" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={10}
          collisionPadding={12}
          className="menu anim-pop max-h-[min(70vh,32rem)] w-[min(20rem,calc(100vw-24px))] overflow-y-auto p-1.5"
        >
          {hint && efforts.length > 0 && (
            <div data-model-hint>
              <div className="menu-label">Thinking · keeps the cache</div>
              {EFFORT_ORDER.filter((level) => efforts.includes(level)).map((level) => (
                <Popover.Close asChild key={level}>
                  <button
                    type="button"
                    className="menu-item"
                    data-active={level === snap.selection.effort ? "true" : undefined}
                    onClick={() => void state.select(snap.agent, { effort: level })}
                  >
                    <EffortBars level={level} />
                    <span className="min-w-0 flex-1 font-medium">{EFFORT_LABEL[level]}</span>
                    {level === snap.selection.effort && <Check className="h-4 w-4 shrink-0 !text-fg" />}
                  </button>
                </Popover.Close>
              ))}
              <div className="menu-sep" />
            </div>
          )}
          <div className="menu-label">{snap.displayName} model</div>
          {snap.modelsError && snap.models.length === 0 && (
            <p className="px-2.5 py-2 text-meta text-attention">{snap.modelsError}</p>
          )}
          {[...groups.entries()].map(([group, models]) => (
            <div key={group || "all"}>
              {group && groups.size > 1 && (
                <div className="menu-label !pt-2">{shortGroupName(group)} quota</div>
              )}
              {models.map((m) => {
                const active = m.id === current;
                const isDefault = snap.cliDefault?.model === m.id;
                return (
                  <Popover.Close asChild key={m.id}>
                    <button
                      type="button"
                      className="menu-item !items-start"
                      data-active={active ? "true" : undefined}
                      onClick={() => void state.select(snap.agent, { model: m.id })}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="font-medium">{m.label}</span>
                          {isDefault && <span className="text-caption text-fg-3">default</span>}
                          {hint && !active && (
                            <span data-model-reread className="ml-auto shrink-0 text-caption text-fg-3">{hint.reread}</span>
                          )}
                        </span>
                        <span className="block text-caption leading-snug text-fg-3">
                          {m.detail ??
                            (m.efforts.length > 0
                              ? `Thinking: ${m.efforts.map((e) => EFFORT_SHORT[e]).join(", ")}`
                              : "Fixed thinking level")}
                        </span>
                      </span>
                      {active && <Check className="mt-0.5 h-4 w-4 shrink-0 !text-fg" />}
                    </button>
                  </Popover.Close>
                );
              })}
            </div>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function ThinkingPicker({ state, selectedAgent }: { state: AccountsState; selectedAgent: string }) {
  const snap = state.accounts?.find((a) => a.agent === selectedAgent);
  if (!snap) return null;
  const model = snap.models.find((m) => m.id === snap.selection.model);
  const supported = model?.efforts ?? [];
  const effort = snap.selection.effort;

  if (supported.length === 0) {
    return (
      <span
        className={`${chipClass} cursor-default text-fg-3 hover:bg-transparent`}
        title={`${model?.label ?? "This model"} has a fixed thinking level`}
      >
        <Brain className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Fixed</span>
      </span>
    );
  }

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`Thinking: ${effort ? EFFORT_SHORT[effort] : "Auto"}. Change thinking level`}
          title="Thinking level (reasoning effort)"
          className={chipClass}
        >
          <Brain className="h-3.5 w-3.5 shrink-0 text-fg-3" />
          <span>{effort ? EFFORT_SHORT[effort] : "Auto"}</span>
          <ChevronDown className="hidden h-3.5 w-3.5 shrink-0 text-fg-3 sm:block" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={10}
          collisionPadding={12}
          className="menu anim-pop w-[min(19rem,calc(100vw-24px))] p-1.5"
        >
          <div className="menu-label">Thinking · {model?.label}</div>
          {EFFORT_ORDER.map((level) => {
            const ok = supported.includes(level);
            const active = level === effort;
            return (
              <Popover.Close asChild key={level}>
                <button
                  type="button"
                  disabled={!ok}
                  className="menu-item !items-start"
                  data-active={active ? "true" : undefined}
                  onClick={() => void state.select(snap.agent, { effort: level })}
                >
                  <EffortBars level={level} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="font-medium">{EFFORT_LABEL[level]}</span>
                      {model?.defaultEffort === level && (
                        <span className="text-caption text-fg-3">default</span>
                      )}
                    </span>
                    <span className="block text-caption leading-snug text-fg-3">
                      {ok ? EFFORT_HINT[level] : "Not offered on this model"}
                    </span>
                  </span>
                  {active && <Check className="mt-0.5 h-4 w-4 shrink-0 !text-fg" />}
                </button>
              </Popover.Close>
            );
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A tiny 5-step ladder so levels read at a glance. */
function EffortBars({ level }: { level: EffortLevel }) {
  const n = EFFORT_ORDER.indexOf(level) + 1;
  return (
    <span className="mt-1 flex h-3 shrink-0 items-end gap-[2px]" aria-hidden>
      {EFFORT_ORDER.map((_, i) => (
        <span
          key={i}
          className="w-[3px] rounded-full"
          style={{
            height: `${4 + i * 2}px`,
            background: i < n ? "var(--color-fg)" : "var(--color-surface-selected)"
          }}
        />
      ))}
    </span>
  );
}

/** One-line usage for an agent row in the agent menu: both windows, tiny bars. */
export function MiniUsage({ snap }: { snap: AccountSnapshot | undefined }) {
  if (!snap) return null;
  const { five, week } = windowsOf(snap);
  if (!five && !week) {
    return <span className="mt-1 block text-caption text-fg-3">Usage: no reading yet</span>;
  }
  return (
    <span className="mt-1.5 flex max-w-[15rem] gap-3">
      {[five, week].map((w) => {
        if (!w) return null;
        const s = meterState(w);
        return (
          <span key={w.window} className="min-w-0 flex-1" title={`${WINDOW_LABEL[w.window]}: ${s.pct}% used, ${s.resetText}`}>
            <span className="flex justify-between text-caption text-fg-3">
              <span>{w.window === "5h" ? "5h" : "Week"}</span>
              <span className="tabular-nums" style={{ color: s.pct >= 75 ? fillColor(s.pct) : undefined }}>
                {s.rolledOver ? "—" : `${s.pct}%`}
              </span>
            </span>
            <span className="mt-0.5 block h-[4px] overflow-hidden rounded-full bg-surface-selected">
              <span className="block h-full rounded-full" style={{ width: `${s.pct}%`, background: fillColor(s.pct) }} />
            </span>
          </span>
        );
      })}
    </span>
  );
}
