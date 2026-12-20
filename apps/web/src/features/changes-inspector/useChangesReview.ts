import type { InspectorToggleSource } from "../../components/inspector/useInspectorShell.ts";
import type { ChangesPublication, Uncommitted } from "../../shared/types/changes.ts";
import { liveScope, turnSavedForThread, type ChangesScope, type ScopeSelection } from "../../utils/changesReview.ts";
import type { JobPageState } from "../../hooks/useAutoRunPage.ts";
import { useCallback, useEffect, useRef, useState, type RefObject, type SetStateAction } from "react";
import type { InspectorView } from "../../utils/inspectorPrefs.ts";
import type { CommandSource } from "../../commands/appCommands.ts";
import type { WorkspaceWithMeta } from "../../types.ts";
import type { InspectorItemTarget, InspectorReturnPoint } from "../../utils/inspectorSource.ts";
import { captureReturnPoint } from "../../utils/inspectorSource.ts";
import { scopeKey } from "../../utils/fileScope.ts";

export interface ReplyOpenOrigin {
  source: "reply" | "inspector";
  element?: HTMLElement | null;
  messageId?: string | null;
}

interface UseChangesReviewInputs {
  setDiffInitialFile: (value: SetStateAction<string | null>) => void;
  setDiffDrawerOpen: (value: SetStateAction<boolean>) => void;
  inspector: { open: boolean; view: InspectorView; width: number; animate: boolean; setOpen: (open: boolean, source?: InspectorToggleSource) => void; toggle: (source?: InspectorToggleSource) => void; setView: (view: InspectorView) => void; resize: (px: number) => void; resizeEnd: (px: number) => void; };
  inspectorLayoutMode: "push" | "overlay" | "sheet";
  setMobileInspectorOpen: (value: SetStateAction<boolean>) => void;
  setTransientInspectorOpen?: (value: SetStateAction<boolean>) => void;
  setInspectorItem?: (value: SetStateAction<InspectorItemTarget | null>) => void;
  setInspectorItemExpanded?: (value: SetStateAction<boolean>) => void;
  setFromReply?: (value: SetStateAction<boolean>) => void;
  returnPointRef?: RefObject<InspectorReturnPoint | null>;
  activeWorkspaceId?: string;
  activeThreadIdRef: RefObject<string | null>;
  setScopeByThread: (value: SetStateAction<Record<string, ChangesScope>>) => void;
  setMainFolderByThread: (value: SetStateAction<Record<string, boolean>>) => void;
  reloadChanges: () => Promise<void>;
  lookAtChanges: () => void | undefined;
  changesRef: RefObject<ChangesPublication | null>;
  reloadThreadChanges: () => Promise<void>;
  activeThreadId: string | null;
  threadChanges: { reload: () => Promise<void>; look: () => void | undefined; accept: () => Promise<void>; setReading: (on: boolean) => void; setPrepare: (fn: (next: ChangesPublication) => Promise<unknown> | undefined) => void; release: () => void; changes: ChangesPublication | null; gitStatus: Uncommitted | null; error: string | undefined; gitError: string | undefined; pending: boolean; behind: string | undefined; };
  diffDrawerOpen: boolean;
  activeWorkspace: WorkspaceWithMeta;
  selectedChanges: ScopeSelection;
  gitStatus: Uncommitted | null;
  changesScope: "thread" | "uncommitted" | "last" | "branch";
  shownChanges: { reload: () => Promise<void>; look: () => void | undefined; accept: () => Promise<void>; setReading: (on: boolean) => void; setPrepare: (fn: (next: ChangesPublication) => Promise<unknown> | undefined) => void; release: () => void; changes: ChangesPublication | null; gitStatus: Uncommitted | null; error: string | undefined; gitError: string | undefined; pending: boolean; behind: string | undefined; };
  viewMode: "thread" | "hub";
  jobPage: JobPageState | null;
}

export function useChangesReview({ setDiffInitialFile, setDiffDrawerOpen, inspector, inspectorLayoutMode, setMobileInspectorOpen, setTransientInspectorOpen, setInspectorItem, setInspectorItemExpanded, setFromReply, returnPointRef, activeWorkspaceId, activeThreadIdRef, setScopeByThread, setMainFolderByThread, reloadChanges, lookAtChanges, changesRef, reloadThreadChanges, activeThreadId, threadChanges, diffDrawerOpen, activeWorkspace, selectedChanges, gitStatus, changesScope, shownChanges, viewMode, jobPage }: UseChangesReviewInputs) {
  const focusSeqRef = useRef(0);
  const openDiffDrawer = useCallback((filePath: string | null = null) => {
    setDiffInitialFile(filePath);
    setDiffDrawerOpen(true);
  }, []);
  const openInspector = useCallback(
    (view?: InspectorView, opts?: { transient?: boolean }) => {
      setInspectorItem?.(null);
      setInspectorItemExpanded?.(false);
      if (view) inspector.setView(view);
      if (inspectorLayoutMode !== "sheet") {
        if (opts?.transient && setTransientInspectorOpen && !inspector.open) {
          setTransientInspectorOpen(true);
        } else {
          setTransientInspectorOpen?.(false);
          inspector.setOpen(true);
        }
        if (opts?.transient) {
          requestAnimationFrame(() => {
            document.querySelector<HTMLElement>('[data-craft="inspector-shell"] button[aria-keyshortcuts="Escape"]')?.focus({ preventScroll: true });
          });
        }
      } else {
        setMobileInspectorOpen(true);
      }
    },
    [inspector.setView, inspector.setOpen, inspector.open, inspectorLayoutMode, setInspectorItem, setInspectorItemExpanded, setTransientInspectorOpen]
  );
  // Edit chips, the run footer, the changes pill and ⌘⇧D land in the Changes drill-in (ADR 0048 D3).
  // `turn` is a finished turn whose own saved comparison was asked for and is not selected yet.
  const [reviewFocus, setReviewFocus] = useState<{ path: string | null; at: number; thread: string | null; turn?: string | null; checked?: boolean }>({ path: null, at: 0, thread: null });
  const chooseScope = useCallback((scope: ChangesScope) => {
    const id = activeThreadIdRef.current;
    if (id) setScopeByThread((prev) => (prev[id] === scope ? prev : { ...prev, [id]: scope }));
    setReviewFocus((prev) => (prev.turn === undefined ? prev : { ...prev, turn: undefined }));
  }, []);
  const chooseMainFolder = useCallback((main: boolean) => {
    const id = activeThreadIdRef.current;
    if (id) setMainFolderByThread((prev) => ({ ...prev, [id]: main }));
  }, []);
  const recordOrigin = useCallback((origin?: ReplyOpenOrigin) => {
    if (origin?.source === "reply" && returnPointRef) {
      const wsId = activeWorkspaceId ?? activeWorkspace.id;
      const tId = activeThreadIdRef.current;
      returnPointRef.current = captureReturnPoint({
        element: origin.element ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null),
        messageId: origin.messageId ?? null,
        scope: scopeKey({ workspaceId: wsId, threadId: tId }),
        priorOpen: inspector.open,
        priorView: inspector.view
      });
      setFromReply?.(true);
      return true;
    }
    setFromReply?.(false);
    if (returnPointRef) returnPointRef.current = null;
    return false;
  }, [activeWorkspaceId, activeWorkspace.id, activeThreadIdRef, inspector.open, inspector.view, returnPointRef, setFromReply]);
  /** Without a scope the selected comparison opens, which is what the badge and overview show. */
  const openChanges = useCallback(
    (filePath: string | null = null, scope?: ChangesScope, origin?: ReplyOpenOrigin) => {
      const transient = recordOrigin(origin);
      if (scope) {
        chooseScope(scope);
        if (filePath) chooseMainFolder(false);
      }
      const seq = ++focusSeqRef.current;
      setReviewFocus({ path: filePath, at: seq, thread: activeThreadIdRef.current });
      // A file was asked for by name, so it is shown as it is now. Opening the list itself keeps
      // exactly what the badge shows, also in a review that is already being read.
      if (filePath) void reloadChanges();
      else lookAtChanges();
      openInspector("changes", { transient });
    },
    [openInspector, reloadChanges, lookAtChanges, chooseScope, chooseMainFolder, recordOrigin]
  );
  const openTurnChanges = useCallback(
    (filePath: string | null, runId?: string | null, origin?: ReplyOpenOrigin) => {
      const threadId = activeThreadIdRef.current;
      if (runId === undefined) return openChanges(filePath, liveScope(changesRef.current), origin);
      if (turnSavedForThread(runId, changesRef.current, threadId)) return openChanges(filePath, "last", origin);
      const transient = recordOrigin(origin);
      const at = ++focusSeqRef.current;
      setReviewFocus({ path: filePath, at, thread: threadId, turn: runId, checked: false });
      openInspector("changes", { transient });
      // The turn may have just ended, so ask once more before saying its lines are gone.
      void reloadThreadChanges().finally(() => {
        setReviewFocus((prev) => (prev.at === at && prev.thread === activeThreadIdRef.current ? { ...prev, checked: true } : prev));
      });
    },
    [openChanges, openInspector, reloadThreadChanges, recordOrigin]
  );
  useEffect(() => {
    if (reviewFocus.turn && reviewFocus.thread === activeThreadId && turnSavedForThread(reviewFocus.turn, threadChanges.changes, activeThreadId)) {
      chooseScope("last");
    }
  }, [reviewFocus, activeThreadId, threadChanges.changes, chooseScope]);

  // Commit, merge and discard work on the newest files, never on ones held for reading behind them.
  const { pending: changesPending, accept: acceptChanges } = threadChanges;
  useEffect(() => {
    if (diffDrawerOpen && changesPending) void acceptChanges();
  }, [diffDrawerOpen, changesPending, acceptChanges]);

  const toggleInspectorCommand = useCallback((via: CommandSource = "keyboard") => {
    if (inspectorLayoutMode === "sheet") setMobileInspectorOpen((v) => !v);
    else {
      setTransientInspectorOpen?.(false);
      setInspectorItem?.(null);
      setInspectorItemExpanded?.(false);
      setFromReply?.(false);
      if (returnPointRef) returnPointRef.current = null;
      inspector.toggle(via);
    }
  }, [inspector.toggle, inspectorLayoutMode, setTransientInspectorOpen, setInspectorItem, setInspectorItemExpanded, setFromReply, returnPointRef]);

  const changesView = activeWorkspace.kind === "repo" ? selectedChanges.view : null;
  const changedCount = changesView?.files.length ?? 0;
  const aheadCommits =
    activeWorkspace.kind === "repo" && gitStatus?.isWorktree ? (gitStatus.aheadCommits ?? 0) : 0;
  // A running turn's chips resolve against the same comparison they open.
  const liveFiles = liveScope(threadChanges.changes) === "thread" ? threadChanges.changes?.thread?.view?.files : gitStatus?.files;
  const stagedCount = changesScope === "uncommitted" ? shownChanges.changes?.uncommitted?.staged.length ?? 0 : 0;
  const uncommittedCount = threadChanges.changes?.uncommitted?.files.length ?? 0;
  const changesHeadline = selectedChanges.status === "stale" ? "Stale" : selectedChanges.status === "held" ? "Base changed"
    : selectedChanges.status === "unavailable" ? "Unavailable" : null;
  // A job's diff is in its Details, and only the gate may merge it.
  const showChangesBadge = viewMode === "thread" && !jobPage && activeWorkspace.kind === "repo" &&
    (changedCount > 0 || stagedCount > 0 || selectedChanges.status === "held" || selectedChanges.status === "stale" ||
      (selectedChanges.status === "unavailable" && (changesScope !== "thread" || Boolean(shownChanges.error) || uncommittedCount > 0)));
  return { openChanges, openInspector, toggleInspectorCommand, showChangesBadge, aheadCommits, liveFiles, openTurnChanges, chooseMainFolder, chooseScope, reviewFocus, openDiffDrawer, changesView, changedCount, changesHeadline, stagedCount };
}
