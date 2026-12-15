import { syncStripWithServerDraft, type AttachmentStripState } from "../../utils/attachmentTileStrip.ts";
import { useCallback, useEffect, useRef, type RefObject, type SetStateAction } from "react";
import type { AttachmentDraftItem, AttachmentDraftRecord, QueuedFollowUp } from "@luka-ai-hub/core/attachments";
import { addMissingTiles, draftFilesSignature, isTakenElsewhere, joinDraftTexts, sameMessage, type QueuedPrompt } from "../../utils/followUps.ts";
import { showsAttachmentFixtures, updateStripMapForKey, type FlushedDraft, type SendDraft } from "./stripMap.ts";
import { flushTargetInTurn as flushAttachmentDraftTarget, getOrCreatePreThreadKey, getOutboxEntry, promotePreThread, queueDraftSave as queueAttachmentDraftSave, resetPreThreadKey } from "../../utils/attachmentDraftSync.ts";
import { errorCode, fetchAttachmentDraft, fetchRunActivity, fetchThread } from "../../api.ts";
import { removeSentTiles, type AttachmentSendFiles } from "../../utils/attachmentSend.ts";
import type { ThreadRecord } from "../../types.ts";
import { LEGACY_HOME_DRAFT } from "../../utils/draftRouting.ts";

interface UseAttachmentDraftInputs {
  attachmentDraftRevisionRef: RefObject<Record<string, number>>;
  attachmentDraftSyncedRef: RefObject<Record<string, { text: string; ids: string; }>>;
  attachmentDraftTargetRef: RefObject<Record<string, { workspaceId: string; threadId?: string | null; preThreadKey?: string | null; }>>;
  activeThreadId: string | null;
  activeWorkspaceId: string;
  attachmentStripsRef: RefObject<Record<string, AttachmentStripState>>;
  setAttachmentStripsByKey: (value: SetStateAction<Record<string, AttachmentStripState>>) => void;
  setPromptForKey: (key: string, nextVal: string | ((cur: string) => string)) => void;
  applyStoredFollowUps: (stored: readonly QueuedFollowUp[], askedAt: number) => void;
  showToast: (message: string, tone?: "success" | "info" | "error") => void;
  loadThreadMessages: (threadId: string, opts?: { syncSelectedAgent?: boolean; }) => Promise<ThreadRecord>;
  attachmentPromptKeyRef: RefObject<Record<string, string>>;
  hydratedAttachmentDraftKeysRef: RefObject<Set<string>>;
  sendingKeysRef: RefObject<Set<string>>;
  draftsByThreadRef: RefObject<Record<string, string>>;
  attachmentsEnabled: boolean;
  attachmentStripKey: string;
  updateQueuedPrompts: (update: (current: QueuedPrompt[]) => QueuedPrompt[]) => void;
  scheduleAttachmentDraftSyncRef: RefObject<(key: string) => void>;
  activeWorkspaceIdRef: RefObject<string>;
  activeThreadIdRef: RefObject<string | null>;
  activeStripKeyRef: RefObject<string>;
  hasFiles: boolean;
  prompt: string;
}

export function useAttachmentDraft({ attachmentDraftRevisionRef, attachmentDraftSyncedRef, attachmentDraftTargetRef, activeThreadId, activeWorkspaceId, attachmentStripsRef, setAttachmentStripsByKey, setPromptForKey, applyStoredFollowUps, showToast, loadThreadMessages, attachmentPromptKeyRef, hydratedAttachmentDraftKeysRef, sendingKeysRef, draftsByThreadRef, attachmentsEnabled, attachmentStripKey, updateQueuedPrompts, scheduleAttachmentDraftSyncRef, activeWorkspaceIdRef, activeThreadIdRef, activeStripKeyRef, hasFiles, prompt }: UseAttachmentDraftInputs) {
  const joinServerDraftRef = useRef<(key: string, promptKey: string, draft: AttachmentDraftRecord) => void>(() => undefined);
  function markDraftSynced(key: string, draft: AttachmentDraftRecord) {
    attachmentDraftRevisionRef.current[key] = draft.revision;
    attachmentDraftSyncedRef.current[key] = { text: draft.text, ids: draftFilesSignature(draft.items) };
  }

  /** Saves the draft as it is now, so the hub can take exactly this revision, once. */
  async function flushDraftForSend(key: string, text: string): Promise<FlushedDraft> {
    savingForSendRef.current.add(key);
    try {
      return await saveDraftForSend(key, text);
    } finally {
      savingForSendRef.current.delete(key);
    }
  }

  async function saveDraftForSend(key: string, text: string): Promise<FlushedDraft> {
    window.clearTimeout(attachmentSyncTimersRef.current[key]);
    delete attachmentSyncTimersRef.current[key];
    const target = attachmentDraftTargetRef.current[key] ?? (activeThreadId
      ? { workspaceId: activeWorkspaceId, threadId: activeThreadId }
      : { workspaceId: activeWorkspaceId, preThreadKey: getOrCreatePreThreadKey(activeWorkspaceId) });
    queueAttachmentDraftSave(target, {
      baseRevision: attachmentDraftRevisionRef.current[key] ?? 0,
      text,
      items: (attachmentStripsRef.current[key]?.tiles ?? []).map((t) => ({ ...t.item }))
    });
    const res = await flushAttachmentDraftTarget(target);
    if (res.status === "synced") {
      markDraftSynced(key, res.draft);
      return { status: "ok", target, revision: res.draft.revision };
    }
    if (res.status === "already_sent") return { status: "taken", draft: res.draft };
    if (res.status === "conflict" && res.draft) return { status: "changed", draft: res.draft };
    if (res.status === "rejected" && isTakenElsewhere(errorCode(res.error))) return { status: "taken", draft: null };
    const failed = res.status === "rejected" && res.error instanceof Error ? res.error.message : null;
    return { status: "failed", message: failed ?? "The hub did not answer. Nothing was sent, and your files are still here." };
  }

  /** Both versions stay: the other device's words and files join the ones here, and he decides. */
  function joinServerDraft(key: string, promptKey: string, draft: AttachmentDraftRecord) {
    attachmentDraftRevisionRef.current[key] = draft.revision;
    updateStripMapForKey(key, (cur) => addMissingTiles(cur, draft.items), attachmentStripsRef, setAttachmentStripsByKey);
    setPromptForKey(promptKey, (here) => joinDraftTexts(here, draft.text));
  }
  joinServerDraftRef.current = joinServerDraft;

  /**
   * Another device already took this draft. When the same message is in the thread or in its
   * queue, the composer lets go of it. Otherwise what is here differs, and stays.
   */
  async function settleTakenDraft(input: {
    key: string; promptKey: string; text: string; files: AttachmentSendFiles; threadIds: readonly string[]; draft: AttachmentDraftRecord | null;
  }): Promise<string | null> {
    const mine = { text: input.text, attachmentIds: input.files.items.map((i) => i.attachmentId) };
    const askedAt = Date.now();
    const stored = (await fetchRunActivity().catch(() => null))?.followUps;
    if (stored) applyStoredFollowUps(stored, askedAt);
    let home = stored?.find((item) => sameMessage(mine, { text: item.text, files: item.files }))?.threadId ?? null;
    for (const id of home ? [] : input.threadIds) {
      const sent = (await fetchThread(id).catch(() => null))?.messages ?? [];
      if (sent.some((m) => m.role === "user" && sameMessage(mine, { text: m.content, files: m.metadata?.attachments ?? [] }))) {
        home = id;
        break;
      }
    }
    const target = attachmentDraftTargetRef.current[input.key];
    const draft = input.draft ?? (target ? (await fetchAttachmentDraft(target).catch(() => null))?.draft : null);
    if (draft) attachmentDraftRevisionRef.current[input.key] = draft.revision;
    if (!home) {
      showToast("This draft was already sent from another device. Yours is still here: send again to send it too.");
      return null;
    }
    const sent = new Set(input.files.receipts.map((r) => r.clientItemId ?? ""));
    updateStripMapForKey(input.key, (cur) => removeSentTiles(cur, sent), attachmentStripsRef, setAttachmentStripsByKey);
    setPromptForKey(input.promptKey, (here) => here.trim() === input.text ? "" : here);
    showToast("Already sent from another device");
    void loadThreadMessages(home).catch(() => undefined);
    return home;
  }

  /** One draft with files on every device: after a pause, this page shows what the hub has. */
  const refreshAttachmentDraft = async (key: string) => {
    const target = attachmentDraftTargetRef.current[key];
    const promptKey = attachmentPromptKeyRef.current[key];
    if (!target || !promptKey || !hydratedAttachmentDraftKeysRef.current.has(key)) return;
    const pending = () => attachmentSyncTimersRef.current[key] !== undefined || getOutboxEntry(target) !== null || sendingKeysRef.current.has(promptKey);
    if (pending()) return;
    const res = await fetchAttachmentDraft(target).catch(() => null);
    if (!res || pending() || res.draft.revision <= (attachmentDraftRevisionRef.current[key] ?? 0)) return;
    const tiles = attachmentStripsRef.current[key]?.tiles ?? [];
    const here = { text: draftsByThreadRef.current[promptKey] ?? "", ids: draftFilesSignature(tiles.map((t) => t.item)) };
    const synced = attachmentDraftSyncedRef.current[key];
    // Nothing with files on either side: plain words stay this device's own, as before.
    if (tiles.length === 0 && res.draft.items.length === 0) {
      attachmentDraftRevisionRef.current[key] = res.draft.revision;
      return;
    }
    if (synced && synced.text === here.text && synced.ids === here.ids) {
      updateStripMapForKey(key, (cur) => syncStripWithServerDraft(cur, res.draft.items), attachmentStripsRef, setAttachmentStripsByKey);
      setPromptForKey(promptKey, res.draft.text);
      markDraftSynced(key, res.draft);
    } else if (tiles.length === 0) {
      updateStripMapForKey(key, (cur) => addMissingTiles(cur, res.draft.items), attachmentStripsRef, setAttachmentStripsByKey);
      setPromptForKey(promptKey, here.text || res.draft.text);
      markDraftSynced(key, res.draft);
    }
    // Edited here too: the next save or send finds both versions and keeps both.
  };
  const refreshAttachmentDraftRef = useRef(refreshAttachmentDraft);
  refreshAttachmentDraftRef.current = refreshAttachmentDraft;
  useEffect(() => {
    if (!attachmentsEnabled) return;
    void refreshAttachmentDraftRef.current(attachmentStripKey);
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      void refreshAttachmentDraftRef.current(attachmentStripKey);
      // A send the connection cut off can go again: the hub never takes the same one twice.
      updateQueuedPrompts((prev) => prev.some((q) => q.interrupted)
        ? prev.map((q) => (q.interrupted ? { ...q, interrupted: false, paused: false } : q))
        : prev);
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("online", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", onReturn);
    };
  }, [attachmentsEnabled, attachmentStripKey, updateQueuedPrompts]);

  /** The new thread takes over the tiles, and the draft with them. */
  async function moveDraftToThread(draft: SendDraft, fromKey: string, created: ThreadRecord) {
    const target = { workspaceId: created.workspaceId, threadId: created.id };
    const preThreadKey = draft.target.preThreadKey ?? undefined;
    try {
      const moved = await promotePreThread(created.workspaceId, created.id, { preThreadKey });
      // Nothing left to move: another tab took this draft into its own thread.
      if (moved && !moved.promoted) return false;
      if (draft.revision !== undefined && moved) draft.revision = moved.draft.revision;
      draft.target = target;
    } catch {
      // The files are still the workspace's, and the send binds them to the thread.
      draft.preThreadKey = preThreadKey;
      resetPreThreadKey(created.workspaceId);
    }
    const strip = attachmentStripsRef.current[fromKey];
    const strips = { ...attachmentStripsRef.current };
    delete strips[fromKey];
    if (strip) strips[created.id] = strip;
    attachmentStripsRef.current = strips;
    setAttachmentStripsByKey(strips);
    // The tiles are here already: the saved draft must not bring them back after they were sent.
    hydratedAttachmentDraftKeysRef.current.add(created.id);
    attachmentDraftTargetRef.current[created.id] = target;
    attachmentPromptKeyRef.current[created.id] = created.id;
    attachmentDraftRevisionRef.current[created.id] = draft.preThreadKey ? 0 : (draft.revision ?? 0);
    delete attachmentDraftTargetRef.current[fromKey];
    delete attachmentDraftRevisionRef.current[fromKey];
    return true;
  }

  /** The hub has the message: its tiles go, and the revision follows what the hub cleared. */
  function finishSentDraft(key: string, files: AttachmentSendFiles) {
    const sent = new Set(files.receipts.map((r) => r.clientItemId ?? ""));
    updateStripMapForKey(key, (cur) => removeSentTiles(cur, sent), attachmentStripsRef, setAttachmentStripsByKey);
    const target = attachmentDraftTargetRef.current[key];
    if (!target) return;
    void fetchAttachmentDraft(target).then((res) => {
      markDraftSynced(key, res.draft);
      // A file added (or a word typed) while the message was on its way belongs to the next draft.
      if (attachmentStripsRef.current[key]?.tiles.length || res.draft.items.length) scheduleAttachmentDraftSync(key);
    }).catch(() => undefined);
  }
  const attachmentSyncTimersRef = useRef<Record<string, number>>({});
  /** Drafts being saved for a send: an edit made meanwhile waits, so it cannot replace what is sent. */
  const savingForSendRef = useRef(new Set<string>());
  useEffect(() => {
    return () => {
      for (const timer of Object.values(attachmentSyncTimersRef.current)) {
        window.clearTimeout(timer);
      }
      attachmentSyncTimersRef.current = {};
    };
  }, []);

  const scheduleAttachmentDraftSync = useCallback((key: string, delayMs = 250) => {
    if (!attachmentsEnabled) return;
    if (showsAttachmentFixtures()) return;
    const prevTimer = attachmentSyncTimersRef.current[key];
    if (prevTimer !== undefined) window.clearTimeout(prevTimer);
    attachmentSyncTimersRef.current[key] = window.setTimeout(() => {
      delete attachmentSyncTimersRef.current[key];
      if (savingForSendRef.current.has(key)) return scheduleAttachmentDraftSyncRef.current(key);
      const wsId = activeWorkspaceIdRef.current;
      const tid = activeThreadIdRef.current;
      const fallbackTarget =
        key === activeStripKeyRef.current && wsId
          ? tid
            ? { workspaceId: wsId, threadId: tid }
            : { workspaceId: wsId, preThreadKey: getOrCreatePreThreadKey(wsId) }
          : null;
      const target = attachmentDraftTargetRef.current[key] ?? fallbackTarget;
      if (!target) return;
      attachmentDraftTargetRef.current[key] = target;
      const strip = attachmentStripsRef.current[key];
      const promptKey = attachmentPromptKeyRef.current[key] ?? (target.threadId ?? LEGACY_HOME_DRAFT);
      const text = draftsByThreadRef.current[promptKey] ?? "";
      const baseRevision = attachmentDraftRevisionRef.current[key] ?? 0;
      const items = (strip?.tiles ?? []).map(
        (t): Partial<AttachmentDraftItem> & Record<string, unknown> => ({ ...t.item })
      );
      queueAttachmentDraftSave(target, { baseRevision, text, items });
      void flushAttachmentDraftTarget(target).then((res) => {
        if (res.status === "synced") {
          attachmentDraftRevisionRef.current[key] = res.draft.revision;
          attachmentDraftSyncedRef.current[key] = { text: res.draft.text, ids: draftFilesSignature(res.draft.items) };
        } else if (res.status === "conflict" && res.draft) {
          joinServerDraftRef.current(key, promptKey, res.draft);
        } else if (res.status === "already_sent" && res.draft) {
          attachmentDraftRevisionRef.current[key] = res.draft.revision;
          // What is here now is a new draft: save it as one.
          if (attachmentStripsRef.current[key]?.tiles.length) scheduleAttachmentDraftSyncRef.current(key);
        }
      });
    }, delayMs);
  }, [attachmentsEnabled]);
  scheduleAttachmentDraftSyncRef.current = scheduleAttachmentDraftSync;
  // Next to files the words are part of the same draft, so they are saved with them.
  useEffect(() => {
    if (!hasFiles || !hydratedAttachmentDraftKeysRef.current.has(attachmentStripKey)) return;
    const synced = attachmentDraftSyncedRef.current[attachmentStripKey];
    if (synced && synced.text !== prompt) scheduleAttachmentDraftSync(attachmentStripKey, 800);
  }, [prompt, hasFiles, attachmentStripKey, scheduleAttachmentDraftSync]);
  return { flushDraftForSend, settleTakenDraft, joinServerDraft, finishSentDraft, scheduleAttachmentDraftSync, attachmentSyncTimersRef, moveDraftToThread };
}
