import type { HeavySendConsent } from "../../utils/attachmentReview.ts";
import { homeDraftKey, LEGACY_HOME_DRAFT } from "../../utils/draftRouting.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { cancelTileUpload, clearStrip, closeTileViewer, createAttachmentStripFixtures, dismissUndo, moveTileByDelta, openTileViewer, removeTile, reorderTile, retryTile, revokePreviewUrls, syncStripWithServerDraft, undoRemoveTile, updateTileInPlace, type AttachmentStripState } from "../../utils/attachmentTileStrip.ts";
import type { AttachmentUploadManager } from "../../utils/attachmentUploader.ts";
import { withImageMode, withImageSize, withSelectedPages, type AttachmentImageSize, type AttachmentPictureMode, type AttachmentSendPreview } from "@luka-ai-hub/core/attachments";
import type { HeavySendPromptState, MobileUploadPromptState } from "../../components/composer/AttachmentReviewDialogs.tsx";
import type { DestinationPromptState } from "../../components/composer/DraftDestinationDialog.tsx";
import { showsAttachmentFixtures, updateStripMapForKey } from "./stripMap.ts";
import { flushTargetInTurn as flushAttachmentDraftTarget, getOrCreatePreThreadKey, getOutboxEntry } from "../../utils/attachmentDraftSync.ts";
import { fetchAttachmentDraft } from "../../api.ts";
import { draftFilesSignature } from "../../utils/followUps.ts";
import type { ThreadRecord } from "../../types.ts";

interface UseAttachmentStripInputs {
  activeThreadId: string | null;
  activeWorkspaceId: string;
  draftKey: string;
  threads: ThreadRecord[];
  attachmentsEnabled: boolean;
}

export function useAttachmentStrip({ activeThreadId, activeWorkspaceId, draftKey, threads, attachmentsEnabled }: UseAttachmentStripInputs) {
  const attachmentStripKey = activeThreadId ?? (activeWorkspaceId ? homeDraftKey(activeWorkspaceId) : LEGACY_HOME_DRAFT);
  const [attachmentStripsByKey, setAttachmentStripsByKey] = useState<Record<string, AttachmentStripState>>({});
  const attachmentStripsRef = useRef<Record<string, AttachmentStripState>>({});
  attachmentStripsRef.current = attachmentStripsByKey;
  const activeStripKeyRef = useRef(attachmentStripKey);
  activeStripKeyRef.current = attachmentStripKey;
  const seededAttachmentFixtureKeysRef = useRef(new Set<string>());
  const hydratedAttachmentDraftKeysRef = useRef(new Set<string>());
  const photosInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const reselectInputRef = useRef<HTMLInputElement | null>(null);
  const reselectItemIdRef = useRef<string | null>(null);
  const [missingBytesKey, setMissingBytesKey] = useState<string | null>(null);
  const pendingCaretRef = useRef<{ key: string; caret: number } | null>(null);
  const attachmentUploadManagerRef = useRef<AttachmentUploadManager | null>(null);
  const isMobileUploadRef = useRef(false);
  const approvedHeavyKeyRef = useRef<HeavySendConsent | null>(null);
  const [pictureSecretApprovals, setPictureSecretApprovals] = useState<string[]>([]);
  const pictureSecretApprovalsRef = useRef<string[]>([]);
  pictureSecretApprovalsRef.current = pictureSecretApprovals;
  const [attachmentPreview, setAttachmentPreview] = useState<AttachmentSendPreview | null>(null);
  const [attachmentPreviewLoading, setAttachmentPreviewLoading] = useState(false);
  const [heavySendPrompt, setHeavySendPrompt] = useState<HeavySendPromptState | null>(null);
  const [destinationPrompt, setDestinationPrompt] = useState<DestinationPromptState | null>(null);
  const [mobileUploadPrompt, setMobileUploadPrompt] = useState<MobileUploadPromptState | null>(null);
  const attachmentDraftRevisionRef = useRef<Record<string, number>>({});
  /** The words and files the hub and this page last agreed on, per draft. */
  const attachmentDraftSyncedRef = useRef<Record<string, { text: string; ids: string }>>({});
  const attachmentDraftTargetRef = useRef<
    Record<string, { workspaceId: string; threadId?: string | null; preThreadKey?: string | null }>
  >({});
  const attachmentPromptKeyRef = useRef<Record<string, string>>({});
  const scheduleAttachmentDraftSyncRef = useRef<(key: string) => void>(() => undefined);
  const setPromptForKeyRef = useRef<(key: string, next: string | ((cur: string) => string)) => void>(() => undefined);
  const requestReselectRef = useRef<(clientItemId: string) => void>(() => undefined);
  const activeUploadScopeRef = useRef<{ workspaceId: string; threadId?: string | null }>({
    workspaceId: activeWorkspaceId,
    threadId: activeThreadId ?? null
  });
  activeUploadScopeRef.current = {
    workspaceId: activeWorkspaceId,
    threadId: activeThreadId ?? null
  };
  attachmentPromptKeyRef.current[attachmentStripKey] = draftKey;
  const openThreadWorkspaceId = threads.find((t) => t.id === activeThreadId)?.workspaceId;

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        attachmentUploadManagerRef.current?.pauseAllInFlight();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      attachmentUploadManagerRef.current?.dispose();
      attachmentUploadManagerRef.current = null;
      for (const strip of Object.values(attachmentStripsRef.current)) {
        revokePreviewUrls(clearStrip(strip).revokedUrls);
      }
    };
  }, []);

  useEffect(() => {
    if (!attachmentsEnabled) return;
    if (showsAttachmentFixtures()) {
      if (!seededAttachmentFixtureKeysRef.current.has(attachmentStripKey)) {
        seededAttachmentFixtureKeysRef.current.add(attachmentStripKey);
        if (!attachmentStripsRef.current[attachmentStripKey]) {
          updateStripMapForKey(
            attachmentStripKey,
            () => ({ state: createAttachmentStripFixtures(), revokedUrls: [] }),
            attachmentStripsRef,
            setAttachmentStripsByKey
          );
        }
      }
      return;
    }
    if (!activeWorkspaceId || hydratedAttachmentDraftKeysRef.current.has(attachmentStripKey)) return;
    // While a thread opens, the project can lag a render behind it.
    if (activeThreadId && openThreadWorkspaceId !== activeWorkspaceId) return;
    let cancelled = false;
    const target = activeThreadId
      ? { workspaceId: activeWorkspaceId, threadId: activeThreadId }
      : { workspaceId: activeWorkspaceId, preThreadKey: getOrCreatePreThreadKey(activeWorkspaceId) };
    attachmentDraftTargetRef.current[attachmentStripKey] = target;
    attachmentPromptKeyRef.current[attachmentStripKey] = draftKey;
    // An edit the page could not save before it closed goes first.
    const unsaved = getOutboxEntry(target) ? flushAttachmentDraftTarget(target).catch(() => undefined) : Promise.resolve();
    void unsaved
      .then(() => fetchAttachmentDraft(target))
      .then((res) => {
        if (cancelled) return;
        hydratedAttachmentDraftKeysRef.current.add(attachmentStripKey);
        attachmentDraftRevisionRef.current[attachmentStripKey] = res.draft.revision;
        attachmentDraftSyncedRef.current[attachmentStripKey] = { text: res.draft.text, ids: draftFilesSignature(res.draft.items) };
        if (res.draft.items.length === 0) return;
        const current = attachmentStripsRef.current[attachmentStripKey];
        if (current && current.tiles.length > 0) return;
        // A draft with files is one thing: on another device its words come along.
        setPromptForKeyRef.current(draftKey, (here) => here || res.draft.text);
        updateStripMapForKey(
          attachmentStripKey,
          (cur) => syncStripWithServerDraft(cur, res.draft.items),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [attachmentsEnabled, activeWorkspaceId, activeThreadId, openThreadWorkspaceId, attachmentStripKey, draftKey]);

  const attachmentStripHandlers = useMemo(
    () => ({
      onRemove: (clientItemId: string) => {
        const key = activeStripKeyRef.current;
        attachmentUploadManagerRef.current?.remove(clientItemId);
        updateStripMapForKey(
          key,
          (cur) => removeTile(cur, clientItemId),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onUndo: () => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => undoRemoveTile(cur),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onDismissUndo: () =>
        updateStripMapForKey(
          activeStripKeyRef.current,
          (cur) => dismissUndo(cur),
          attachmentStripsRef,
          setAttachmentStripsByKey
        ),
      onReorder: (fromIndex: number, toIndex: number) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => reorderTile(cur, fromIndex, toIndex),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onWorkspacePath: (clientItemId: string, path: string | null) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(key, (cur) => updateTileInPlace(cur, clientItemId, {
          item: { destination: path === null ? "agent_only" : "workspace_copy", workspaceRelPath: path }
        }), attachmentStripsRef, setAttachmentStripsByKey);
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onSelectPages: (clientItemId: string, pages: number[] | null) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => {
            const tile = cur.tiles.find((t) => t.item.clientItemId === clientItemId);
            return updateTileInPlace(cur, clientItemId, { item: { selection: withSelectedPages(tile?.item.selection, pages) } });
          },
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onSelectSize: (clientItemId: string, size: AttachmentImageSize) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => {
            const tile = cur.tiles.find((t) => t.item.clientItemId === clientItemId);
            return updateTileInPlace(cur, clientItemId, { item: { selection: withImageSize(tile?.item.selection, size) } });
          },
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onSelectMode: (clientItemId: string, mode: AttachmentPictureMode) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => {
            const tile = cur.tiles.find((t) => t.item.clientItemId === clientItemId);
            return updateTileInPlace(cur, clientItemId, { item: { selection: withImageMode(tile?.item.selection, mode) } });
          },
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onApprovePictureSecret: (approvalKey: string) => {
        setPictureSecretApprovals((prev) => (prev.includes(approvalKey) ? prev : [...prev, approvalKey]));
      },
      onRevokePictureSecret: (approvalKey: string) => {
        setPictureSecretApprovals((prev) => prev.filter((k) => k !== approvalKey));
      },
      onMoveDelta: (clientItemId: string, delta: -1 | 1) => {
        const key = activeStripKeyRef.current;
        updateStripMapForKey(
          key,
          (cur) => moveTileByDelta(cur, clientItemId, delta),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onCancel: (clientItemId: string) => {
        const key = activeStripKeyRef.current;
        attachmentUploadManagerRef.current?.cancel(clientItemId);
        updateStripMapForKey(
          key,
          (cur) => cancelTileUpload(cur, clientItemId),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
        scheduleAttachmentDraftSyncRef.current(key);
      },
      onRetry: (clientItemId: string) => {
        const key = activeStripKeyRef.current;
        const tile = attachmentStripsRef.current[key]?.tiles.find(
          (t) => t.item.clientItemId === clientItemId
        );
        if (tile?.item.state === "needs_reselect") {
          requestReselectRef.current(clientItemId);
          return;
        }
        const outcome = attachmentUploadManagerRef.current?.retry(
          clientItemId,
          activeUploadScopeRef.current
        );
        if (outcome?.mode === "needs_reselect") {
          updateStripMapForKey(
            key,
            (cur) =>
              cur.tiles.some((t) => t.item.clientItemId === clientItemId)
                ? {
                    state: {
                      ...cur,
                      tiles: cur.tiles.map((t) =>
                        t.item.clientItemId === clientItemId
                          ? {
                              ...t,
                              errorMessage: "Reselect file to continue",
                              item: {
                                ...t.item,
                                state: "needs_reselect",
                                statusNote: "Reselect file to continue"
                              }
                            }
                          : t
                      )
                    },
                    revokedUrls: []
                  }
                : { state: cur, revokedUrls: [] },
            attachmentStripsRef,
            setAttachmentStripsByKey
          );
          requestReselectRef.current(clientItemId);
          return;
        }
        updateStripMapForKey(
          key,
          (cur) => retryTile(cur, clientItemId),
          attachmentStripsRef,
          setAttachmentStripsByKey
        );
      },
      onOpenViewer: (clientItemId: string) =>
        updateStripMapForKey(
          activeStripKeyRef.current,
          (cur) => ({ state: openTileViewer(cur, clientItemId), revokedUrls: [] }),
          attachmentStripsRef,
          setAttachmentStripsByKey
        ),
      onCloseViewer: () =>
        updateStripMapForKey(
          activeStripKeyRef.current,
          (cur) => ({ state: closeTileViewer(cur), revokedUrls: [] }),
          attachmentStripsRef,
          setAttachmentStripsByKey
        )
    }),
    []
  );
  const stripHere = attachmentsEnabled ? (attachmentStripsByKey[attachmentStripKey] ?? null) : null;
  const hasFiles = Boolean(stripHere?.tiles.length);
  return { pendingCaretRef, setPromptForKeyRef, setPictureSecretApprovals, activeStripKeyRef, attachmentStripsRef, setAttachmentStripsByKey, scheduleAttachmentDraftSyncRef, attachmentDraftRevisionRef, attachmentDraftSyncedRef, attachmentDraftTargetRef, attachmentPromptKeyRef, hydratedAttachmentDraftKeysRef, attachmentStripKey, setHeavySendPrompt, attachmentStripHandlers, approvedHeavyKeyRef, setDestinationPrompt, attachmentPreview, pictureSecretApprovalsRef, isMobileUploadRef, stripHere, pictureSecretApprovals, setAttachmentPreview, setAttachmentPreviewLoading, openThreadWorkspaceId, hasFiles, attachmentUploadManagerRef, setMobileUploadPrompt, requestReselectRef, reselectItemIdRef, reselectInputRef, photosInputRef, cameraInputRef, filesInputRef, setMissingBytesKey, missingBytesKey, attachmentPreviewLoading, destinationPrompt, heavySendPrompt, mobileUploadPrompt };
}
