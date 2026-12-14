import * as Dialog from "@radix-ui/react-dialog";
import {
  Activity,
  BellDot,
  BookmarkPlus,
  Brain,
  FileCode2,
  FileText,
  FlaskConical,
  FolderGit2,
  Gauge,
  Home,
  Image as ImageIcon,
  Layers,
  ListCollapse,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  PanelLeft,
  PanelRight,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Volume2,
  X
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { formatShortcut, paletteCommands, type AppCommand } from "../commands/appCommands.ts";
import type { ThreadRecord, TwoStepChainPreset, WorkspaceWithMeta } from "../types.ts";
import { CHAIN_PRESETS } from "../utils/format.ts";
import { searchThreads } from "../utils/threadSearch.ts";
import { CopyFieldButton, FieldWithCopy } from "./CopyFieldButton.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Every command, the same list the Mac menu bar shows (ADR 0048 F1). */
  commands: readonly AppCommand[];
  workspaces: WorkspaceWithMeta[];
  threads: ThreadRecord[];
  /** The review chain being started; the palette then asks for its goal. */
  chainId: string | null;
  onChainId: (id: string | null) => void;
  onSelectThread: (thread: ThreadRecord) => void;
  onStartChain: (preset: TwoStepChainPreset, prompt: string) => void;
}

/** Icons by command id, then by id prefix for the lists (projects, agents, chains). */
const ICONS: Record<string, typeof Home> = {
  home: Home,
  "new-thread": MessageSquarePlus,
  "next-needs-you": BellDot,
  "agent-claude": Brain,
  "agent-agy": FileCode2,
  "cap-idea": BookmarkPlus,
  "cap-adr": FileText,
  "cap-state": Layers,
  "distill-review": Sparkles,
  "new-decision": FileText,
  "open-outputs": ImageIcon,
  "open-context": Gauge,
  "open-health": Activity,
  "toggle-sidebar": PanelLeft,
  "toggle-inspector": PanelRight,
  "transcript-detail": ListCollapse,
  "diff-drawer": FileCode2,
  "sync-brain": RefreshCw,
  "brain-digest": Sparkles,
  "grok-safe-pack": ShieldCheck,
  "toggle-calm-ui": Layers,
  "toggle-sound": Volume2,
  "mascot-lab": FlaskConical,
  chain: Play,
  persona: Brain,
  ws: FolderGit2
};

function iconFor(command: AppCommand): typeof Home {
  if (command.id === "toggle-theme") return command.label.startsWith("Light") ? Sun : Moon;
  return ICONS[command.id] ?? ICONS[command.id.split("-")[0]!] ?? Search;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  shortcut?: string;
  icon: typeof Home;
  run: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  commands,
  workspaces,
  threads,
  chainId,
  onChainId,
  onSelectThread,
  onStartChain
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const selectedChain = CHAIN_PRESETS.find((p) => p.id === chainId) ?? null;
  const [chainPrompt, setChainPrompt] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const keyboardNavigation = useRef(false);
  const replySelection = useRef<Range | null>(null);
  const restoreReply = useRef(false);
  const listId = useId();

  function changeQuery(value: string) {
    setQuery(value);
    setActiveIndex(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  function closeAndReset() {
    setQuery("");
    onChainId(null);
    setChainPrompt("");
    setActiveIndex(0);
    onOpenChange(false);
  }

  const actions = useMemo(() => {
    const items = paletteCommands(commands).map((c): PaletteItem => ({
      id: c.id,
      group: c.group,
      label: c.label,
      hint: c.hint,
      shortcut: c.shortcut && formatShortcut(c.shortcut),
      icon: iconFor(c),
      // A review chain asks for its goal here; everything else closes the palette first.
      run: () => {
        restoreReply.current = c.id === "toggle-calm-ui";
        if (c.group !== "Review chains") closeAndReset();
        c.run();
      }
    }));

    const q = query.trim().toLowerCase();
    if (!q) return items;
    const matchingActions = items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        (i.hint?.toLowerCase().includes(q) ?? false)
    );
    const workspaceNames = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]));
    const matchingThreads = searchThreads(threads, workspaceNames, query).map((thread): PaletteItem => ({
      id: `thread-${thread.id}`,
      group: "Threads",
      label: thread.title,
      hint: workspaceNames.get(thread.workspaceId),
      icon: MessageSquare,
      run: () => {
        closeAndReset();
        onSelectThread(thread);
      }
    }));
    return [...matchingThreads, ...matchingActions];
  }, [query, commands, workspaces, threads, onSelectThread]);

  const groups = actions.reduce<Array<{ group: string; items: typeof actions }>>((acc, item) => {
    const last = acc[acc.length - 1];
    if (last && last.group === item.group) last.items.push(item);
    else acc.push({ group: item.group, items: [item] });
    return acc;
  }, []);
  const flat = actions;
  const clampedIndex = Math.min(activeIndex, Math.max(flat.length - 1, 0));
  const activeId = flat[clampedIndex]?.id;
  const optionId = (id: string) => `${listId}-${id}`;

  function onListKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || flat.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const offset = e.key === "ArrowDown" ? 1 : -1;
      const next = (clampedIndex + offset + flat.length) % flat.length;
      keyboardNavigation.current = next !== clampedIndex;
      setActiveIndex(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      flat[clampedIndex]?.run();
    }
  }

  useEffect(() => {
    if (!keyboardNavigation.current) return;
    keyboardNavigation.current = false;
    if (activeId) document.getElementById(`${listId}-${activeId}`)?.scrollIntoView({ block: "nearest" });
  }, [activeId, listId]);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) closeAndReset();
        else onOpenChange(true);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="anim-palette-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content
          aria-describedby={undefined}
          // Focusing the search input clears document selection. Only a layout toggle
          // should put it back. Other commands may deliberately move to another view.
          onOpenAutoFocus={() => {
            const selection = window.getSelection();
            if (!selection?.rangeCount || selection.isCollapsed) return;
            const range = selection.getRangeAt(0);
            const list = document.querySelector('[data-craft="message-list"]');
            if (list?.contains(range.commonAncestorContainer)) replySelection.current = range.cloneRange();
          }}
          onCloseAutoFocus={(event) => {
            const range = replySelection.current;
            if (!restoreReply.current || !range || range.collapsed || !range.commonAncestorContainer.isConnected) return;
            event.preventDefault();
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
          }}
          className="anim-palette fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl bg-surface-overlay shadow-[var(--shadow-elevated)] sm:inset-x-auto sm:bottom-auto sm:left-[calc(50%-17.5rem)] sm:top-[14vh] sm:max-h-[68vh] sm:w-[35rem] sm:rounded-xl"
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <SheetGrabber className="sm:hidden" />

          <div className="flex items-center gap-3 px-4 py-3 hairline-b">
            <Search className="h-[18px] w-[18px] shrink-0 text-fg-3" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-label="Search threads and actions"
              aria-expanded={!selectedChain}
              aria-controls={selectedChain ? undefined : listId}
              aria-autocomplete="list"
              aria-activedescendant={!selectedChain && activeId ? optionId(activeId) : undefined}
              placeholder={selectedChain ? selectedChain.label : "Search threads, companies and actions"}
              value={query}
              onChange={(e) => changeQuery(e.target.value)}
              onKeyDown={selectedChain ? undefined : onListKeyDown}
              disabled={Boolean(selectedChain)}
              className="min-w-0 flex-1 bg-transparent text-input text-fg placeholder:text-fg-3 focus:outline-none sm:text-title"
            />
            {query && !selectedChain && (
              <>
                <CopyFieldButton value={query} label="search query" compact />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm shrink-0"
                  onClick={() => {
                    changeQuery("");
                    inputRef.current?.focus();
                  }}
                >
                  Clear
                </button>
              </>
            )}
            <Dialog.Close asChild>
              <button type="button" aria-label="Close command palette" className="btn-icon btn-icon-sm">
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          {selectedChain ? (
            <form
              className="safe-pb space-y-4 p-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (!chainPrompt.trim()) return;
                onStartChain(selectedChain, chainPrompt.trim());
                closeAndReset();
              }}
            >
              <div>
                <div className="text-title font-semibold text-fg">{selectedChain.label}</div>
                <p className="mt-1 text-ui leading-relaxed text-fg-3">
                  {selectedChain.description} It always pauses for your review before step 2.
                </p>
              </div>
              <FieldWithCopy value={chainPrompt} label="chain goal" multiline>
                <textarea
                  rows={4}
                  autoFocus
                  placeholder="Describe the goal for step 1…"
                  value={chainPrompt}
                  onChange={(e) => setChainPrompt(e.target.value)}
                  className="field resize-none pr-9"
                />
              </FieldWithCopy>
              <div className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => {
                  onChainId(null);
                  window.requestAnimationFrame(() => inputRef.current?.focus());
                }} className="btn btn-ghost">
                  Back
                </button>
                <button type="submit" disabled={!chainPrompt.trim()} className="btn btn-primary">
                  <Play className="h-3.5 w-3.5" />
                  Run step 1
                </button>
              </div>
            </form>
          ) : (
            <div id={listId} ref={listRef} className="safe-pb flex-1 overflow-y-auto thin-scroll p-2" role="listbox" aria-label="Search results">
              {groups.map(({ group, items }) => (
                <div key={group} className="pb-1" role="group" aria-label={group}>
                  <div className="menu-label" aria-hidden="true">{group}</div>
                  {items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        id={optionId(item.id)}
                        type="button"
                        role="option"
                        data-command={item.id}
                        tabIndex={-1}
                        aria-selected={activeId === item.id}
                        data-active={activeId === item.id ? "true" : undefined}
                        onMouseMove={() => setActiveIndex(flat.findIndex((f) => f.id === item.id))}
                        onClick={item.run}
                        className="menu-item menu-item-roving"
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {group === "Review chains" ? (
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{item.label}</span>
                            <span className="block truncate text-meta text-fg-3">{item.hint}</span>
                          </span>
                        ) : (
                          <>
                            <span className="min-w-0 flex-1 truncate">{item.label}</span>
                            {item.hint && (
                              <span className="max-w-[40%] shrink-0 truncate font-mono text-caption text-fg-3">{item.hint}</span>
                            )}
                            {item.shortcut && <kbd className="kbd hidden shrink-0 !bg-transparent !font-sans tracking-wide lg:inline-flex">{item.shortcut}</kbd>}
                          </>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}

              {actions.length === 0 && (
                  <div role="status" className="px-3 py-10 text-center text-ui text-fg-3">No matching threads or actions</div>
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
