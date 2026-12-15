import { LazyCaptureModal, LazyDecisionHistoryModal, LazyDistillReviewSheet } from "./lazy.ts";
import { fetchRunActivity, fetchWorkspaces } from "../../api.ts";
import type { RefObject, SetStateAction } from "react";
import type { PendingReviewSummary, ReviewItemRecord, RoleSourceView, ThreadRecord, WorkspaceKind, WorkspaceWithMeta } from "../../types.ts";
import type { CaptureDraft } from "../../components/CaptureModal.tsx";
import type { MountHistory } from "../../hooks/useThreadHistory.ts";

interface BrainOverlaysProps {
  captureModalOpen: boolean;
  setCaptureModalOpen: (value: SetStateAction<boolean>) => void;
  activeWorkspaceId: string;
  activeWorkspace: WorkspaceWithMeta;
  captureDraft: CaptureDraft | null;
  loadWorkspaceDetails: (wsId: string, threadId?: string | null, wsKindHint?: WorkspaceKind, opts?: { onlyIfStale?: boolean; }) => Promise<void>;
  activeThreadId: string | null;
  showToast: (message: string, tone?: "success" | "info" | "error") => void;
  decisionModalOpen: boolean;
  setDecisionModalOpen: (value: SetStateAction<boolean>) => void;
  decisionModalTopic: string | null;
  decisionsSource: RoleSourceView | null;
  distillSheetOpen: boolean;
  setDistillSheetOpen: (value: SetStateAction<boolean>) => void;
  reviewLoadSeqRef: RefObject<number>;
  setReviewSheetTarget: (value: SetStateAction<{ workspaceId: string; threadId: string | null; items: ReviewItemRecord[]; loading: boolean; error: string | null; } | null>) => void;
  reviewSheetTarget: { workspaceId: string; threadId: string | null; items: ReviewItemRecord[]; loading: boolean; error: string | null; } | null;
  workspaces: WorkspaceWithMeta[];
  reviewItems: ReviewItemRecord[];
  openReviewForScope: (scope: { workspaceId: string; threadId?: string | null; }) => Promise<void>;
  setPendingReviewItems: (value: SetStateAction<PendingReviewSummary[]>) => void;
  setWorkspaces: (value: SetStateAction<WorkspaceWithMeta[]>) => void;
  activeWorkspaceIdRef: RefObject<string>;
  activeThreadIdRef: RefObject<string | null>;
  viewModeRef: RefObject<"thread" | "hub">;
  mountHistory: RefObject<MountHistory | null>;
  mainScrollRef: RefObject<HTMLElement | null>;
  navigateToHistory: (target: HTMLElement, block: ScrollLogicalPosition) => void;
  threadsRef: RefObject<ThreadRecord[]>;
  pendingJumpMessageRef: RefObject<{ threadId: string; messageId: string; } | null>;
  handleSelectThread: (thread: ThreadRecord, question?: { focus: boolean; }, review?: boolean) => Promise<void>;
}

export function BrainOverlays({ captureModalOpen, setCaptureModalOpen, activeWorkspaceId, activeWorkspace, captureDraft, loadWorkspaceDetails, activeThreadId, showToast, decisionModalOpen, setDecisionModalOpen, decisionModalTopic, decisionsSource, distillSheetOpen, setDistillSheetOpen, reviewLoadSeqRef, setReviewSheetTarget, reviewSheetTarget, workspaces, reviewItems, openReviewForScope, setPendingReviewItems, setWorkspaces, activeWorkspaceIdRef, activeThreadIdRef, viewModeRef, mountHistory, mainScrollRef, navigateToHistory, threadsRef, pendingJumpMessageRef, handleSelectThread }: BrainOverlaysProps) {
  return (
    <>
      {captureModalOpen && (
          <LazyCaptureModal
            open={captureModalOpen}
            onOpenChange={setCaptureModalOpen}
            workspaceId={activeWorkspaceId}
            workspaceName={activeWorkspace.name}
            draft={captureDraft}
            onSaved={async (msg) => {
              await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
              showToast(msg);
            }}
          />
        )}

        {decisionModalOpen && (
          <LazyDecisionHistoryModal
            open={decisionModalOpen}
            onOpenChange={setDecisionModalOpen}
            workspaceId={activeWorkspaceId}
            workspaceName={activeWorkspace.name}
            initialTopic={decisionModalTopic}
            fileSource={decisionsSource?.kind === "file" ? decisionsSource : null}
            onSaved={async (msg) => {
              await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
              showToast(msg);
            }}
          />
        )}

        {distillSheetOpen && (
          <LazyDistillReviewSheet
            open={distillSheetOpen}
            onOpenChange={(open) => {
              setDistillSheetOpen(open);
              if (!open) {
                reviewLoadSeqRef.current += 1;
                setReviewSheetTarget(null);
              }
            }}
            workspaceId={reviewSheetTarget ? reviewSheetTarget.workspaceId : activeWorkspaceId}
            workspaceName={
              reviewSheetTarget
                ? (workspaces.find((w) => w.id === reviewSheetTarget.workspaceId)?.name ?? activeWorkspace.name)
                : activeWorkspace.name
            }
            threadId={reviewSheetTarget ? reviewSheetTarget.threadId : activeThreadId}
            items={reviewSheetTarget ? reviewSheetTarget.items : reviewItems}
            loading={reviewSheetTarget?.loading ?? false}
            loadError={reviewSheetTarget?.error ?? null}
            onRetryLoad={
              reviewSheetTarget
                ? () => void openReviewForScope({
                    workspaceId: reviewSheetTarget.workspaceId,
                    threadId: reviewSheetTarget.threadId
                  })
                : undefined
            }
            onRefresh={async () => {
              const activityPromise = fetchRunActivity()
                .then((res) => setPendingReviewItems(res.pendingReviewItems ?? []))
                .catch(() => undefined);
              if (reviewSheetTarget) {
                const target = reviewSheetTarget;
                await Promise.all([
                  activityPromise,
                  openReviewForScope({ workspaceId: target.workspaceId, threadId: target.threadId }),
                  fetchWorkspaces(false)
                    .then(({ workspaces: wsList }) => setWorkspaces(wsList))
                    .catch(() => undefined),
                  target.workspaceId === activeWorkspaceIdRef.current
                    ? loadWorkspaceDetails(activeWorkspaceIdRef.current, activeThreadIdRef.current)
                    : Promise.resolve()
                ]);
                return;
              }
              await Promise.all([
                activityPromise,
                loadWorkspaceDetails(activeWorkspaceId, activeThreadId),
                fetchWorkspaces(false)
                  .then(({ workspaces: wsList }) => setWorkspaces(wsList))
                  .catch(() => undefined)
              ]);
            }}
            onToast={showToast}
            isRepo={
              reviewSheetTarget
                ? (workspaces.find((w) => w.id === reviewSheetTarget.workspaceId)?.kind ?? "brain") === "repo"
                : activeWorkspace.kind === "repo"
            }
            onJumpToMessage={(messageId, itemThreadId) => {
              const targetThreadId = itemThreadId ?? reviewSheetTarget?.threadId ?? activeThreadIdRef.current;
              setDistillSheetOpen(false);
              setReviewSheetTarget(null);
              if (!targetThreadId) return;
              if (viewModeRef.current === "thread" && activeThreadIdRef.current === targetThreadId) {
                window.setTimeout(() => {
                  mountHistory.current?.(messageId);
                  const el = mainScrollRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageId)}"]`);
                  if (el) navigateToHistory(el, "center");
                }, 220);
                return;
              }
              const targetThread = threadsRef.current.find((t) => t.id === targetThreadId);
              if (targetThread) {
                pendingJumpMessageRef.current = { threadId: targetThread.id, messageId };
                void handleSelectThread(targetThread);
              }
            }}
          />
        )}
    </>
  );
}
