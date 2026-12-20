import { addPlaceholderTiles, type AttachmentStripState } from "../../utils/attachmentTileStrip.ts";
import type { AttachmentSendItemInput, AttachmentSendPreview } from "@luka-ai-hub/core/attachments";
import type { MobileUploadPromptState } from "../../components/composer/AttachmentReviewDialogs.tsx";
import { isAccountAgent, type AccountsState } from "../../components/AccountControls.tsx";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject, type SetStateAction } from "react";
import type { EffortLevel, ThreadMode, ThreadRecord } from "../../types.ts";
import { filterPictureSecretApprovals } from "../../utils/attachmentSend.ts";
import { showsAttachmentFixtures, updateStripMapForKey } from "./stripMap.ts";
import { previewAttachmentSend } from "../../api.ts";
import { turnPersonaFor } from "../../utils/personas.ts";
import { isReadingPictures, PICTURE_READING_MAX_RETRIES, PICTURE_READING_RETRY_MS } from "../../utils/attachmentPictures.ts";
import { appendWords, screenshotChips, type ScreenshotChip } from "../../utils/screenshotChips.ts";
import { buildAttachmentCostHint, previewMatchesSend, type HeavySendConsent } from "../../utils/attachmentReview.ts";
import { createAttachmentUploadManager, type AttachmentUploadManager } from "../../utils/attachmentUploader.ts";
import { postNativeAttachmentPicker, type NativeAttachedFilePayload, type NativeAttachmentSource, type NativePickerSource } from "../../utils/nativeComposer.ts";
import { createPickDeduper, readNativePickedFiles } from "../../utils/nativePick.ts";
import { longPasteOffer, pastedTextFilename, removePastedSpan, restorePastedSpan, type LongPaste } from "../../utils/longPaste.ts";
import { ATTACHMENT_MAX_FILES_PER_MESSAGE } from "@luka-ai-hub/core/attachments";
import { unavailableSourceMessage, type AttachmentIntakeSource } from "../../utils/attachmentIntake.ts";
import { getOrCreatePreThreadKey } from "../../utils/attachmentDraftSync.ts";
import { notePaste, type DraftOrigin } from "../../utils/turnProvenance.ts";
import { createDropEventDeduper, createDropZoneState, dropZoneReducer, extractDroppedFiles, hasFileDragPayload, shouldAcceptDrop, type DropZoneAction } from "../../utils/attachmentDrop.ts";

interface UseAttachmentComposerInputs {
  attachmentsEnabled: boolean;
  stripHere: AttachmentStripState | null;
  alwaysEdit: boolean;
  activeThread: ThreadRecord | null;
  selectedAgent: string;
  activeAccountModel: string | undefined;
  pictureSecretApprovals: string[];
  approvedHeavyKeyRef: RefObject<HeavySendConsent | null>;
  attachmentStripKey: string;
  selectedPersona: string;
  activeWorkspaceId: string;
  setAttachmentPreview: (value: SetStateAction<AttachmentSendPreview | null>) => void;
  setAttachmentPreviewLoading: (value: SetStateAction<boolean>) => void;
  activeThreadId: string | null;
  openThreadWorkspaceId: string | undefined;
  draftsByThreadRef: RefObject<Record<string, string>>;
  draftKey: string;
  attachmentPreview: AttachmentSendPreview | null;
  tidyRunning: boolean;
  prompt: string;
  pendingCaretRef: RefObject<{ key: string; caret: number; } | null>;
  setPrompt: (nextVal: string | ((cur: string) => string)) => void;
  markComposerTyping: () => void;
  nativeComposer: boolean;
  touchOnly: boolean;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  agentDisplayName: string;
  attachmentUploadManagerRef: RefObject<AttachmentUploadManager | null>;
  attachmentStripsRef: RefObject<Record<string, AttachmentStripState>>;
  setAttachmentStripsByKey: (value: SetStateAction<Record<string, AttachmentStripState>>) => void;
  scheduleAttachmentDraftSyncRef: RefObject<(key: string) => void>;
  showToast: (message: string, tone?: "success" | "info" | "error") => void;
  isMobileUploadRef: RefObject<boolean>;
  setMobileUploadPrompt: (value: SetStateAction<MobileUploadPromptState | null>) => void;
  requestReselectRef: RefObject<(clientItemId: string) => void>;
  reselectItemIdRef: RefObject<string | null>;
  reselectInputRef: RefObject<HTMLInputElement | null>;
  photosInputRef: RefObject<HTMLInputElement | null>;
  cameraInputRef: RefObject<HTMLInputElement | null>;
  filesInputRef: RefObject<HTMLInputElement | null>;
  attachmentDraftTargetRef: RefObject<Record<string, { workspaceId: string; threadId?: string | null; preThreadKey?: string | null; }>>;
  attachmentPromptKeyRef: RefObject<Record<string, string>>;
  draftOriginRef: RefObject<DraftOrigin>;
  setPromptForKey: (key: string, nextVal: string | ((cur: string) => string)) => void;
  setMissingBytesKey: (value: SetStateAction<string | null>) => void;
  scheduleAttachmentDraftSync: (key: string, delayMs?: number) => void;
  handleStartTidy: () => void;
  handleCompactSession: () => Promise<void>;
  setCommandOpen: (value: SetStateAction<boolean>) => void;
  handleSelectAgent: (agentId: string, personaId?: string) => Promise<void>;
  handleToggleMode: (nextMode: ThreadMode) => Promise<void>;
  accountsState: AccountsState;
  viewMode: "thread" | "hub";
}

export function useAttachmentComposer({ attachmentsEnabled, stripHere, alwaysEdit, activeThread, selectedAgent, activeAccountModel, pictureSecretApprovals, approvedHeavyKeyRef, attachmentStripKey, selectedPersona, activeWorkspaceId, setAttachmentPreview, setAttachmentPreviewLoading, activeThreadId, openThreadWorkspaceId, draftsByThreadRef, draftKey, attachmentPreview, tidyRunning, prompt, pendingCaretRef, setPrompt, markComposerTyping, nativeComposer, touchOnly, composerRef, agentDisplayName, attachmentUploadManagerRef, attachmentStripsRef, setAttachmentStripsByKey, scheduleAttachmentDraftSyncRef, showToast, isMobileUploadRef, setMobileUploadPrompt, requestReselectRef, reselectItemIdRef, reselectInputRef, photosInputRef, cameraInputRef, filesInputRef, attachmentDraftTargetRef, attachmentPromptKeyRef, draftOriginRef, setPromptForKey, setMissingBytesKey, scheduleAttachmentDraftSync, handleStartTidy, handleCompactSession, setCommandOpen, handleSelectAgent, handleToggleMode, accountsState, viewMode }: UseAttachmentComposerInputs) {
  // Opening the viewer or dragging a tile changes the strip, but not what a preview asks for.
  const readyPreviewSig = useMemo(() => {
    if (!attachmentsEnabled || !stripHere) return "[]";
    const ready = stripHere.tiles
      .filter((t) => (t.item.state === "ready" || t.item.state === "redacted") && Boolean(t.item.attachmentId))
      .map((t) => ({
        attachmentId: t.item.attachmentId!,
        clientItemId: t.item.clientItemId,
        ...(t.item.selection ? { selection: t.item.selection } : {})
      }));
    return JSON.stringify(ready);
  }, [attachmentsEnabled, stripHere]);
  const readyPreviewItems = useMemo(() => JSON.parse(readyPreviewSig) as AttachmentSendItemInput[], [readyPreviewSig]);
  const effectivePreviewMode: ThreadMode = alwaysEdit ? "edit" : (activeThread?.mode ?? "ask");
  const effectivePreviewModel =
    (isAccountAgent(selectedAgent) ? activeThread?.modelSelections?.[selectedAgent]?.model : undefined) ??
    activeAccountModel ??
    "";
  const pictureSecretApprovalsSig = useMemo(
    () => JSON.stringify(filterPictureSecretApprovals(pictureSecretApprovals, selectedAgent, readyPreviewItems)),
    [pictureSecretApprovals, selectedAgent, readyPreviewItems]
  );
  const stablePreviewSecretApprovals = useMemo(
    () => JSON.parse(pictureSecretApprovalsSig) as string[],
    [pictureSecretApprovalsSig]
  );

  useEffect(() => {
    approvedHeavyKeyRef.current = null;
  }, [
    attachmentStripKey,
    readyPreviewSig,
    selectedAgent,
    selectedPersona,
    effectivePreviewMode,
    effectivePreviewModel,
    pictureSecretApprovalsSig
  ]);

  useEffect(() => {
    if (!attachmentsEnabled || showsAttachmentFixtures() || !activeWorkspaceId || readyPreviewItems.length === 0) {
      setAttachmentPreview(null);
      setAttachmentPreviewLoading(false);
      return;
    }
    if (activeThreadId && openThreadWorkspaceId !== activeWorkspaceId) return;
    const ac = new AbortController();
    setAttachmentPreviewLoading(true);
    let again: number | undefined;
    const ask = (asked: number) =>
      previewAttachmentSend(
        {
          workspaceId: activeWorkspaceId,
          threadId: activeThreadId ?? null,
          agent: selectedAgent,
          persona: turnPersonaFor(selectedAgent, selectedPersona),
          mode: effectivePreviewMode,
          prompt: draftsByThreadRef.current[draftKey] ?? "",
          attachments: readyPreviewItems,
          ...(stablePreviewSecretApprovals.length > 0 ? { pictureSecretApprovals: stablePreviewSecretApprovals } : {})
        },
        ac.signal
      )
        .then((res) => {
          if (ac.signal.aborted) return;
          setAttachmentPreview(res);
          setAttachmentPreviewLoading(false);
          // The hub does not keep him waiting for a slow text reader. It is asked again until it knows.
          if (isReadingPictures(res) && asked < PICTURE_READING_MAX_RETRIES) {
            again = window.setTimeout(() => void ask(asked + 1), PICTURE_READING_RETRY_MS);
          }
        })
        .catch(() => {
          if (!ac.signal.aborted) {
            setAttachmentPreview(null);
            setAttachmentPreviewLoading(false);
          }
        });
    void ask(0);
    return () => {
      ac.abort();
      window.clearTimeout(again);
    };
  }, [
    attachmentsEnabled,
    activeWorkspaceId,
    activeThreadId,
    openThreadWorkspaceId,
    selectedAgent,
    selectedPersona,
    effectivePreviewMode,
    effectivePreviewModel,
    draftKey,
    readyPreviewItems,
    stablePreviewSecretApprovals
  ]);

  // Only for files that are really on the strip now: a preview can still be of the ones before.
  const chipBlocks = useMemo(() => {
    const here = new Set(readyPreviewItems.map((item) => item.attachmentId));
    return attachmentPreview?.supported ? attachmentPreview.blocks.filter((block) => here.has(block.attachmentId)) : [];
  }, [attachmentPreview, readyPreviewItems]);
  // Sample files have no bytes in the hub, so nothing is asked of it for them.
  const attachmentScope = activeWorkspaceId && !showsAttachmentFixtures() ? { workspaceId: activeWorkspaceId, threadId: activeThreadId } : null;
  const chipsHere = useMemo(() => (tidyRunning ? [] : screenshotChips(chipBlocks, prompt)), [tidyRunning, chipBlocks, prompt]);
  const handleScreenshotChip = (chip: ScreenshotChip) => {
    const { text, caret } = appendWords(prompt, chip.words);
    pendingCaretRef.current = { key: draftKey, caret };
    setPrompt(text);
    markComposerTyping();
    if (!nativeComposer && !touchOnly) composerRef.current?.focus({ preventScroll: true });
  };

  const attachmentPreviewMatchesReady = useMemo(
    () => previewMatchesSend(attachmentPreview, selectedAgent, readyPreviewItems),
    [attachmentPreview, selectedAgent, readyPreviewItems]
  );

  const attachmentCostHint = useMemo(
    () => (attachmentsEnabled && readyPreviewItems.length > 0 && attachmentPreviewMatchesReady
      ? buildAttachmentCostHint(attachmentPreview, { engineLabel: agentDisplayName })
      : null),
    [attachmentsEnabled, readyPreviewItems.length, attachmentPreviewMatchesReady, attachmentPreview, agentDisplayName]
  );
  const getAttachmentUploadManager = useCallback((): AttachmentUploadManager => {
    if (!attachmentUploadManagerRef.current) {
      attachmentUploadManagerRef.current = createAttachmentUploadManager({
        host: {
          getItems: (key) => (attachmentStripsRef.current[key]?.tiles ?? []).map((t) => t.item),
          updateStrip: (key, apply) =>
            updateStripMapForKey(key, apply, attachmentStripsRef, setAttachmentStripsByKey),
          onDraftChanged: (key) => scheduleAttachmentDraftSyncRef.current(key),
          onNotice: (message, tone) => showToast(message, tone),
          isMobileUpload: () => isMobileUploadRef.current,
          requestMobileUploadConfirm: (pending) => {
            setMobileUploadPrompt({
              totalBytes: pending.totalBytes,
              fileCount: pending.fileCount,
              firstFilename: pending.firstFilename,
              onConfirm: () => {
                setMobileUploadPrompt(null);
                pending.confirm();
              },
              onCancel: () => {
                setMobileUploadPrompt(null);
                pending.cancel();
              }
            });
          }
        }
      });
    }
    return attachmentUploadManagerRef.current;
  }, [showToast]);

  requestReselectRef.current = (clientItemId: string) => {
    reselectItemIdRef.current = clientItemId;
    reselectInputRef.current?.click();
  };

  // A native picker that was asked to open and has not answered: the tray says so, and a
  // second tap waits for the first answer (no second picker, no second set of tiles).
  const [picking, setPicking] = useState<{ key: string; source: NativePickerSource } | null>(null);
  const pickingTimer = useRef<number | undefined>(undefined);
  const pickDeduper = useRef(createPickDeduper());
  const endPicking = useCallback(() => {
    window.clearTimeout(pickingTimer.current);
    setPicking(null);
  }, []);
  useEffect(() => () => window.clearTimeout(pickingTimer.current), []);

  const openAttachmentPicker = (source: "photos" | "camera" | "files") => {
    reselectItemIdRef.current = null;
    if (nativeComposer && picking?.key === draftKey) return;
    const held = stripHere?.tiles.length ?? 0;
    if (nativeComposer && postNativeAttachmentPicker(source, draftKey, undefined, Math.max(0, ATTACHMENT_MAX_FILES_PER_MESSAGE - held))) {
      setPicking({ key: draftKey, source });
      window.clearTimeout(pickingTimer.current);
      // The system picker is up after this; the line only covers the wait before it shows.
      pickingTimer.current = window.setTimeout(() => setPicking(null), 8000);
      return;
    }
    if (source === "photos") photosInputRef.current?.click();
    else if (source === "camera") cameraInputRef.current?.click();
    else filesInputRef.current?.click();
  };

  const enqueuePickedFiles = (files: readonly File[], source: AttachmentIntakeSource) => {
    if (!attachmentsEnabled || !activeWorkspaceId || files.length === 0) return;
    const key = attachmentStripKey;
    const target = activeThreadId
      ? { workspaceId: activeWorkspaceId, threadId: activeThreadId }
      : { workspaceId: activeWorkspaceId, preThreadKey: getOrCreatePreThreadKey(activeWorkspaceId) };
    attachmentDraftTargetRef.current[key] = target;
    attachmentPromptKeyRef.current[key] = draftKey;
    getAttachmentUploadManager().enqueueFiles({
      targetKey: key,
      scope: { workspaceId: activeWorkspaceId, threadId: activeThreadId ?? null },
      files,
      source
    });
  };

  const handleReselectFile = (clientItemId: string, file: File) => {
    if (!attachmentsEnabled || !activeWorkspaceId) return;
    const key = attachmentStripKey;
    const target = activeThreadId
      ? { workspaceId: activeWorkspaceId, threadId: activeThreadId }
      : { workspaceId: activeWorkspaceId, preThreadKey: getOrCreatePreThreadKey(activeWorkspaceId) };
    attachmentDraftTargetRef.current[key] = target;
    attachmentPromptKeyRef.current[key] = draftKey;
    getAttachmentUploadManager().reselectFile({
      clientItemId,
      targetKey: key,
      scope: { workspaceId: activeWorkspaceId, threadId: activeThreadId ?? null },
      file
    });
  };

  const handleNativeAttachFiles = (payload: {
    key: string;
    source: NativeAttachmentSource;
    files: NativeAttachedFilePayload[];
    accompanyingText?: string | null;
    pickId?: string;
    dropped?: number;
  }) => {
    if (!attachmentsEnabled || payload.key !== draftKey) return;
    if (!pickDeduper.current.claim(payload.pickId)) return;
    endPicking();
    const preUploaded: Array<{
      filename: string;
      mimeType: string;
      sizeBytes: number;
      attachmentId: string;
      uploadId: string | null;
    }> = [];

    for (const item of payload.files) {
      if (!item.dataBase64 && !item.url && item.attachmentId) {
        preUploaded.push({
          filename: item.filename || "attachment",
          mimeType: item.mimeType || "application/octet-stream",
          sizeBytes: item.sizeBytes ?? 0,
          attachmentId: item.attachmentId,
          uploadId: item.uploadId ?? null
        });
      }
    }

    // The bytes are read for the draft they were picked for, even if he moved on meanwhile:
    // this render's keys travel with the read.
    const toRead = payload.files.filter((item) => item.dataBase64 || item.url);
    const dropped = Math.max(0, Math.floor(payload.dropped ?? 0));
    if (toRead.length > 0) {
      void readNativePickedFiles(toRead).then(({ files, missing: unread }) => {
        const missing = unread + dropped;
        if (files.length > 0) {
          setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
          enqueuePickedFiles(files, payload.source);
        }
        if (missing > 0) {
          if (files.length === 0) setMissingBytesKey(attachmentStripKey);
          else showToast(missing === 1 ? "1 file could not be added. Choose it again." : `${missing} files could not be added. Choose them again.`, "error");
        }
      });
    } else if (dropped > 0) setMissingBytesKey(attachmentStripKey);

    if (payload.accompanyingText && payload.accompanyingText.trim()) {
      const incoming = payload.accompanyingText;
      draftOriginRef.current = notePaste(draftOriginRef.current, incoming);
      setPromptForKey(draftKey, (cur) => (cur ? `${cur}\n${incoming}` : incoming));
    }

    if (preUploaded.length > 0 && activeWorkspaceId) {
      const key = attachmentStripKey;
      const target = activeThreadId
        ? { workspaceId: activeWorkspaceId, threadId: activeThreadId }
        : { workspaceId: activeWorkspaceId, preThreadKey: getOrCreatePreThreadKey(activeWorkspaceId) };
      attachmentDraftTargetRef.current[key] = target;
      attachmentPromptKeyRef.current[key] = draftKey;
      const tiles = preUploaded.map((p, idx) => ({
        item: {
          clientItemId: `nat_${Date.now().toString(36)}_${idx}`,
          attachmentId: p.attachmentId,
          uploadId: p.uploadId,
          filename: p.filename,
          mimeType: p.mimeType,
          sizeBytes: p.sizeBytes,
          acknowledgedBytes: p.sizeBytes,
          state: "ready" as const,
          destination: "agent_only" as const,
          workspaceRelPath: null,
          selection: null
        },
        preparingStage: "ready" as const,
        isPlaceholder: false,
        hasEntered: false
      }));
      updateStripMapForKey(
        key,
        (cur) => addPlaceholderTiles(cur, tiles),
        attachmentStripsRef,
        setAttachmentStripsByKey
      );
      scheduleAttachmentDraftSync(key);
    }
  };

  const handleNativeAttachUnavailable = (payload: {
    key: string;
    source: NativeAttachmentSource;
    reason: "cancelled" | "denied" | "missing_bytes" | "unavailable";
    detail?: string;
  }) => {
    if (!attachmentsEnabled || payload.key !== draftKey) return;
    endPicking();
    // Cancel changes nothing: the draft, its tiles and the caret stay as they were.
    if (payload.reason === "cancelled") return;
    if (payload.reason === "missing_bytes") {
      setMissingBytesKey(attachmentStripKey);
      return;
    }
    // Fixed words only: a native error's own text can carry a path.
    const msg = unavailableSourceMessage(payload.source, payload.reason);
    if (msg) showToast(msg, "error");
  };

  // A long paste (decisions D3, D4): offered as a file, never moved without his tap. The words
  // leave the draft only when the file's tile is ready; Undo puts them back.
  const [longPaste, setLongPaste] = useState<{ key: string; paste: LongPaste } | null>(null);
  const [pasteConversion, setPasteConversion] = useState<{ key: string; stripKey: string; paste: LongPaste; filename: string } | null>(null);
  const [pasteUndo, setPasteUndo] = useState<{ key: string; stripKey: string; clientItemId: string; paste: LongPaste } | null>(null);
  const noteComposerInput = (before: string, after: string) => {
    if (!attachmentsEnabled) return;
    const offer = longPasteOffer(before, after);
    if (offer) setLongPaste({ key: draftKey, paste: offer });
    else if (longPaste && longPaste.key === draftKey && !after.includes(longPaste.paste.text)) setLongPaste(null);
  };
  const keepLongPasteAsText = () => setLongPaste(null);
  // Sent, cleared or edited away: an offer for words that are gone goes too.
  useEffect(() => {
    if (longPaste && longPaste.key === draftKey && !prompt.includes(longPaste.paste.text)) setLongPaste(null);
  }, [longPaste, draftKey, prompt]);
  const attachLongPaste = () => {
    if (!longPaste || longPaste.key !== draftKey || pasteConversion) return;
    // A name no tile in this draft has, so the file is found by its own name only.
    const taken = (attachmentStripsRef.current[attachmentStripKey]?.tiles ?? [])
      .map((t) => /^Pasted text(?: (\d+))?\.txt$/.exec(t.item.filename))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => Number(m[1] ?? 1));
    const filename = pastedTextFilename(Math.max(0, ...taken) + 1);
    const file = new File([longPaste.paste.text], filename, { type: "text/plain" });
    setPasteConversion({ key: draftKey, stripKey: attachmentStripKey, paste: longPaste.paste, filename });
    setLongPaste(null);
    enqueuePickedFiles([file], "paste");
  };
  const pasteTile = pasteConversion
    ? attachmentStripsRef.current[pasteConversion.stripKey]?.tiles.find((t) => t.item.filename === pasteConversion.filename) ?? null
    : null;
  const pasteTileState = pasteTile?.item.state ?? null;
  useEffect(() => {
    if (!pasteConversion) return;
    if (pasteTileState === "ready" || pasteTileState === "redacted") {
      const { key, stripKey, paste } = pasteConversion;
      setPasteConversion(null);
      // Provenance stays: a paste moved into a file is still pasted text (turnProvenance).
      // Edited since: the words stay as he left them, and there is nothing to undo.
      const removed = removePastedSpan(draftsByThreadRef.current[key] ?? "", paste);
      if (!removed || !pasteTile) return;
      setPromptForKey(key, (cur) => removePastedSpan(cur, paste)?.text ?? cur);
      setPasteUndo({ key, stripKey, clientItemId: pasteTile.item.clientItemId, paste });
    } else if (pasteTileState === "error" || pasteTileState === "blocked" || pasteTileState === "quarantined") {
      // The file did not take: the words never left the field.
      setPasteConversion(null);
    }
  }, [pasteConversion, pasteTileState, pasteTile, setPromptForKey, draftsByThreadRef]);
  // A tile that never appears (the batch was refused, or the large-upload question said no).
  useEffect(() => {
    if (!pasteConversion || pasteTileState) return;
    const timer = window.setTimeout(() => setPasteConversion(null), 15000);
    return () => window.clearTimeout(timer);
  }, [pasteConversion, pasteTileState]);
  useEffect(() => {
    if (!pasteUndo) return;
    const timer = window.setTimeout(() => setPasteUndo(null), 8000);
    return () => window.clearTimeout(timer);
  }, [pasteUndo]);
  const undoLongPaste = (removeTile: (clientItemId: string) => void, dropRemovalUndo: () => void) => {
    if (!pasteUndo) return;
    const { key, stripKey, clientItemId, paste } = pasteUndo;
    setPasteUndo(null);
    // Only while that very file is still in this draft: once sent or removed, the words stay out.
    const still = attachmentStripsRef.current[stripKey]?.tiles.some((t) => t.item.clientItemId === clientItemId);
    if (!still || stripKey !== attachmentStripKey) return;
    setPromptForKey(key, (cur) => restorePastedSpan(cur, paste));
    removeTile(clientItemId);
    // The words are back: a second Undo that brought the file back too would send them twice.
    dropRemovalUndo();
  };
  const longPasteHere = longPaste?.key === draftKey && !pasteConversion;
  const pasteUndoHere =
    pasteUndo &&
    pasteUndo.key === draftKey &&
    pasteUndo.stripKey === attachmentStripKey &&
    Boolean(stripHere?.tiles.some((t) => t.item.clientItemId === pasteUndo.clientItemId))
      ? pasteUndo
      : null;
  const pickingHere = picking?.key === draftKey ? picking.source : null;

  const handleNativeComposerMenu = (id: string) => {
    const [kind, value] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
    if (id === "attach:photos") {
      openAttachmentPicker("photos");
      return;
    }
    if (id === "attach:camera") {
      openAttachmentPicker("camera");
      return;
    }
    if (id === "attach:files") {
      openAttachmentPicker("files");
      return;
    }
    if (id === "tidy") handleStartTidy();
    else if (id === "copy") void navigator.clipboard?.writeText(prompt).then(() => showToast("Message copied"), () => undefined);
    else if (id === "compact") void handleCompactSession();
    else if (id === "actions") setCommandOpen(true);
    else if (kind === "agent") void handleSelectAgent(value);
    else if (kind === "mode" && (value === "ask" || value === "edit")) void handleToggleMode(value);
    else if (kind === "model" && isAccountAgent(selectedAgent)) void accountsState.select(selectedAgent, { model: value });
    else if (kind === "effort" && isAccountAgent(selectedAgent)) void accountsState.select(selectedAgent, { effort: value as EffortLevel });
  };

  const dropZoneRef = useRef(createDropZoneState());
  const dropDeduperRef = useRef(createDropEventDeduper());
  const [dropOverlayState, setDropOverlayState] = useState<{ active: boolean; countHint: number | null }>({
    active: false,
    countHint: null
  });

  const dispatchDropZone = useCallback((action: DropZoneAction) => {
    const next = dropZoneReducer(dropZoneRef.current, action);
    if (next === dropZoneRef.current) return;
    dropZoneRef.current = next;
    setDropOverlayState((prev) =>
      prev.active === next.active && prev.countHint === next.fileCountHint
        ? prev
        : { active: next.active, countHint: next.fileCountHint }
    );
  }, []);

  useEffect(() => {
    if (!attachmentsEnabled || viewMode !== "thread") {
      dispatchDropZone({ type: "reset" });
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dropZoneRef.current.active) {
        e.preventDefault();
        dispatchDropZone({ type: "escape_cancel" });
      }
    };
    const onWindowDragOver = (e: DragEvent) => {
      if (hasFileDragPayload(e.dataTransfer)) {
        e.preventDefault();
      }
    };
    const onWindowDrop = (e: DragEvent) => {
      if (hasFileDragPayload(e.dataTransfer)) {
        e.preventDefault();
        dropDeduperRef.current.claim(e);
        dispatchDropZone({ type: "drop" });
      }
    };
    const onDragEnd = () => dispatchDropZone({ type: "drag_end" });
    const onBlur = () => dispatchDropZone({ type: "drag_end" });

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("dragover", onWindowDragOver);
    window.addEventListener("drop", onWindowDrop);
    window.addEventListener("dragend", onDragEnd);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("dragover", onWindowDragOver);
      window.removeEventListener("drop", onWindowDrop);
      window.removeEventListener("dragend", onDragEnd);
      window.removeEventListener("blur", onBlur);
    };
  }, [attachmentsEnabled, viewMode, dispatchDropZone]);

  const handleThreadCanvasDrop = (nativeEvent: object, dataTransfer: DataTransfer | null) => {
    if (!attachmentsEnabled || viewMode !== "thread") return;
    if (!hasFileDragPayload(dataTransfer)) return;
    if (!dropDeduperRef.current.claim(nativeEvent)) return;
    const accept = shouldAcceptDrop(dropZoneRef.current);
    dispatchDropZone({ type: "drop" });
    if (!accept) return;

    const extracted = extractDroppedFiles(dataTransfer);
    if (extracted.skippedDirectories.length > 0) {
      const label = extracted.skippedDirectories.slice(0, 2).join(", ");
      const suffix = extracted.skippedDirectories.length > 2 ? ", …" : "";
      showToast(`Folders can't be attached directly — select the files inside ${label}${suffix}.`, "error");
    }
    if (extracted.files.length > 0) {
      setMissingBytesKey((cur) => (cur === attachmentStripKey ? null : cur));
      enqueuePickedFiles(extracted.files, "drop");
    } else if (extracted.unreadableCount > 0 && extracted.skippedDirectories.length === 0) {
      setMissingBytesKey(attachmentStripKey);
    }
  };
  return { pickingHere, longPasteHere, pasteUndoHere, converting: Boolean(pasteConversion && pasteConversion.key === draftKey), noteComposerInput, keepLongPasteAsText, attachLongPaste, undoLongPaste, openAttachmentPicker, dispatchDropZone, dropZoneRef, handleThreadCanvasDrop, dropOverlayState, attachmentCostHint, attachmentScope, chipsHere, handleScreenshotChip, handleNativeComposerMenu, handleNativeAttachFiles, handleNativeAttachUnavailable, enqueuePickedFiles, handleReselectFile };
}
