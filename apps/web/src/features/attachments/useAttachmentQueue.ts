import type { AttachmentStripState } from "../../utils/attachmentTileStrip.ts";
import type { HeavySendPromptState } from "../../components/composer/AttachmentReviewDialogs.tsx";
import type { AttachmentDraftRecord, AttachmentImageSize, AttachmentPictureMode } from "@luka-ai-hub/core/attachments";
import { filesToSend, isTakenElsewhere, joinDraftTexts, putTilesFirst, tilesFromReceipts, type QueuedPrompt } from "../../utils/followUps.ts";
import { removeSentTiles, type AttachmentSendFiles } from "../../utils/attachmentSend.ts";
import type { FileMark } from "@luka-ai-hub/core/fileMarks";
import type { ThreadMode, ThreadRecord, WorkspaceKind, WorkspaceWithMeta } from "../../types.ts";
import { newTileId, updateStripMapForKey, type FlushedDraft } from "./stripMap.ts";
import { getOrCreateAttachmentDeviceId } from "../../utils/attachmentDraftSync.ts";
import { ApiError, errorCode, queueFollowUp, removeFollowUp, takeBackFollowUp } from "../../api.ts";
import { extractHeavySendError, heavySendFilesSignature, type HeavySendConsent } from "../../utils/attachmentReview.ts";
import { getAgentVisual } from "../../utils/format.ts";
import { focusNativeComposer } from "../../utils/nativeComposer.ts";
import { homeDraftWorkspace, isHomeDraftKey, planDraftMove, type PendingSend } from "../../utils/draftRouting.ts";
import type { FormEvent, RefObject, SetStateAction } from "react";
import type { ActiveThreadRun } from "../../utils/threadSessions.ts";
import type { TidyState } from "../../utils/promptTidy.ts";

interface UseAttachmentQueueInputs {
  attachmentStripKey: string;
  flushDraftForSend: (key: string, text: string) => Promise<FlushedDraft>;
  updateQueuedPrompts: (update: (current: QueuedPrompt[]) => QueuedPrompt[]) => void;
  /** What he marked in files goes with the message, and comes back with it. */
  marks: { sent: (thread: string, marks: readonly FileMark[]) => void; giveBack: (thread: string, marks: readonly FileMark[] | undefined) => void };
  setPromptForKey: (key: string, nextVal: string | ((cur: string) => string)) => void;
  attachmentStripsRef: RefObject<Record<string, AttachmentStripState>>;
  setAttachmentStripsByKey: (value: SetStateAction<Record<string, AttachmentStripState>>) => void;
  settleTakenDraft: (input: { key: string; promptKey: string; text: string; files: AttachmentSendFiles; threadIds: readonly string[]; draft: AttachmentDraftRecord | null; }) => Promise<string | null>;
  joinServerDraft: (key: string, promptKey: string, draft: AttachmentDraftRecord) => void;
  showToast: (message: string, tone?: "success" | "info" | "error" | "quiet") => void;
  dropFollowUp: (id: string) => void;
  finishSentDraft: (key: string, files: AttachmentSendFiles) => void;
  runsByThreadRef: RefObject<Record<string, ActiveThreadRun>>;
  stopGeneration: (targetThreadId?: string | null, nextQueuedId?: string) => void;
  goneFollowUpsRef: RefObject<Set<string>>;
  scheduleAttachmentDraftSync: (key: string, delayMs?: number) => void;
  setHeavySendPrompt: (value: SetStateAction<HeavySendPromptState | null>) => void;
  attachmentStripHandlers: { onRemove: (clientItemId: string) => void; onUndo: () => void; onDismissUndo: () => void; onReorder: (fromIndex: number, toIndex: number) => void; onSelectPages: (clientItemId: string, pages: number[] | null) => void; onSelectSize: (clientItemId: string, size: AttachmentImageSize) => void; onSelectMode: (clientItemId: string, mode: AttachmentPictureMode) => void; onApprovePictureSecret: (approvalKey: string) => void; onRevokePictureSecret: (approvalKey: string) => void; onMoveDelta: (clientItemId: string, delta: -1 | 1) => void; onCancel: (clientItemId: string) => void; onRetry: (clientItemId: string) => void; onOpenViewer: (clientItemId: string) => void; onCloseViewer: () => void; };
  /** The send of the moment: an answer given later must not run an older one (F55). */
  handleSendRef: RefObject<(e?: FormEvent, opts?: { steer?: boolean; consent?: HeavySendConsent; accepted?: (target: string) => void }) => Promise<void>>;
  loadThreadMessages: (threadId: string, opts?: { syncSelectedAgent?: boolean; }) => Promise<ThreadRecord>;
  attachmentSyncTimersRef: RefObject<Record<string, number>>;
  hydratedAttachmentDraftKeysRef: RefObject<Set<string>>;
  attachmentDraftTargetRef: RefObject<Record<string, { workspaceId: string; threadId?: string | null; preThreadKey?: string | null; }>>;
  attachmentPromptKeyRef: RefObject<Record<string, string>>;
  attachmentDraftRevisionRef: RefObject<Record<string, number>>;
  setPictureSecretApprovals: (value: SetStateAction<string[]>) => void;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  draftKeyRef: RefObject<string>;
  activeThreadIdRef: RefObject<string | null>;
  workspaces: WorkspaceWithMeta[];
  activeWorkspaceIdRef: RefObject<string>;
  tidyRef: RefObject<TidyState>;
  sendingKeysRef: RefObject<Set<string>>;
  pendingSendsRef: RefObject<Record<string, PendingSend>>;
  voiceDraftKeyRef: RefObject<string | null>;
  draftsByThreadRef: RefObject<Record<string, string>>;
  activeStripKeyRef: RefObject<string>;
  selectedAgentByThreadRef: RefObject<Record<string, string>>;
  setDraftsByThread: (value: SetStateAction<Record<string, string>>) => void;
  setSelectedAgentByThread: (value: SetStateAction<Record<string, string>>) => void;
  setActiveWorkspaceId: (value: SetStateAction<string>) => void;
  loadWorkspaceDetails: (wsId: string, threadId?: string | null, wsKindHint?: WorkspaceKind, opts?: { onlyIfStale?: boolean; }) => Promise<void>;
}

export function useAttachmentQueue({ attachmentStripKey, flushDraftForSend, updateQueuedPrompts, marks, setPromptForKey, attachmentStripsRef, setAttachmentStripsByKey, settleTakenDraft, joinServerDraft, showToast, dropFollowUp, finishSentDraft, runsByThreadRef, stopGeneration, goneFollowUpsRef, scheduleAttachmentDraftSync, setHeavySendPrompt, attachmentStripHandlers, handleSendRef, loadThreadMessages, attachmentSyncTimersRef, hydratedAttachmentDraftKeysRef, attachmentDraftTargetRef, attachmentPromptKeyRef, attachmentDraftRevisionRef, setPictureSecretApprovals, composerRef, draftKeyRef, activeThreadIdRef, workspaces, activeWorkspaceIdRef, tidyRef, sendingKeysRef, pendingSendsRef, voiceDraftKeyRef, draftsByThreadRef, activeStripKeyRef, selectedAgentByThreadRef, setDraftsByThread, setSelectedAgentByThread, setActiveWorkspaceId, loadWorkspaceDetails }: UseAttachmentQueueInputs) {
  async function queueWithFiles(
    item: QueuedPrompt & { files: AttachmentSendFiles; mode: ThreadMode },
    promptText: string,
    steer: boolean,
    heavySendApproval?: string,
    accepted?: (target: string) => void
  ) {
    const key = attachmentStripKey;
    const { id, threadId, files, text } = item;
    const saving = flushDraftForSend(key, promptText);
    updateQueuedPrompts((prev) => [...prev, { ...item, keep: "saving" }]);
    setPromptForKey(threadId, "");
    marks.sent(threadId, item.fileMarks ?? []);
    const sent = new Set(files.receipts.map((r) => r.clientItemId ?? ""));
    updateStripMapForKey(key, (cur) => removeSentTiles(cur, sent), attachmentStripsRef, setAttachmentStripsByKey);
    const putBack = () => {
      updateQueuedPrompts((prev) => prev.filter((q) => q.id !== id));
      updateStripMapForKey(key, (cur) => putTilesFirst(cur, tilesFromReceipts(files.receipts, newTileId)), attachmentStripsRef, setAttachmentStripsByKey);
      setPromptForKey(threadId, (here) => joinDraftTexts(promptText, here));
      marks.giveBack(threadId, item.fileMarks);
    };
    const taken = async (draft: AttachmentDraftRecord | null) => {
      updateQueuedPrompts((prev) => prev.filter((q) => q.id !== id));
      const home = await settleTakenDraft({ key, promptKey: threadId, text, files, draft, threadIds: [threadId] });
      if (!home) putBack();
    };
    const flushed = await saving;
    if (flushed.status === "taken") return taken(flushed.draft);
    if (flushed.status !== "ok") {
      putBack();
      if (flushed.status === "changed") {
        joinServerDraft(key, threadId, flushed.draft);
        showToast("This draft changed on another device. Both versions are here: check it, then send again.");
      } else showToast(flushed.message, "error");
      return;
    }
    const secretApprovals = files.pictureSecretApprovals;
    const payload = {
      id, text, attachments: files.items, deviceId: getOrCreateAttachmentDeviceId(), draftRevision: flushed.revision,
      options: {
        agent: item.agent, persona: item.persona, mode: item.mode, provenance: item.provenance,
        tidyFrame: item.tidyFrame, tidyFrameShown: item.tidyFrameShown,
        ...(item.fileMarks?.length ? { fileMarks: item.fileMarks } : {}),
        handoffIntent: item.handoffIntent, handoffOverrideMarkdown: item.handoffOverrideMarkdown,
        ...(heavySendApproval ? { heavySendApproval } : {}),
        ...(secretApprovals?.length ? { pictureSecretApprovals: secretApprovals } : {})
      }
    };
    try {
      const queued = await queueFollowUp(threadId, payload)
        // A lost answer is not a lost follow-up: the same id again returns the first one.
        .catch((err: unknown) => { if (err instanceof ApiError) throw err; return queueFollowUp(threadId, payload); });
      const { item: stored } = queued;
      if (!stored) dropFollowUp(id);
      else updateQueuedPrompts((prev) => prev.map((q) => {
        if (q.id !== id) return q;
        const storedApprovals = stored.options.pictureSecretApprovals;
        const rebuilt = filesToSend(stored.files);
        return {
          ...q,
          keep: "stored",
          storedAt: Date.now(),
          deviceId: stored.deviceId,
          ...(storedApprovals?.length ? { pictureSecretApprovals: storedApprovals } : {}),
          files: rebuilt
            ? { ...rebuilt, ...(storedApprovals?.length ? { pictureSecretApprovals: storedApprovals } : {}) }
            : undefined
        };
      }));
      finishSentDraft(key, files);
      accepted?.(threadId);
      if (steer && runsByThreadRef.current[threadId]) stopGeneration(threadId, id);
      else showToast("Follow-up queued", "quiet");
    } catch (err) {
      if (isTakenElsewhere(errorCode(err))) return taken(null);
      putBack();
      // The composer's version is the one that counts now.
      goneFollowUpsRef.current.add(id);
      void removeFollowUp(threadId, id).catch(() => undefined);
      scheduleAttachmentDraftSync(key);
      const heavyErr = err instanceof ApiError ? extractHeavySendError(err.body) : null;
      if (heavyErr) {
        const firstTileId = attachmentStripsRef.current[key]?.tiles[0]?.item.clientItemId;
        // The yes is for these words, files and engine in this draft: the send checks them again.
        const consent: HeavySendConsent = {
          approvalKey: heavyErr.heavy.approvalKey,
          draftKey: threadId,
          words: text,
          engine: item.agent,
          files: heavySendFilesSignature(files.items)
        };
        let answered = false;
        setHeavySendPrompt({
          heavy: heavyErr.heavy,
          engine: heavyErr.engine,
          engineLabel: getAgentVisual(heavyErr.engine).shortName,
          actionLabel: "Queue anyway",
          words: text,
          ...(firstTileId
            ? {
                onReviewFiles: () => {
                  setHeavySendPrompt(null);
                  attachmentStripHandlers.onOpenViewer(firstTileId);
                }
              }
            : {}),
          onConfirm: () => {
            if (answered) return;
            answered = true;
            setHeavySendPrompt(null);
            void handleSendRef.current(undefined, { steer, consent, accepted });
          },
          onCancel: () => setHeavySendPrompt(null)
        });
        return;
      }
      showToast(err instanceof ApiError ? err.message : "The hub did not answer. Your message is back in the composer.", "error");
    }
  }

  /** Back into the composer: words, files and order, in front of what he has there now. */
  async function takeBackWithFiles(item: QueuedPrompt) {
    const { id, threadId, files } = item;
    if (!files) return;
    const mark = (takingBack: boolean) => updateQueuedPrompts((prev) => prev.map((q) => (q.id === id ? { ...q, takingBack } : q)));
    mark(true);
    const deviceId = getOrCreateAttachmentDeviceId();
    try {
      const back = await takeBackFollowUp(threadId, id, deviceId)
        .catch((err: unknown) => { if (err instanceof ApiError) throw err; return takeBackFollowUp(threadId, id, deviceId); });
      const ids = new Set(files.items.map((i) => i.attachmentId));
      const items = back.draft.items.filter((i) => i.attachmentId && ids.has(i.attachmentId));
      dropFollowUp(id);
      if (!back.item && (back.sent || items.length < ids.size)) {
        showToast(back.sent ? "This follow-up was already sent" : "This follow-up was taken back on another device");
        void loadThreadMessages(threadId).catch(() => undefined);
        return;
      }
      window.clearTimeout(attachmentSyncTimersRef.current[threadId]);
      delete attachmentSyncTimersRef.current[threadId];
      hydratedAttachmentDraftKeysRef.current.add(threadId);
      attachmentDraftTargetRef.current[threadId] = { workspaceId: back.draft.workspaceId, threadId };
      attachmentPromptKeyRef.current[threadId] = threadId;
      attachmentDraftRevisionRef.current[threadId] = back.draft.revision;
      updateStripMapForKey(threadId, (cur) => putTilesFirst(cur, items), attachmentStripsRef, setAttachmentStripsByKey);
      const approvals = files.pictureSecretApprovals ?? item.pictureSecretApprovals;
      if (approvals?.length) {
        setPictureSecretApprovals((prev) => Array.from(new Set([...prev, ...approvals])));
      }
      if (item.text) {
        setPromptForKey(threadId, (current) =>
          // Gone already (a lost answer, or the other device): its words may be here too.
          !current.trim() || (!back.item && current.includes(item.text)) ? current || item.text : `${item.text}\n${current}`);
      }
      marks.giveBack(threadId, item.fileMarks);
      scheduleAttachmentDraftSync(threadId);
      focusNativeComposer();
      window.requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
    } catch (err) {
      mark(false);
      showToast(err instanceof ApiError ? err.message : "The hub did not answer. The follow-up is still waiting.", "error");
    }
  }

  async function removeQueued(item: QueuedPrompt) {
    dropFollowUp(item.id);
    if (!item.files) return;
    try {
      const { removed, sent } = await removeFollowUp(item.threadId, item.id);
      if (!removed && sent) showToast("This follow-up was already sent");
    } catch {
      goneFollowUpsRef.current.delete(item.id);
      updateQueuedPrompts((prev) => (prev.some((q) => q.id === item.id) ? prev : [...prev, item]));
      showToast("The hub did not answer. The follow-up is still waiting.", "error");
    }
  }
  function moveDraftHere(toWorkspaceId: string) {
    const from = draftKeyRef.current;
    if (activeThreadIdRef.current || !isHomeDraftKey(from)) return;
    const nameOf = (id: string | null) => workspaces.find((w) => w.id === id)?.name ?? "this project";
    const fromWs = homeDraftWorkspace(from) ?? activeWorkspaceIdRef.current;
    const tidyNow = tidyRef.current;
    const busy = sendingKeysRef.current.has(from) || pendingSendsRef.current[from]
      ? "sending"
      : tidyNow.phase !== "idle" && tidyNow.key === from
        ? "tidy"
        : voiceDraftKeyRef.current === from
          ? "voice"
          : null;
    const move = planDraftMove({
      drafts: draftsByThreadRef.current,
      from,
      toWorkspaceId,
      fromName: nameOf(fromWs),
      toName: nameOf(toWorkspaceId),
      files: attachmentStripsRef.current[activeStripKeyRef.current]?.tiles.length ?? 0,
      busy
    });
    if (move.status === "blocked") return showToast(move.reason, "error");
    if (move.status === "same") return;
    // An engine he picked for this draft goes with it; engines are the same in every project.
    const agent = selectedAgentByThreadRef.current[from];
    draftsByThreadRef.current = move.drafts;
    setDraftsByThread(move.drafts);
    if (agent) setSelectedAgentByThread((prev) => {
      const next = { ...prev, [move.to]: agent };
      selectedAgentByThreadRef.current = next;
      return next;
    });
    const ws = workspaces.find((w) => w.id === toWorkspaceId);
    activeWorkspaceIdRef.current = toWorkspaceId;
    setActiveWorkspaceId(toWorkspaceId);
    void loadWorkspaceDetails(toWorkspaceId, null, ws?.kind, { onlyIfStale: true }).catch(() => undefined);
    showToast(`Draft moved to ${nameOf(toWorkspaceId)}`);
    requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
  }
  return { queueWithFiles, moveDraftHere, takeBackWithFiles, removeQueued };
}
