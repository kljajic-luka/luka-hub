import * as Popover from "@radix-ui/react-popover";
import { Brain, Check, ChevronDown, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchAccounts, refreshAccount, saveAccountSelection } from "../api.ts";
import type {
  AccountAgentId,
  AccountModelOption,
  AccountSnapshot,
  EffortLevel,
  QuotaWindow
} from "../types.ts";

/**
 * Subscription usage + model/thinking pickers (ADR 0008).
 * - UsageStrip: the selected account's 5-hour and weekly bars above the composer.
 * - ModelPicker / ThinkingPicker: composer chips; the pick is saved on the hub, so
 *   every device and every turn (chat, hand-off, plan) uses it.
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

export function isAccountAgent(agent: string): agent is AccountAgentId {
  return agent === "claude" || agent === "antigravity";
}

// ---- data hook -----------------------------------------------------------

export interface AccountsState {
  accounts: AccountSnapshot[] | null;
  refreshing: AccountAgentId | null;
  refresh: (agent: AccountAgentId) => Promise<void>;
  select: (agent: AccountAgentId, pick: { model?: string; effort?: EffortLevel | null }) => Promise<void>;
}

export function useAccounts({
  busy,
  selectedAgent,
  onError
}: {
  busy: boolean;
  selectedAgent: string;
  onError: (message: string) => void;
}): AccountsState {
  const [accounts, setAccounts] = useState<AccountSnapshot[] | null>(null);
  const [refreshing, setRefreshing] = useState<AccountAgentId | null>(null);

  const replace = useCallback((snap: AccountSnapshot) => {
    setAccounts((prev) => (prev ? prev.map((a) => (a.agent === snap.agent ? snap : a)) : [snap]));
  }, []);

  const load = useCallback(async () => {
    try {
      setAccounts(await fetchAccounts());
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

  // A finished turn changes usage: Claude reports it during the run; agy's check is free.
  const wasBusy = useRef(busy);
  const agentRef = useRef(selectedAgent);
  agentRef.current = selectedAgent;
  useEffect(() => {
    if (wasBusy.current && !busy) {
      if (agentRef.current === "antigravity") {
        refreshAccount("antigravity").then(replace, () => void load());
      } else {
        void load();
      }
    }
    wasBusy.current = busy;
  }, [busy, load, replace]);

  const refresh = useCallback(
    async (agent: AccountAgentId) => {
      setRefreshing(agent);
      try {
        replace(await refreshAccount(agent));
      } catch (err) {
        onError(err instanceof Error ? `Usage check: ${err.message}` : "Usage check failed");
      } finally {
        setRefreshing(null);
      }
    },
    [onError, replace]
  );

  const select = useCallback(
    async (agent: AccountAgentId, pick: { model?: string; effort?: EffortLevel | null }) => {
      // Optimistic: the chip changes at once; the hub's answer (effort fitted to the model) wins.
      setAccounts((prev) =>
        prev
          ? prev.map((a) =>
              a.agent === agent
                ? { ...a, selection: { model: pick.model ?? a.selection.model, effort: pick.effort ?? a.selection.effort } }
                : a
            )
          : prev
      );
      try {
        replace(await saveAccountSelection(agent, pick));
      } catch (err) {
        onError(err instanceof Error ? err.message : "Could not save the model");
        void load();
      }
    },
    [load, onError, replace]
  );

  return { accounts, refreshing, refresh, select };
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

function formatResetAt(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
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

function meterState(w: QuotaWindow, now = Date.now()): MeterState {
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

function fillColor(pct: number): string {
  if (pct >= 90) return "var(--status-err)";
  if (pct >= 75) return "var(--status-warn)";
  return "var(--text-primary)";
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
        <span className={`truncate font-medium text-[var(--text-secondary)] ${size === "md" ? "text-[12px]" : "text-[11.5px]"}`}>
          {label}
        </span>
        <span
          className={`shrink-0 font-semibold tabular-nums ${size === "md" ? "text-[13px]" : "text-[12px]"}`}
          style={{ color: s.pct >= 75 ? fillColor(s.pct) : "var(--text-primary)" }}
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
        className={`mt-1 w-full overflow-hidden rounded-full bg-[var(--bg-active)] ${size === "md" ? "h-[7px]" : "h-[5px]"}`}
      >
        <div
          className="h-full rounded-full transition-[width] duration-500 ease-out"
          style={{ width: `${Math.max(s.pct, s.pct > 0 ? 2 : 0)}%`, background: fillColor(s.pct) }}
        />
      </div>
      <div className="mt-1 truncate text-[11px] text-[var(--text-muted)]">{s.resetText}</div>
    </div>
  );
}

function windowsOf(snap: AccountSnapshot, groupName?: string | null) {
  const group = snap.quota.groups.find((g) => g.name === (groupName ?? snap.quota.activeGroup)) ?? snap.quota.groups[0];
  return {
    group,
    five: group?.windows.find((w) => w.window === "5h"),
    week: group?.windows.find((w) => w.window === "week")
  };
}

function sourceText(snap: AccountSnapshot): string {
  if (snap.quota.source === "live") return `live · ${formatAge(snap.quota.observedAt) ?? "now"}`;
  if (snap.quota.source === "last_run") return `last run · ${formatAge(snap.quota.observedAt) ?? "earlier"}`;
  return "no reading yet";
}

function EmptyMeters({ snap }: { snap: AccountSnapshot }) {
  return (
    <div className="min-w-0 flex-1 text-[12px] leading-snug text-[var(--text-muted)]">
      {snap.quota.error ? (
        <span className="text-[var(--status-warn)]">{snap.quota.error}</span>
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
      : "Check Antigravity usage now (free, no model turn)";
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

/** Full usage for every account and quota group (strip popover + agent menu). */
export function AccountUsageList({
  accounts,
  refreshing,
  onRefresh,
  highlight
}: {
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
          className={`rounded-[12px] px-3 py-2.5 ${highlight === snap.agent ? "bg-[var(--bg-card)]" : ""}`}
        >
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-medium text-[var(--text-primary)]">{snap.displayName}</span>
            <span className="truncate text-[11.5px] text-[var(--text-muted)]">{sourceText(snap)}</span>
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
                    <div className="mb-1 flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                      {shortGroupName(g.name)}
                      {active && (
                        <span className="rounded-full bg-[var(--bg-active)] px-1.5 text-[10.5px] text-[var(--text-secondary)]">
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
          {snap.agent === "claude" && snap.quota.source !== "none" && (
            <p className="mt-1.5 text-[11px] leading-snug text-[var(--text-subtle)]">{snap.quota.note}</p>
          )}
        </section>
      ))}
    </div>
  );
}

/** The selected account's 5-hour and weekly bars, always visible above the composer. */
export function UsageStrip({
  state,
  selectedAgent
}: {
  state: AccountsState;
  selectedAgent: string;
}) {
  const snap = state.accounts?.find((a) => a.agent === selectedAgent);
  // Re-render once a minute so "resets in" stays current.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(t);
  }, []);
  if (!snap || !state.accounts) return null;
  const { group, five, week } = windowsOf(snap);
  const groupLabel = snap.quota.groups.length > 1 && group ? shortGroupName(group.name) : null;

  return (
    <div className="mb-2 flex items-stretch gap-1 rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1">
      <Popover.Root>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={`${snap.displayName} usage. Show all accounts`}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-[12px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)] sm:gap-4"
          >
            <span className="hidden w-[118px] shrink-0 sm:block">
              <span className="block truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                {snap.displayName}
              </span>
              <span className="block truncate text-[11px] text-[var(--text-muted)]">
                {groupLabel ? `${groupLabel} · ` : ""}
                {snap.quota.source === "none"
                  ? "no reading"
                  : snap.quota.source === "live"
                    ? "live"
                    : `as of ${formatAge(snap.quota.observedAt) ?? "last run"}`}
              </span>
            </span>
            {five || week ? (
              <>
                <Meter w={five} />
                <Meter w={week} />
              </>
            ) : (
              <EmptyMeters snap={snap} />
            )}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side="top"
            align="start"
            sideOffset={8}
            collisionPadding={12}
            className="menu anim-pop w-[min(26rem,calc(100vw-24px))] p-1.5"
          >
            <div className="menu-label">Usage across accounts</div>
            <AccountUsageList
              accounts={state.accounts}
              refreshing={state.refreshing}
              onRefresh={(a) => void state.refresh(a)}
              highlight={snap.agent}
            />
            <p className="px-3 pb-1.5 pt-1 text-[11px] leading-snug text-[var(--text-subtle)]">
              Numbers come from each provider: Antigravity from <code>agy usage</code>, Claude from the rate-limit report
              Claude Code sends with every run.
            </p>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <div className="flex items-center pr-0.5">
        <RefreshButton
          snap={snap}
          refreshing={state.refreshing === snap.agent}
          onRefresh={() => void state.refresh(snap.agent)}
        />
      </div>
    </div>
  );
}

// ---- pickers -------------------------------------------------------------

const chipClass =
  "inline-flex h-8 min-w-0 items-center gap-1 rounded-[10px] px-1.5 text-[13px] sm:gap-1.5 sm:px-2 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)] disabled:opacity-50 disabled:hover:bg-transparent";

function modelLabel(snap: AccountSnapshot, id: string): string {
  return snap.models.find((m) => m.id === id)?.label ?? (id || "Default");
}

export function ModelPicker({ state, selectedAgent }: { state: AccountsState; selectedAgent: string }) {
  const snap = state.accounts?.find((a) => a.agent === selectedAgent);
  if (!snap) return null;
  const current = snap.selection.model;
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
          <ChevronDown className="hidden h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] sm:block" />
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
          <div className="menu-label">{snap.displayName} model</div>
          {snap.modelsError && snap.models.length === 0 && (
            <p className="px-2.5 py-2 text-[12px] text-[var(--status-warn)]">{snap.modelsError}</p>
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
                          {isDefault && <span className="text-[11px] text-[var(--text-subtle)]">default</span>}
                        </span>
                        <span className="block text-[11.5px] leading-snug text-[var(--text-muted)]">
                          {m.detail ??
                            (m.efforts.length > 0
                              ? `Thinking: ${m.efforts.map((e) => EFFORT_SHORT[e]).join(", ")}`
                              : "Fixed thinking level")}
                        </span>
                      </span>
                      {active && <Check className="mt-0.5 h-4 w-4 shrink-0 !text-[var(--text-primary)]" />}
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
        className={`${chipClass} cursor-default text-[var(--text-muted)] hover:bg-transparent`}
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
          aria-label={`Thinking: ${effort ? EFFORT_LABEL[effort] : "default"}. Change thinking level`}
          title="Thinking level (reasoning effort)"
          className={chipClass}
        >
          <Brain className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <span>{effort ? EFFORT_SHORT[effort] : "Auto"}</span>
          <ChevronDown className="hidden h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] sm:block" />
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
                        <span className="text-[11px] text-[var(--text-subtle)]">default</span>
                      )}
                    </span>
                    <span className="block text-[11.5px] leading-snug text-[var(--text-muted)]">
                      {ok ? EFFORT_HINT[level] : "Not offered on this model"}
                    </span>
                  </span>
                  {active && <Check className="mt-0.5 h-4 w-4 shrink-0 !text-[var(--text-primary)]" />}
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
          className="w-[3px] rounded-[1px]"
          style={{
            height: `${4 + i * 2}px`,
            background: i < n ? "var(--text-primary)" : "var(--bg-active)"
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
    return <span className="mt-1 block text-[11.5px] text-[var(--text-subtle)]">Usage: no reading yet</span>;
  }
  return (
    <span className="mt-1.5 flex max-w-[15rem] gap-3">
      {[five, week].map((w) => {
        if (!w) return null;
        const s = meterState(w);
        return (
          <span key={w.window} className="min-w-0 flex-1" title={`${WINDOW_LABEL[w.window]}: ${s.pct}% used, ${s.resetText}`}>
            <span className="flex justify-between text-[11px] text-[var(--text-muted)]">
              <span>{w.window === "5h" ? "5h" : "Week"}</span>
              <span className="tabular-nums" style={{ color: s.pct >= 75 ? fillColor(s.pct) : undefined }}>
                {s.rolledOver ? "—" : `${s.pct}%`}
              </span>
            </span>
            <span className="mt-0.5 block h-[4px] overflow-hidden rounded-full bg-[var(--bg-active)]">
              <span className="block h-full rounded-full" style={{ width: `${s.pct}%`, background: fillColor(s.pct) }} />
            </span>
          </span>
        );
      })}
    </span>
  );
}
