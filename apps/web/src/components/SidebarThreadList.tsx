import * as Popover from "@radix-ui/react-popover";
import { Archive, ArchiveRestore, ArrowUpRight, ChevronDown, FolderInput, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ThreadRecord } from "../types.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";
import { MotionList } from "../motion/MotionList.tsx";
import { hapticFor } from "../utils/haptics.ts";
import {
  agentShortName,
  formatElapsed,
  formatShortAge,
  holdSidebarPlacement,
  placementOf,
  type SidebarGroup,
  type SidebarPlacement,
  type SidebarRow,
  type SidebarRowState
} from "../utils/sidebarGroups.ts";
import { showNativeMenu, showNativeMenuFrom, type MenuEntry } from "../commands/nativeMenus.ts";
import { readFoldedGroups, toggleFolded, writeFoldedGroups } from "../utils/sidebarFold.ts";
import { CALM_STATE_WORD, calmRowMeta, visibleCalmRows } from "../utils/calmSidebar.ts";
import { compactThreadLabels } from "../utils/threadLabel.ts";
import { MiniSoot } from "./calm/MiniSoot.tsx";

/** One clock for every row: a second while something is live, half a minute otherwise. */
function useNow(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), live ? 1000 : 30_000);
    return () => window.clearInterval(id);
  }, [live]);
  return now;
}

/**
 * The 12 px status slot (ADR 0048 B1, report 5.2). Marks differ in shape as well as colour,
 * so they read without colour: a grey ring spinner, an amber dot, a white dot, a red "!", none.
 */
export function StateGlyph({ state, calm = false }: { state: SidebarRowState; calm?: boolean }) {
  // Calm UI (ADR 0066 decision 3): a still 16 px Soot per state, and an empty slot at rest.
  if (calm) {
    return (
      <span aria-hidden className="status-slot status-slot-mini">
        {state !== "idle" && <MiniSoot state={state} />}
      </span>
    );
  }
  switch (state) {
    case "working":
      return (
        <span aria-hidden className="status-slot">
          <span className="status-spinner" />
        </span>
      );
    case "needs-you":
      return (
        <span aria-hidden className="status-slot">
          <span className="status-dot-needs" />
        </span>
      );
    case "done-unreviewed":
      return (
        <span aria-hidden className="status-slot">
          <span className="status-dot-done" />
        </span>
      );
    case "error":
      // Red means error (principle P1): a state colour, not decoration.
      return (
        <span aria-hidden className="status-slot status-error" data-craft-allow-color="error">
          !
        </span>
      );
    default:
      return <span aria-hidden className="status-slot" />;
  }
}

/**
 * Calm UI: a title starts 28 px in, under its project's name, and the 16 px pose stands in the
 * space before it, centred under the project's arrow.
 */
const CALM_SLOT = "gap-[8px] pl-[9px] [&>.status-slot]:-mr-[5px]";

/** Needs you and Done–unreviewed titles are 600; selection never changes the weight. */
export function rowTitleClass(state: SidebarRowState): string {
  return state === "needs-you" || state === "done-unreviewed" ? "font-semibold text-fg" : "font-normal text-fg-2";
}

/** The native tooltip: the full title, then the state and its detail. */
export function rowTooltip(row: SidebarRow): string {
  const parts = [row.stateLabel, row.line, row.progress ? `Plan ${row.progress.done}/${row.progress.total}` : undefined];
  const agent = agentShortName(row.agent);
  if (agent) parts.push(agent.name);
  if (row.diff) parts.push(`+${row.diff.additions} −${row.diff.deletions}${row.diff.partial ? ", partial" : ""}`);
  if (row.readOnly) parts.push("Read-only");
  if (row.thread.archivedAt) parts.push("Archived");
  return `${row.thread.title}\n${parts.filter(Boolean).join(" · ")}`;
}

/** Calm UI: every title is quiet (the pose carries the state); only the open thread steps forward. */
function calmTitleClass(active: boolean): string {
  return active ? "font-medium text-fg" : "font-[450] text-fg-2 group-hover:text-fg";
}

/** Trailing meta: elapsed while working, nothing while it waits on Luka, else relative time. */
export function rowMeta(row: SidebarRow, now: number): string {
  if (row.state === "needs-you") return "";
  return row.live ? formatElapsed(row.since, now) : formatShortAge(row.since, now);
}

interface RowProps {
  row: SidebarRow;
  now: number;
  active: boolean;
  renaming: boolean;
  confirmingDelete: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onSelect: () => void;
  onStartRename: () => void;
  onFinishRename: (title: string | null) => void;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  /** ADR 0048 B4 row actions; each shows only when its handler is given. */
  onTogglePin?: () => void;
  onToggleArchive?: () => void;
  moveTargets?: ReadonlyArray<{ id: string; name: string }>;
  onMove?: (workspaceId: string) => void;
  /** Calm UI: mini Soot in the slot and only an age or a clock at the end of the row. */
  calm?: boolean;
  /** ADR 0079: the dock's compact name; the full title stays the accessible name. */
  label?: string;
  /** ADR 0079: a pause or keyboard focus on the row asks for its preview. */
  onPeek?: (anchor: HTMLElement | null) => void;
  /** ADR 0079 decision 3: answer the waiting question beside the dock, without opening the thread. */
  onReply?: (trigger: HTMLElement) => void;
}

function otherProjects(moveTargets: RowProps["moveTargets"], thread: ThreadRecord) {
  return (moveTargets ?? []).filter((w) => w.id !== thread.workspaceId);
}

/** The same actions as a native Mac menu (ADR 0048 F1), for a right-click and for ⋯. */
function threadMenuEntries(p: Pick<RowProps, "onTogglePin" | "onToggleArchive" | "moveTargets" | "onMove" | "onStartRename" | "onAskDelete">, thread: ThreadRecord): MenuEntry[] {
  const targets = otherProjects(p.moveTargets, thread);
  return [
    p.onTogglePin && !thread.archivedAt && { label: thread.pinnedAt ? "Unpin" : "Pin", run: p.onTogglePin },
    { label: "Rename", run: p.onStartRename },
    p.onMove && targets.length > 0 && { label: "Move to Project", items: targets.map((w) => ({ label: w.name, run: () => p.onMove?.(w.id) })) },
    "separator",
    p.onToggleArchive && { label: thread.archivedAt ? "Restore" : "Archive", run: p.onToggleArchive },
    { label: "Delete…", run: p.onAskDelete }
  ];
}

/** The ⋯ menu (report 5.2): Pin, Rename, Move to project, Archive, Delete. */
function ThreadMenu({
  thread,
  open,
  onOpenChange,
  onStartRename,
  onAskDelete,
  onTogglePin,
  onToggleArchive,
  moveTargets,
  onMove,
  beside = false,
  inGroup = false
}: {
  thread: ThreadRecord;
  /** Reply holds the row's end: ⋯ stands just before it. */
  beside?: boolean;
  /** Calm: ⋯ is the last of the row's hover actions, placed by their group. */
  inGroup?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStartRename: () => void;
  onAskDelete: () => void;
  onTogglePin?: () => void;
  onToggleArchive?: () => void;
  moveTargets?: ReadonlyArray<{ id: string; name: string }>;
  onMove?: (workspaceId: string) => void;
}) {
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    if (!open) setMoving(false);
  }, [open]);
  const targets = otherProjects(moveTargets, thread);
  const act = (fn: () => void) => () => {
    onOpenChange(false);
    fn();
  };
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`Actions for thread ${thread.title}`}
          aria-haspopup="menu"
          title="Thread actions"
          onClick={(e) => {
            // In the Mac app ⋯ opens the native menu; preventDefault keeps the popover closed.
            if (showNativeMenuFrom(e.currentTarget, threadMenuEntries({ onTogglePin, onToggleArchive, moveTargets, onMove, onStartRename, onAskDelete }, thread))) e.preventDefault();
          }}
          className={inGroup ? `btn-icon btn-icon-sm !h-6 !w-6 [@media(hover:none)]:!h-11 [@media(hover:none)]:!w-9` : `btn-icon btn-icon-sm absolute ${beside ? "right-[58px]" : "right-1"} top-1/2 !h-6 !w-6 -translate-y-1/2 transition-opacity focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:static [@media(hover:none)]:!h-11 [@media(hover:none)]:!w-9 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-70 ${
            open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="right" align="start" sideOffset={6} collisionPadding={12} className="menu anim-pop w-56 p-1">
          {moving ? (
            <>
              <div className="menu-label">Move to project</div>
              {targets.map((w) => (
                <button key={w.id} type="button" className="menu-item" onClick={act(() => onMove?.(w.id))}>
                  <span className="min-w-0 flex-1 truncate">{w.name}</span>
                </button>
              ))}
            </>
          ) : (
            <>
              {onTogglePin && !thread.archivedAt && (
                <button type="button" className="menu-item" onClick={act(onTogglePin)}>
                  {thread.pinnedAt ? <PinOff aria-hidden className="h-4 w-4 text-fg-3" /> : <Pin aria-hidden className="h-4 w-4 text-fg-3" />}
                  {thread.pinnedAt ? "Unpin" : "Pin"}
                </button>
              )}
              <button type="button" className="menu-item" aria-keyshortcuts="F2" onClick={act(onStartRename)}>
                <Pencil aria-hidden className="h-4 w-4 text-fg-3" />
                Rename
              </button>
              {onMove && targets.length > 0 && (
                <button type="button" className="menu-item" onClick={() => setMoving(true)}>
                  <FolderInput aria-hidden className="h-4 w-4 text-fg-3" />
                  Move to project…
                </button>
              )}
              {onToggleArchive && (
                <button type="button" className="menu-item" onClick={act(onToggleArchive)}>
                  {thread.archivedAt ? <ArchiveRestore aria-hidden className="h-4 w-4 text-fg-3" /> : <Archive aria-hidden className="h-4 w-4 text-fg-3" />}
                  {thread.archivedAt ? "Restore" : "Archive"}
                </button>
              )}
              <button type="button" className="menu-item !text-danger-fg" onClick={act(onAskDelete)}>
                <Trash2 aria-hidden className="h-4 w-4" />
                Delete
              </button>
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** One 28 px row on the Mac, 34 px with Calm UI (44 px on touch): [status slot] [title] [meta or ⋯]. */
/** The row after this one in its list (or the one before), for the focus when this row leaves. */
function focusNeighbourRow(from: HTMLElement) {
  const row = from.closest<HTMLElement>('[data-craft="sidebar-row"]');
  const list = row?.closest<HTMLElement>("[data-calm-project]") ?? row?.parentElement?.parentElement;
  if (!row || !list) return;
  const rows = [...list.querySelectorAll<HTMLElement>("[data-nav-row]")].filter((el) => !row.contains(el) && el.getClientRects().length > 0);
  const after = rows.find((el) => row.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  (after ?? rows.at(-1))?.focus();
}

function ThreadRow({
  row,
  now,
  active,
  renaming,
  confirmingDelete,
  menuOpen,
  onToggleMenu,
  onSelect,
  onStartRename,
  onFinishRename,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete,
  onTogglePin,
  onToggleArchive,
  moveTargets,
  onMove,
  calm = false,
  label,
  onPeek,
  onReply
}: RowProps) {
  const t = row.thread;
  const shortName = calm && label && label !== t.title ? label : null;
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(t.title);
  const finished = useRef(false);
  useEffect(() => {
    if (!renaming) return;
    finished.current = false;
    setDraft(t.title);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    // Only when rename starts; a new model title must not reset what Luka is typing.
  }, [renaming]);

  const reply = calm && row.reply && onReply ? onReply : null;
  const meta = reply ? "" : calm ? calmRowMeta(row, now) : rowMeta(row, now);
  // Calm shows the state as a pose alone, so the row's accessible name says it. Rest needs no word.
  const spokenState = calm ? CALM_STATE_WORD[row.state] : row.stateLabel;
  const clampWords = t.titleSource === "prompt" && /\s/.test(t.title);

  const finish = (value: string | null) => {
    if (finished.current) return;
    finished.current = true;
    onFinishRename(value);
  };

  const onRowKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "F2") {
      e.preventDefault();
      onStartRename();
    }
  };

  return (
    <div
      data-craft="sidebar-row"
      data-state={row.state}
      data-selected={calm && active ? "" : undefined}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse" && !renaming) onPeek?.(e.currentTarget);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") onPeek?.(null);
      }}
      onContextMenu={(e) => {
        onPeek?.(null);
        if (renaming) return;
        e.preventDefault();
        if (!showNativeMenu({ x: e.clientX, y: e.clientY }, threadMenuEntries({ onTogglePin, onToggleArchive, moveTargets, onMove, onStartRename, onAskDelete }, t)) && !menuOpen) onToggleMenu();
      }}
      className={`group relative flex h-[var(--tap-min)] items-center ${calm ? "rounded-md" : "rounded-sm"} transition-colors lg:h-[var(--row-h)] ${
        active ? "bg-surface-selected" : "hover:bg-surface-hover"
      }`}
    >
      {renaming ? (
        <div className={`flex h-full min-w-0 flex-1 items-center pr-1 ${calm ? CALM_SLOT : "gap-2 pl-2"}`}>
          <StateGlyph state={row.state} calm={calm} />
          <FieldWithCopy value={draft} label="thread name" className="min-w-0 flex-1">
            <input
              ref={inputRef}
              value={draft}
              maxLength={120}
              aria-label="Thread name"
              data-escape-local
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  finish(draft);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  finish(null);
                }
              }}
              onBlur={() => finish(draft)}
              className="field !h-6 !min-h-0 w-full min-w-0 !py-0 !pl-2 !pr-8 text-ui"
            />
          </FieldWithCopy>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            onPeek?.(null);
            onSelect();
          }}
          onKeyDown={onRowKey}
          onFocus={(e) => {
            if (e.currentTarget.matches(":focus-visible")) onPeek?.(e.currentTarget.parentElement);
          }}
          onBlur={() => onPeek?.(null)}
          aria-current={active ? "page" : undefined}
          aria-keyshortcuts="F2"
          // Calm UI shows the full title in the dock's own preview, not a native tooltip over it.
          title={calm ? undefined : rowTooltip(row)}
          data-full-title={t.title}
          data-nav-row=""
          className={`flex h-full min-w-0 flex-1 items-center ${calm ? "rounded-md" : "rounded-sm"} text-left ${calm ? `${CALM_SLOT} ${reply ? "pr-[60px] [@media(hover:hover)]:group-focus-within:pr-[144px] [@media(hover:hover)]:group-hover:pr-[144px] [@media(hover:none)]:pr-[120px]" : "pr-[9px] [@media(hover:hover)]:group-focus-within:pr-[84px] [@media(hover:hover)]:group-hover:pr-[84px] [@media(hover:none)]:pr-[48px]"}` : "gap-2 pl-2 pr-2"}`}
        >
          <StateGlyph state={row.state} calm={calm} />
          {spokenState && <span className="sr-only">{spokenState}: </span>}
          {shortName && <span className="sr-only">{t.title}</span>}
          <span
            key={shortName ?? t.title}
            aria-hidden={shortName ? true : undefined}
            data-row-label=""
            className={`min-w-0 flex-1 animate-[fade-in_240ms_ease-out] truncate text-ui dock-type ${calm ? calmTitleClass(active) : rowTitleClass(row.state)} ${clampWords && !shortName ? "line-clamp-1 whitespace-normal! text-clip!" : ""}`}
          >
            {/* The line clamp can hide a whole inline box when a word will not fit. */}
            {shortName ?? (clampWords ? t.title.split(/(\s+)/).map((part, index) =>
              index % 2 === 0 ? <span key={index} className="inline-block whitespace-nowrap">{part}</span> : part
            ) : t.title)}
          </span>
          {row.line && <span className="sr-only">. {row.line}</span>}
          {calm && t.pinnedAt && (
            <>
              <span className="sr-only">. Pinned</span>
              <Pin aria-hidden className="h-3 w-3 shrink-0 text-fg-3 transition-opacity [@media(hover:hover)]:group-focus-within:opacity-0 [@media(hover:hover)]:group-hover:opacity-0" />
            </>
          )}
          {meta && (
            <span
              data-row-meta={calm ? row.state : undefined}
              className={`shrink-0 tabular-nums text-fg-3 transition-opacity [@media(hover:hover)]:group-focus-within:opacity-0 [@media(hover:hover)]:group-hover:opacity-0 ${
                calm ? "text-caption font-[450]" : "font-mono text-meta"
              }`}
              aria-hidden={row.live ? true : undefined}
            >
              {meta}
            </span>
          )}
        </button>
      )}

      {!renaming && confirmingDelete && (
        <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-sm bg-surface-sidebar pl-1">
          <button
            type="button"
            onClick={onConfirmDelete}
            aria-label={`Confirm delete thread ${t.title}`}
            className="h-6 rounded-sm bg-diff-del-bg px-2 text-caption font-medium text-danger-fg hover:opacity-90 [@media(hover:none)]:h-11 [@media(hover:none)]:px-3"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={onCancelDelete}
            aria-label="Cancel delete"
            className="h-6 rounded-sm px-1.5 text-caption text-fg-3 hover:bg-surface-selected [@media(hover:none)]:h-11 [@media(hover:none)]:px-3"
          >
            No
          </button>
        </div>
      )}

      {reply && !renaming && !confirmingDelete && (
        // ADR 0079 decision 3: amber Reply where the age was, only while the question waits.
        <button
          type="button"
          data-row-reply={t.id}
          aria-label={`Reply to ${t.title}`}
          aria-haspopup="dialog"
          title={row.line ?? "Reply"}
          onClick={(e) => {
            onPeek?.(null);
            reply(e.currentTarget);
          }}
          className="absolute right-[4px] top-1/2 flex h-[24px] -translate-y-1/2 items-center gap-[3px] rounded-md bg-[color-mix(in_oklab,var(--color-attention)_14%,var(--color-surface-canvas))] pl-[8px] pr-[6px] text-caption font-semibold text-attention hover:shadow-[inset_0_0_0_1px_var(--color-attention)] [@media(hover:none)]:h-11 [@media(hover:none)]:px-3"
        >
          Reply
          <ArrowUpRight aria-hidden size={12} strokeWidth={2.2} />
        </button>
      )}
      {calm && !renaming && !confirmingDelete && (
        // ADR 0079 decision 5: Pin, Archive and More where the age was, on hover or focus, before
        // Reply and clear of it (Reply is about 60 px wide, 70 px on touch). The title gives up the
        // room (it truncates) instead of sliding under them.
        <div
          data-row-actions=""
          className={`absolute ${reply ? "right-[66px] [@media(hover:none)]:right-[78px]" : "right-[4px]"} top-1/2 flex -translate-y-1/2 items-center gap-px transition-opacity duration-[var(--dur-hover)] group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-70 ${
            menuOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          {onTogglePin && !t.archivedAt && (
            <button type="button" data-row-pin aria-label={`${t.pinnedAt ? "Unpin" : "Pin"} ${t.title}`} title={t.pinnedAt ? "Unpin" : "Pin to the top of the project"}
              onClick={onTogglePin} className="btn-icon btn-icon-sm !h-6 !w-6 [@media(hover:none)]:hidden">
              {t.pinnedAt ? <PinOff aria-hidden className="h-3.5 w-3.5" /> : <Pin aria-hidden className="h-3.5 w-3.5" />}
            </button>
          )}
          {onToggleArchive && !t.archivedAt && (
            <button type="button" data-row-archive aria-label={`Archive ${t.title}`} title="Archive"
              onClick={(e) => {
                // From the keyboard the focus moves to the next row instead of falling to the page.
                if (e.detail === 0) focusNeighbourRow(e.currentTarget);
                onToggleArchive();
              }} className="btn-icon btn-icon-sm !h-6 !w-6 [@media(hover:none)]:hidden">
              <Archive aria-hidden className="h-3.5 w-3.5" />
            </button>
          )}
          <ThreadMenu
            inGroup
            thread={t}
            open={menuOpen}
            onOpenChange={(open) => {
              if (open !== menuOpen) onToggleMenu();
            }}
            onStartRename={onStartRename}
            onAskDelete={onAskDelete}
            onTogglePin={onTogglePin}
            onToggleArchive={onToggleArchive}
            moveTargets={moveTargets}
            onMove={onMove}
          />
        </div>
      )}
      {!calm && !renaming && !confirmingDelete && (
        // Hover (or focus) swaps the meta for one ⋯ button; on touch it is always there.
        <ThreadMenu
          beside={Boolean(reply)}
          thread={t}
          open={menuOpen}
          onOpenChange={(open) => {
            if (open !== menuOpen) onToggleMenu();
          }}
          onStartRename={onStartRename}
          onAskDelete={onAskDelete}
          onTogglePin={onTogglePin}
          onToggleArchive={onToggleArchive}
          moveTargets={moveTargets}
          onMove={onMove}
        />
      )}
    </div>
  );
}

interface SidebarThreadListProps {
  groups: SidebarGroup[];
  activeThreadId: string | null;
  isThreadView: boolean;
  onSelectThread: (thread: ThreadRecord) => void;
  onDeleteThread: (threadId: string) => void;
  onRenameThread?: (threadId: string, title: string) => void;
  /** ADR 0048 B4 row actions. */
  onPinThread?: (threadId: string, pinned: boolean) => void;
  onArchiveThread?: (threadId: string, archived: boolean) => void;
  onMoveThread?: (threadId: string, workspaceId: string) => void;
  moveTargets?: ReadonlyArray<{ id: string; name: string }>;
  /** A project's own list under its row: no group heading, no folding. */
  headerless?: boolean;
  /** Rows beyond this many hide behind "Show N more" (newest first). */
  limit?: number;
  /** Calm UI (ADR 0066 slice 11): mini Soot poses, and no urgent row behind "Show N older". */
  calm?: boolean;
  /** ADR 0079: the project whose name a compact thread name may leave out. */
  projectName?: string;
  /** ADR 0079: a row was paused on (after the intent delay) or left; null hides the preview. */
  onPeek?: (row: SidebarRow | null, anchor: HTMLElement | null) => void;
  /** ADR 0079 decision 3: Reply on a row whose question waits. */
  onReply?: (thread: ThreadRecord, trigger: HTMLElement) => void;
  /** ADR 0079 decision 7: "Find older · N" opens the project's history instead of a longer list. */
  findOlder?: { count: number; open: (trigger: HTMLElement) => void };
}

/** The Needs you and Running sections lead with a row-sized summary: glyph, label, count (report 5.2). */
const SUMMARY_GLYPH: Record<string, SidebarRowState> = { needs: "needs-you", working: "working" };

export function SidebarThreadList({
  groups,
  activeThreadId,
  isThreadView,
  onSelectThread,
  onDeleteThread,
  onRenameThread,
  onPinThread,
  onArchiveThread,
  onMoveThread,
  moveTargets,
  headerless = false,
  limit,
  calm = false,
  projectName,
  onPeek,
  onReply,
  findOlder
}: SidebarThreadListProps) {
  const [showAll, setShowAll] = useState(false);
  const baseId = useId();
  const [held, setHeld] = useState<SidebarPlacement | null>(null);
  const hovering = useRef(false);
  const focused = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [folded, setFolded] = useState<Set<string>>(() => readFoldedGroups());
  const toggleGroup = (id: string) =>
    setFolded((prev) => {
      const next = toggleFolded(prev, id);
      writeFoldedGroups(next);
      return next;
    });
  useEffect(() => {
    if (!confirmDeleteId) return;
    const t = window.setTimeout(() => setConfirmDeleteId(null), 4000);
    return () => window.clearTimeout(t);
  }, [confirmDeleteId]);

  const shown = useMemo(() => (held ? holdSidebarPlacement(held, groups) : groups), [held, groups]);
  const labels = useMemo(
    () => (calm ? compactThreadLabels(groups.flatMap((g) => g.rows.map((r) => r.thread)), projectName) : null),
    [calm, groups, projectName]
  );
  // One preview at a time, after a deliberate pause; leaving, clicking or scrolling cancels it.
  const peekTimer = useRef<number | null>(null);
  const peekRow = (row: SidebarRow, anchor: HTMLElement | null) => {
    if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
    peekTimer.current = null;
    if (!onPeek) return;
    if (!anchor) {
      onPeek(null, null);
      return;
    }
    const delay = parseFloat(getComputedStyle(anchor).getPropertyValue("--delay-intent")) || 360;
    peekTimer.current = window.setTimeout(() => {
      peekTimer.current = null;
      if (anchor.isConnected) onPeek(row, anchor);
    }, delay);
  };
  useEffect(() => () => {
    if (peekTimer.current !== null) window.clearTimeout(peekTimer.current);
  }, []);
  const anyLive = groups.some((g) => g.rows.some((r) => r.live));
  const now = useNow(anyLive);

  // Renaming holds the layout too, so the field never jumps away under the cursor.
  const hold = () => setHeld((prev) => prev ?? placementOf(shown));
  const release = () => {
    if (!hovering.current && !focused.current && !renamingId) setHeld(null);
  };
  useEffect(() => {
    if (!renamingId) release();
  }, [renamingId]);

  return (
    <div
      ref={containerRef}
      className={headerless ? "" : "space-y-3"}
      onPointerEnter={(e) => {
        if (e.pointerType === "touch") return;
        hovering.current = true;
        hold();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "touch") return;
        hovering.current = false;
        release();
      }}
      onFocus={() => {
        focused.current = true;
        hold();
      }}
      onBlur={(e) => {
        if (containerRef.current?.contains(e.relatedTarget as Node | null)) return;
        focused.current = false;
        release();
      }}
    >
      {shown.map((group) => {
        const headingId = `${baseId}-${group.id}`;
        const listId = `${headingId}-rows`;
        const isFolded = !headerless && folded.has(group.id);
        const cap = limit !== undefined && !showAll ? limit : Infinity;
        const visibleRows = calm && cap !== Infinity ? visibleCalmRows(group.rows, cap, isThreadView ? activeThreadId : null).visible : group.rows.slice(0, cap);
        const hiddenCount = group.rows.length - visibleRows.length;
        return (
          <div key={group.id} role="group" {...(headerless ? { "aria-label": group.label } : { "aria-labelledby": headingId })}>
            {headerless ? null : SUMMARY_GLYPH[group.id] ? (
              <h3>
                <button
                  type="button"
                  id={headingId}
                  data-craft="sidebar-row"
                  aria-expanded={!isFolded}
                  aria-controls={listId}
                  title={isFolded ? `Show ${group.label}` : `Fold ${group.label}`}
                  onClick={() => toggleGroup(group.id)}
                  className="flex h-[var(--tap-min)] w-full items-center gap-2 rounded-sm px-2 text-left text-ui dock-type font-semibold text-fg transition-colors hover:bg-surface-hover lg:h-[var(--row-h)]"
                >
                  <StateGlyph state={SUMMARY_GLYPH[group.id]!} />
                  <span className="min-w-0 flex-1 truncate">{group.label}</span>
                  <span className={`font-mono text-meta tabular-nums ${group.id === "needs" ? "text-attention" : "text-fg-3"}`}>
                    <span className="sr-only">, </span>
                    {group.rows.length}
                  </span>
                  {isFolded && <span className="sr-only">, folded</span>}
                </button>
              </h3>
            ) : (
              <h3 className="px-1">
                <button
                  type="button"
                  id={headingId}
                  aria-expanded={!isFolded}
                  aria-controls={listId}
                  title={isFolded ? `Show ${group.label}` : `Fold ${group.label}`}
                  onClick={() => toggleGroup(group.id)}
                  className="flex min-h-[44px] w-full items-center gap-1.5 rounded-sm px-1.5 text-left text-caption font-semibold uppercase tracking-[0.06em] text-fg-3 transition-colors hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-fg motion-reduce:transition-none sm:min-h-[24px]"
                >
                  <ChevronDown
                    aria-hidden
                    className={`h-3 w-3 shrink-0 transition-transform duration-[var(--dur-hover)] ${isFolded ? "-rotate-90" : ""}`}
                  />
                  {group.label}
                  {(group.id !== "earlier" || isFolded) && (
                    <span className="font-mono tabular-nums text-fg-3">
                      <span className="sr-only">, </span>
                      {group.rows.length}
                    </span>
                  )}
                  {isFolded && <span className="sr-only">, folded</span>}
                </button>
              </h3>
            )}
            <div id={listId} hidden={isFolded}>
              <MotionList items={visibleRows} keyOf={(row) => row.thread.id} itemClassName={calm ? "py-px" : "[&:not(:first-child)]:pt-0.5"}>
                {(row) => (
                <ThreadRow
                  row={row}
                  calm={calm}
                  label={labels?.get(row.thread.id)}
                  onPeek={onPeek ? (anchor) => peekRow(row, anchor) : undefined}
                  onReply={onReply ? (trigger) => onReply(row.thread, trigger) : undefined}
                  now={now}
                  active={isThreadView && row.thread.id === activeThreadId}
                  renaming={renamingId === row.thread.id}
                  confirmingDelete={confirmDeleteId === row.thread.id}
                  menuOpen={menuId === row.thread.id}
                  onToggleMenu={() => {
                    peekRow(row, null);
                    setMenuId((id) => (id === row.thread.id ? null : row.thread.id));
                  }}
                  onSelect={() => onSelectThread(row.thread)}
                  onStartRename={() => {
                    if (!onRenameThread) return;
                    peekRow(row, null);
                    hold();
                    setConfirmDeleteId(null);
                    setMenuId(null);
                    setRenamingId(row.thread.id);
                  }}
                  onFinishRename={(title) => {
                    setRenamingId(null);
                    const next = title?.trim().replace(/\s+/g, " ");
                    if (next && next !== row.thread.title) onRenameThread?.(row.thread.id, next);
                  }}
                  onAskDelete={() => {
                    setMenuId(null);
                    setConfirmDeleteId(row.thread.id);
                  }}
                  onConfirmDelete={() => {
                    hapticFor("destructive");
                    setConfirmDeleteId(null);
                    onDeleteThread(row.thread.id);
                  }}
                  onCancelDelete={() => setConfirmDeleteId(null)}
                  onTogglePin={onPinThread ? () => onPinThread(row.thread.id, !row.thread.pinnedAt) : undefined}
                  onToggleArchive={onArchiveThread ? () => onArchiveThread(row.thread.id, !row.thread.archivedAt) : undefined}
                  moveTargets={moveTargets}
                  onMove={onMoveThread ? (ws) => onMoveThread(row.thread.id, ws) : undefined}
                />
                )}
              </MotionList>
              {findOlder && findOlder.count > 0 && (
                <button
                  type="button"
                  data-craft="sidebar-row"
                  data-nav-row=""
                  data-find-older=""
                  aria-label={`Find older · ${findOlder.count} in ${group.label.replace(/ threads$/, "")}`}
                  onClick={(e) => findOlder.open(e.currentTarget)}
                  className={`my-px flex h-[var(--tap-min)] w-full items-center rounded-md text-left text-ui dock-type font-[450] text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg lg:h-[var(--row-h)] ${CALM_SLOT} pr-[9px]`}
                >
                  <span aria-hidden className="status-slot status-slot-mini" />
                  {/* One flex item: the row's gap would otherwise stand where the space after "·" is. */}
                  <span data-find-older-label="">Find older · <span className="tabular-nums">{findOlder.count}</span></span>
                </button>
              )}
              {!findOlder && hiddenCount > 0 && (
                <button
                  type="button"
                  data-craft="sidebar-row"
                  data-nav-row=""
                  onClick={() => setShowAll(true)}
                  className={`flex h-[var(--tap-min)] w-full items-center rounded-sm text-left text-ui dock-type text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg lg:h-[var(--row-h)] ${calm ? `my-px font-[450] ${CALM_SLOT} pr-[9px]` : "mt-0.5 gap-2 px-2"}`}
                >
                  <span aria-hidden className={calm ? "status-slot status-slot-mini" : "status-slot"} />
                  Show {hiddenCount} older…
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
