import type { InspectorToggleSource } from "../../components/inspector/useInspectorShell.ts";
import type { ChangesPublication, Uncommitted } from "../../shared/types/changes.ts";
import { liveScope, turnSaved, type ChangesScope, type ScopeSelection } from "../../utils/changesReview.ts";
import type { JobPageState } from "../../hooks/useAutoRunPage.ts";
import { useCallback, useEffect, useState, type RefObject, type SetStateAction } from "react";
import type { InspectorView } from "../../utils/inspectorPrefs.ts";
import type { CommandSource } from "../../commands/appCommands.ts";
import type { WorkspaceWithMeta } from "../../types.ts";

interface UseChangesReviewInputs {
  setDiffInitialFile: (value: SetStateAction<string | null>) => void;
  setDiffDrawerOpen: (value: SetStateAction<boolean>) => void;
  inspector: { open: boolean; view: InspectorView; width: number; animate: boolean; setOpen: (open: boolean, source?: InspectorToggleSource) => void; toggle: (source?: InspectorToggleSource) => void; setView: (view: InspectorView) => void; resize: (px: number) => void; resizeEnd: (px: number) => void; };
  inspectorLayoutMode: "push" | "overlay" | "sheet";
  setMobileInspectorOpen: (value: SetStateAction<boolean>) => void;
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

export function useChangesReview({ setDiffInitialFile, setDiffDrawerOpen, inspector, inspectorLayoutMode, setMobileInspectorOpen, activeThreadIdRef, setScopeByThread, setMainFolderByThread, reloadChanges, lookAtChanges, changesRef, reloadThreadChanges, activeThreadId, threadChanges, diffDrawerOpen, activeWorkspace, selectedChanges, gitStatus, changesScope, shownChanges, viewMode, jobPage }: UseChangesReviewInputs) {
  const openDiffDrawer = useCallback((filePath: string | null = null) => {
    setDiffInitialFile(filePath);
    setDiffDrawerOpen(true);
  }, []);
  const openInspector = useCallback(
    (view?: InspectorView) => {
      if (view) inspector.setView(view);
      if (inspectorLayoutMode !== "sheet") {
        inspector.setOpen(true);
      } else {
        setMobileInspectorOpen(true);
      }
    },
    [inspector.setView, inspector.setOpen, inspectorLayoutMode]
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
  /** Without a scope the selected comparison opens, which is what the badge and overview show. */
  const openChanges = useCallback(
    (filePath: string | null = null, scope?: ChangesScope) => {
      if (scope) {
        chooseScope(scope);
        if (filePath) chooseMainFolder(false);
      }
      setReviewFocus({ path: filePath, at: Date.now(), thread: activeThreadIdRef.current });
      // A file was asked for by name, so it is shown as it is now. Opening the list itself keeps
      // exactly what the badge shows, also in a review that is already being read.
      if (filePath) void reloadChanges();
      else lookAtChanges();
      openInspector("changes");
    },
    [openInspector, reloadChanges, lookAtChanges, chooseScope, chooseMainFolder]
  );
  const openTurnChanges = useCallback(
    (filePath: string | null, runId?: string | null) => {
      if (runId === undefined) return openChanges(filePath, liveScope(changesRef.current));
      if (turnSaved(runId, changesRef.current)) return openChanges(filePath, "last");
      const at = Date.now();
      setReviewFocus({ path: filePath, at, thread: activeThreadIdRef.current, turn: runId });
      openInspector("changes");
      // The turn may have just ended, so ask once more before saying its lines are gone.
      void reloadThreadChanges().then(() => setReviewFocus((prev) => (prev.at === at ? { ...prev, checked: true } : prev)));
    },
    [openChanges, openInspector, reloadThreadChanges]
  );
  useEffect(() => {
    if (reviewFocus.turn && reviewFocus.thread === activeThreadId && turnSaved(reviewFocus.turn, threadChanges.changes)) chooseScope("last");
  }, [reviewFocus, activeThreadId, threadChanges.changes, chooseScope]);

  // Commit, merge and discard work on the newest files, never on ones held for reading behind them.
  const { pending: changesPending, accept: acceptChanges } = threadChanges;
  useEffect(() => {
    if (diffDrawerOpen && changesPending) void acceptChanges();
  }, [diffDrawerOpen, changesPending, acceptChanges]);

  const toggleInspectorCommand = useCallback((via: CommandSource = "keyboard") => {
    if (inspectorLayoutMode === "sheet") setMobileInspectorOpen((v) => !v);
    else inspector.toggle(via);
  }, [inspector.toggle, inspectorLayoutMode]);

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
