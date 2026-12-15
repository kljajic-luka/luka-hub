import type { AccountsState } from "../../components/AccountControls.tsx";
import { useCallback, useMemo, type RefObject, type SetStateAction } from "react";
import { capacityBanner, capacityTrigger, rankCapacityOptions, saveDismissedCapacityKeys, type CapacityOption } from "../../utils/capacity.ts";
import { wallTargetFor } from "../../utils/quotaWall.ts";
import { switchThreadCapacity } from "../../api.ts";
import type { TelemetryPayload, ThreadMessage, ThreadRecord } from "../../types.ts";
import type { ActiveThreadRun } from "../../utils/threadSessions.ts";

interface UseCapacityInputs {
  accountsState: AccountsState;
  selectedAgent: string;
  activeThread: ThreadRecord | null;
  telemetry: TelemetryPayload | null;
  messages: ThreadMessage[];
  busy: boolean;
  dismissedCapacityKeys: string[];
  setDismissedCapacityKeys: (value: SetStateAction<string[]>) => void;
  capacityBusyId: string | null;
  runsByThreadRef: RefObject<Record<string, ActiveThreadRun>>;
  showToast: (message: string, tone?: "success" | "info" | "error") => void;
  setCapacityBusyId: (value: SetStateAction<string | null>) => void;
  setError: (msg: string | null) => void;
  setThreads: (value: SetStateAction<ThreadRecord[]>) => void;
  setSelectedAgentForThread: (threadId: string | null | undefined, agent: string) => void;
  loadThreadMessages: (threadId: string, opts?: { syncSelectedAgent?: boolean; }) => Promise<ThreadRecord>;
  setThreadError: (threadId: string | null | undefined, msg: string | null) => void;
}

export function useCapacity({ accountsState, selectedAgent, activeThread, telemetry, messages, busy, dismissedCapacityKeys, setDismissedCapacityKeys, capacityBusyId, runsByThreadRef, showToast, setCapacityBusyId, setError, setThreads, setSelectedAgentForThread, loadThreadMessages, setThreadError }: UseCapacityInputs) {
  const capacityOptions = useMemo(
    () =>
      rankCapacityOptions({
        accounts: accountsState.accounts,
        selectedAgent,
        hasThread: Boolean(activeThread),
        isAgentAvailable: (id) => telemetry?.agents.find((a) => a.id === id)?.available ?? true
      }),
    [accountsState.accounts, activeThread, selectedAgent, telemetry?.agents]
  );
  const capacityAlert = useMemo(
    () =>
      capacityTrigger({
        accounts: accountsState.accounts,
        selectedAgent,
        threadId: activeThread?.id ?? null,
        messages: activeThread ? messages : []
      }),
    [accountsState.accounts, activeThread, messages, selectedAgent]
  );
  /** The engine with the most room besides the one given (agents plan, slice d). */
  const quotaTargetFor = useMemo(() => wallTargetFor(accountsState.accounts, telemetry?.agents), [accountsState.accounts, telemetry?.agents]);
  const capacityStrip = useMemo(
    () => (capacityAlert ? capacityBanner(capacityAlert, capacityOptions, quotaTargetFor(capacityAlert.agent)) : null),
    [capacityAlert, capacityOptions, quotaTargetFor]
  );
  const showCapacityBanner =
    capacityAlert !== null && Boolean(capacityStrip?.show) && !busy && !dismissedCapacityKeys.includes(capacityAlert.dismissKey);

  const dismissCapacityBanner = useCallback(() => {
    if (!capacityAlert) return;
    setDismissedCapacityKeys((prev) => {
      const next = [...prev.filter((k) => k !== capacityAlert.dismissKey), capacityAlert.dismissKey];
      saveDismissedCapacityKeys(next);
      return next;
    });
  }, [capacityAlert]);

  const handlePickCapacity = useCallback(
    async (option: CapacityOption) => {
      const targetThread = activeThread;
      if (option.disabled || capacityBusyId) return;
      if (targetThread && runsByThreadRef.current[targetThread.id]) {
        showToast("Wait for this thread's current turn to finish, then switch");
        return;
      }
      setCapacityBusyId(option.id);
      setError(null);
      try {
        // No thread on agy yet: a pool hop is a model pick, an account switch just the account.
        if (option.kind !== "cross_agent" && (!targetThread || targetThread.activeAgent !== "antigravity")) {
          if (option.account !== undefined && !(await accountsState.pickAgyAccount(option.account))) return;
          if (option.model) await accountsState.select("antigravity", { model: option.model, effort: option.effort });
          showToast(`${option.label} (${option.detail})`);
          return;
        }
        if (!targetThread) return;
        const res = await switchThreadCapacity(targetThread.id, {
          targetAgent: option.targetAgent,
          ...(option.model ? { model: option.model } : {}),
          ...(option.effort !== undefined ? { effort: option.effort } : {}),
          ...(option.account !== undefined ? { account: option.account } : {})
        });
        setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
        if (res.account) accountsState.apply(res.account, targetThread.id);
        if (res.switchType === "cross_agent") {
          setSelectedAgentForThread(targetThread.id, res.thread.activeAgent);
          await loadThreadMessages(targetThread.id);
          showToast(`Handed off to ${option.label.replace(/^Hand off to /, "")}: same thread and worktree. The next turn carries the brief.`);
        } else if (res.switchType === "account_switch") {
          showToast(`${option.label}: the next turn picks up this conversation (or a handoff brief if agy can't resume it)`);
        } else {
          showToast(`${option.label}: same agy session, nothing lost`);
        }
      } catch (err) {
        setThreadError(
          targetThread?.id,
          err instanceof Error ? err.message : "Capacity switch failed"
        );
      } finally {
        setCapacityBusyId(null);
      }
    },
    [accountsState, activeThread, capacityBusyId, loadThreadMessages, setError, setThreadError, showToast]
  );
  return { handlePickCapacity, capacityOptions, quotaTargetFor, showCapacityBanner, capacityAlert, capacityStrip, dismissCapacityBanner };
}
