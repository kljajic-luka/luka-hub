import { useMemo, useRef, useState } from "react";
import { activeScope, selectScope, type ChangesScope } from "../../utils/changesReview.ts";
import { useChanges } from "../../hooks/useChanges.ts";
import type { ThreadRecord, WorkspaceWithMeta } from "../../types.ts";

interface UseChangesStateInputs {
  activeThreadId: string | null;
  workspaces: WorkspaceWithMeta[];
  activeWorkspaceId: string;
  viewMode: "thread" | "hub";
  threads: ThreadRecord[];
}

export function useChangesState({ activeThreadId, workspaces, activeWorkspaceId, viewMode, threads }: UseChangesStateInputs) {
  const [scopeByThread, setScopeByThread] = useState<Record<string, ChangesScope>>({});
  const [mainFolderByThread, setMainFolderByThread] = useState<Record<string, boolean>>({});
  const changesScope = activeScope(activeThreadId ? scopeByThread[activeThreadId] : undefined, activeThreadId);
  const changesEnabled = workspaces.some(w => w.id === activeWorkspaceId && w.kind === "repo") && viewMode === "thread";
  const threadChanges = useChanges(
    activeWorkspaceId, activeThreadId, threads.find(t => t.id === activeThreadId)?.worktreePath ?? null,
    changesEnabled, changesScope === "branch"
  );
  const { gitStatus, gitError } = threadChanges;
  // The main folder has its own publication. Switching to it replaces the whole selection.
  const mainFolder = Boolean(activeThreadId && mainFolderByThread[activeThreadId] && changesScope === "uncommitted");
  const mainChanges = useChanges(activeWorkspaceId, null, null, changesEnabled && mainFolder);
  const shownChanges = mainFolder ? mainChanges : threadChanges;
  const reloadChanges = shownChanges.reload;
  const lookAtChanges = shownChanges.look;
  const reloadThreadChanges = threadChanges.reload;
  const changesRef = useRef(threadChanges.changes);
  changesRef.current = threadChanges.changes;
  const selectedChanges = useMemo(
    () => selectScope(changesScope, shownChanges.changes, shownChanges.error), [changesScope, shownChanges.changes, shownChanges.error]);
  return { lookAtChanges, setScopeByThread, setMainFolderByThread, reloadChanges, changesRef, reloadThreadChanges, threadChanges, selectedChanges, gitStatus, changesScope, shownChanges, mainFolder, gitError };
}
