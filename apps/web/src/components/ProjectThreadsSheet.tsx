import * as Dialog from "@radix-ui/react-dialog";
import { Plus, X } from "lucide-react";
import { useNativeSheet } from "../hooks/useNativeSheet.ts";
import type { ThreadRecord } from "../types.ts";
import type { StatusQueues } from "../utils/needsYou.ts";
import { formatShortAge, type SidebarRowState } from "../utils/sidebarGroups.ts";
import { StateGlyph } from "./SidebarThreadList.tsx";

/** A project's threads, newest first, with the ones that need Luka on top. */
export function projectSheetRows(
  threads: readonly ThreadRecord[],
  workspaceId: string,
  queues: StatusQueues
): { thread: ThreadRecord; state: SidebarRowState; line?: string }[] {
  const waiting = new Map(queues.needsYou.map((r) => [r.thread.id, r]));
  const running = new Map(queues.running.map((r) => [r.thread.id, r]));
  const rank = (id: string) => (waiting.has(id) ? 0 : running.has(id) ? 1 : 2);
  return threads
    .filter((t) => t.workspaceId === workspaceId && !t.archivedAt)
    .map((thread) => {
      const row = waiting.get(thread.id) ?? running.get(thread.id);
      return { thread, state: row?.state ?? ("idle" as SidebarRowState), line: row?.line };
    })
    .sort((a, b) => rank(a.thread.id) - rank(b.thread.id) || Date.parse(b.thread.updatedAt) - Date.parse(a.thread.updatedAt));
}

interface ProjectThreadsSheetProps {
  workspaceId: string;
  workspaceName: string;
  threads: readonly ThreadRecord[];
  queues: StatusQueues;
  onOpenThread: (thread: ThreadRecord) => void;
  onNewThread: () => void;
  onClose: () => void;
}

/**
 * The iPhone app's project sheet (ADR 0048 F5): tap a project on Home and pick one of its
 * threads, or start one, in a half-height native sheet. Only drawn where native sheets exist;
 * elsewhere a project opens its latest thread, as before.
 */
export function ProjectThreadsSheet({ workspaceId, workspaceName, threads, queues, onOpenThread, onNewThread, onClose }: ProjectThreadsSheetProps) {
  const sheetRoot = useNativeSheet(true, onClose, { id: "project", detent: "medium" });
  if (!sheetRoot) return null;
  const rows = projectSheetRows(threads, workspaceId, queues);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()} modal={false}>
      <Dialog.Portal container={sheetRoot}>
        <Dialog.Content aria-describedby={undefined} onInteractOutside={(e) => e.preventDefault()} className="native-sheet-content" data-craft="project-sheet">
          <header className="flex items-center gap-2 px-4 pb-2 pt-1">
            <Dialog.Title className="min-w-0 flex-1 truncate text-title font-semibold text-fg">{workspaceName}</Dialog.Title>
            <button type="button" onClick={onNewThread} className="btn btn-sm min-h-[var(--tap-min)]" aria-label={`New thread in ${workspaceName}`}>
              <Plus aria-hidden className="h-4 w-4" />
              New thread
            </button>
            <Dialog.Close asChild>
              <button type="button" className="btn-icon" aria-label="Close project">
                <X aria-hidden className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </header>
          <ul className="min-h-0 flex-1 overflow-y-auto thin-scroll px-2 pb-4">
            {rows.map(({ thread, state, line }) => (
              <li key={thread.id}>
                <button
                  type="button"
                  onClick={() => onOpenThread(thread)}
                  className="flex min-h-[var(--tap-min)] w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-surface-hover"
                >
                  <StateGlyph state={state} />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-ui text-fg ${state === "needs-you" ? "font-semibold" : ""}`}>{thread.title}</span>
                    {line && <span className="block truncate text-meta text-fg-3">{line}</span>}
                  </span>
                  <span className="shrink-0 font-mono text-meta tabular-nums text-fg-3">{formatShortAge(thread.updatedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
