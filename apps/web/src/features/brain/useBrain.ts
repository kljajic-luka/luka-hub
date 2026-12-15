import { useCallback, useMemo, type RefObject, type SetStateAction } from "react";
import type { BrainSyncResult, BrainSyncStatus, PendingReviewSummary, ReviewItemRecord, ThreadMessage, WorkspaceKind } from "../../types.ts";
import { captureContext, distillThread, fetchReviewItems, fetchRunActivity, triggerBrainSync } from "../../api.ts";
import { markDistillOfferDismissed, markThreadDistilled, readDistillOfferState } from "../../utils/distillOffer.ts";
import type { CaptureDraft } from "../../components/CaptureModal.tsx";

interface UseBrainInputs {
  activeWorkspaceIdRef: RefObject<string>;
  activeThreadIdRef: RefObject<string | null>;
  lastLoadedWsRef: RefObject<{ wsId: string; at: number; } | null>;
  loadWorkspaceDetails: (wsId: string, threadId?: string | null, wsKindHint?: WorkspaceKind, opts?: { onlyIfStale?: boolean; }) => Promise<void>;
  showToast: (message: string, tone?: "success" | "info" | "error") => void;
  setCaptureDraft: (value: SetStateAction<CaptureDraft | null>) => void;
  setCaptureModalOpen: (value: SetStateAction<boolean>) => void;
  setBrainSyncBusy: (value: SetStateAction<boolean>) => void;
  setError: (msg: string | null) => void;
  setBrainSyncStatus: (value: SetStateAction<BrainSyncStatus | null>) => void;
  setLastBrainSyncResult: (value: SetStateAction<BrainSyncResult | null>) => void;
  activeWorkspaceId: string;
  activeThreadId: string | null;
  distillBusy: boolean;
  messagesByThreadRef: RefObject<Record<string, ThreadMessage[]>>;
  setDistillOfferTick: (value: SetStateAction<number>) => void;
  setDistillBusy: (value: SetStateAction<boolean>) => void;
  setPendingReviewItems: (value: SetStateAction<PendingReviewSummary[]>) => void;
  setReviewSheetTarget: (value: SetStateAction<{ workspaceId: string; threadId: string | null; items: ReviewItemRecord[]; loading: boolean; error: string | null; } | null>) => void;
  setDistillSheetOpen: (value: SetStateAction<boolean>) => void;
  reviewLoadSeqRef: RefObject<number>;
  distillOfferTick: number;
  messages: ThreadMessage[];
}

export function useBrain({ activeWorkspaceIdRef, activeThreadIdRef, lastLoadedWsRef, loadWorkspaceDetails, showToast, setCaptureDraft, setCaptureModalOpen, setBrainSyncBusy, setError, setBrainSyncStatus, setLastBrainSyncResult, activeWorkspaceId, activeThreadId, distillBusy, messagesByThreadRef, setDistillOfferTick, setDistillBusy, setPendingReviewItems, setReviewSheetTarget, setDistillSheetOpen, reviewLoadSeqRef, distillOfferTick, messages }: UseBrainInputs) {
  // 1-tap capture with assist: true + graceful fallback to CaptureModal if offline
  const handleCaptureFromMessage = useCallback(
    async (msg: ThreadMessage, kind: "idea" | "adr" | "state") => {
      const wsId = activeWorkspaceIdRef.current;
      const tid = activeThreadIdRef.current;
      try {
        await captureContext({
          kind,
          workspaceId: wsId,
          threadId: tid ?? undefined,
          messageId: msg.id.startsWith("local-") ? undefined : msg.id,
          content: msg.content,
          assist: true,
          mergeState: kind === "state" ? true : undefined
        });
        lastLoadedWsRef.current = null;
        await loadWorkspaceDetails(wsId, tid);
        showToast(
          kind === "idea"
            ? "Distilled & saved Idea"
            : kind === "adr"
              ? "Distilled & drafted ADR"
              : "Distilled & updated STATE.md",
          "success"
        );
      } catch {
        // Graceful fallback to prefilled manual dialog
        const firstLine = msg.content.split("\n").find((l) => l.trim())?.slice(0, 80) ?? "";
        setCaptureDraft({
          kind,
          title: firstLine.replace(/^#+\s*/, ""),
          body: msg.content,
          context: msg.content,
          sourceNote: "Agent distillation unavailable — review & save directly."
        });
        setCaptureModalOpen(true);
      }
    },
    [loadWorkspaceDetails, showToast]
  );
  async function handleSyncBrain(action: "pull" | "push" | "sync", confirmPush = false) {
    setBrainSyncBusy(true);
    setError(null);
    try {
      const res = await triggerBrainSync({ action, confirmPush });
      setBrainSyncStatus(res.status);
      setLastBrainSyncResult(res);
      await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
      if (res.pushed) {
        showToast("Brain pushed to GitHub");
      } else if (res.committed) {
        showToast(`Committed Markdown (${res.commitSha})`);
      } else if (res.pulled) {
        showToast("Brain pulled cleanly");
      } else {
        showToast("Global Brain is up to date");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Brain sync failed");
    } finally {
      setBrainSyncBusy(false);
    }
  }
  const handleSaveWhatWeLearned = useCallback(async () => {
    const tid = activeThreadIdRef.current;
    if (!tid || distillBusy) return;
    const count = (messagesByThreadRef.current[tid] ?? []).length;
    markDistillOfferDismissed(tid, count);
    setDistillOfferTick((n) => n + 1);
    setDistillBusy(true);
    try {
      const res = await distillThread({ threadId: tid });
      markThreadDistilled(tid, count);
      setDistillOfferTick((n) => n + 1);
      await loadWorkspaceDetails(activeWorkspaceIdRef.current, tid);
      void fetchRunActivity()
        .then((res) => setPendingReviewItems(res.pendingReviewItems ?? []))
        .catch(() => undefined);
      setReviewSheetTarget(null);
      setDistillSheetOpen(true);
      showToast(
        res.items.length > 0
          ? `Prepared ${res.items.length} review item${res.items.length === 1 ? "" : "s"}`
          : "Nothing new to capture"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to distill thread", "error");
    } finally {
      setDistillBusy(false);
    }
  }, [distillBusy, loadWorkspaceDetails, showToast]);
  const openReviewForScope = useCallback(
    async (scope: { workspaceId: string; threadId?: string | null }) => {
      const seq = ++reviewLoadSeqRef.current;
      const threadId = scope.threadId ?? null;
      setReviewSheetTarget({
        workspaceId: scope.workspaceId,
        threadId,
        items: [],
        loading: true,
        error: null
      });
      setDistillSheetOpen(true);
      try {
        const items = await fetchReviewItems({
          workspaceId: scope.workspaceId,
          threadId: threadId ?? undefined,
          status: "pending"
        });
        if (reviewLoadSeqRef.current !== seq) return;
        setReviewSheetTarget({
          workspaceId: scope.workspaceId,
          threadId,
          items,
          loading: false,
          error: null
        });
      } catch (err) {
        if (reviewLoadSeqRef.current !== seq) return;
        setReviewSheetTarget({
          workspaceId: scope.workspaceId,
          threadId,
          items: [],
          loading: false,
          error: err instanceof Error ? err.message : "Failed to load proposals"
        });
      }
    },
    []
  );
  const distillOfferState = useMemo(
    () => (distillOfferTick >= 0 ? readDistillOfferState(activeThreadId) : {}),
    [activeThreadId, distillOfferTick]
  );
  const alreadyDistilledOnThread = useMemo(() => {
    if (!activeThreadId) return false;
    return (
      typeof distillOfferState.distilledAtCount === "number" &&
      distillOfferState.distilledAtCount >= messages.length &&
      messages.length > 0
    );
  }, [activeThreadId, distillOfferState.distilledAtCount, messages.length]);
  return { openReviewForScope, handleSyncBrain, distillOfferState, handleSaveWhatWeLearned, handleCaptureFromMessage, alreadyDistilledOnThread };
}
