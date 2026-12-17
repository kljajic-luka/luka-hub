import * as Dialog from "@radix-ui/react-dialog";
import {
  Activity,
  ArrowRightLeft,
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
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { formatShortcut, type AppCommand } from "../commands/appCommands.ts";
import { searchMessages, type MessageSearchHit, type MessageSearchResult } from "../shared/api/search.ts";
import type { ThreadRecord, TwoStepChainPreset, WorkspaceWithMeta } from "../types.ts";
import { CHAIN_PRESETS } from "../utils/format.ts";
import { authorizedHits, rankCommands, recentThreads } from "../utils/localSearch.ts";
import { fuzzyMatch, parsePaletteMode, readHistory, rememberChoice, slashAction } from "../utils/paletteModes.ts";
import { useNativeDiscovery } from "../hooks/useNativeDiscovery.ts";
import { searchThreads } from "../utils/threadSearch.ts";
import { CopyFieldButton, FieldWithCopy } from "./CopyFieldButton.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";

interface CommandPaletteProps {
  discovery?: boolean;
  returnTarget?: HTMLElement | null;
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
  /** Opens the thread at the passage that matched (ADR 0075 F29). */
  onOpenPassage?: (thread: ThreadRecord, hit: MessageSearchHit, terms: string[]) => void;
  /** The open thread: its actions lead, and Recent leaves it out. */
  activeThread?: Pick<ThreadRecord, "id" | "title"> | null;
  onStartChain: (preset: TwoStepChainPreset, prompt: string) => void;
}

/** Hub message search for the typed words, one request at a time, answers kept while open. */
type MessageState =
  | { query: string; status: "loading" }
  | { query: string; status: "done"; result: MessageSearchResult }
  | { query: string; status: "error" };

const MESSAGE_DEBOUNCE_MS = 120;
/** ADR 0075: at 400 ms name the pending work in its own space. */
const PENDING_NAME_MS = 400;
const TITLE_LIMIT = 8;

/** Icons by command id, then by id prefix for the lists (projects, agents, chains). */
const ICONS: Record<string, typeof Home> = {
  home: Home,
  "new-thread": MessageSquarePlus,
  "next-needs-you": BellDot,
  "hand-off": ArrowRightLeft,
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
  /** A passage: the words around the match, and where the matched words are. */
  snippet?: { text: string; ranges: Array<[number, number]> };
  shortcut?: string;
  icon: typeof Home;
  run: () => void;
}

/** The snippet with its matched words in the text colour, the rest quieter. */
function Snippet({ text, ranges }: { text: string; ranges: Array<[number, number]> }) {
  const parts: Array<{ text: string; hit: boolean }> = [];
  let at = 0;
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (start < at || end > text.length) continue;
    if (start > at) parts.push({ text: text.slice(at, start), hit: false });
    parts.push({ text: text.slice(start, end), hit: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  return (
    <span className="block truncate text-meta text-fg-3">
      {parts.map((p, i) => (p.hit ? <mark key={i} className="bg-transparent font-medium text-fg">{p.text}</mark> : <Fragment key={i}>{p.text}</Fragment>))}
    </span>
  );
}

export function CommandPalette({
  discovery = false,
  returnTarget,
  open,
  onOpenChange,
  commands,
  workspaces,
  threads,
  chainId,
  onChainId,
  onSelectThread,
  onOpenPassage,
  activeThread,
  onStartChain
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState<MessageState | null>(null);
  const [pendingNamed, setPendingNamed] = useState(false);
  const [retry, setRetry] = useState(0);
  const messageCache = useRef(new Map<string, MessageSearchResult>());
  const selectedChain = CHAIN_PRESETS.find((p) => p.id === chainId) ?? null;
  const [chainPrompt, setChainPrompt] = useState("");
  /** By id, so results that arrive later never move the selection to another row. */
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const keyboardNavigation = useRef(false);
  const replySelection = useRef<Range | null>(null);
  const restoreReply = useRef(false);
  const listId = useId();
  const invoker = useRef<HTMLElement | null>(null);
  const cancelled = useRef(false);
  const { mode, text } = discovery ? parsePaletteMode(query) : { mode: "all", text: query };
  // Freeze usage for this appearance; activating a row cannot reorder an open menu.
  const usage = useMemo(() => open && discovery ? { history: readHistory(), now: Date.now() } : {}, [open, discovery]);
  const saved = useRef<{ owner: HTMLInputElement | HTMLTextAreaElement; start: number; end: number; direction: "forward" | "backward" | "none" } | null>(null);
  const captureInvoker = () => {
    invoker.current = returnTarget ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const el = invoker.current;
    saved.current = null;
    if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.selectionStart !== null && el.selectionEnd !== null)
      saved.current = { owner: el, start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection ?? "none" };
    const sel = window.getSelection();
    replySelection.current = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0).cloneRange() : null;
    restoreReply.current = false;
    cancelled.current = true;
  };
  const restoreInvoker = () => {
    if (cancelled.current) {
      const target = invoker.current?.isConnected ? invoker.current :
        document.querySelector<HTMLElement>('[data-phone-more-tools], [data-craft="title-menu"], [data-attachment-plus-trigger]');
      target?.focus({ preventScroll: true });
      const field = saved.current;
      if (field?.owner.isConnected) field.owner.setSelectionRange(field.start, field.end, field.direction);
    }
    const range = replySelection.current;
    if ((cancelled.current || restoreReply.current) && range && !range.collapsed && range.commonAncestorContainer.isConnected) {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  };


  function changeQuery(value: string) {
    setQuery(value);
    setActiveKey(null);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  function closeAndReset() {
    setQuery("");
    onChainId(null);
    setChainPrompt("");
    setActiveKey(null);
    setMessages(null);
    messageCache.current.clear();
    onOpenChange(false);
  }

  // Message text is searched on the hub, never by a model; titles and actions answer at once.
  const messageQuery = (mode === "all" ? text : "").trim().replace(/\s+/g, " ");
  useEffect(() => {
    if (!open || !messageQuery) {
      setMessages(null);
      return;
    }
    const cached = messageCache.current.get(messageQuery);
    if (cached) {
      setMessages({ query: messageQuery, status: "done", result: cached });
      return;
    }
    setMessages({ query: messageQuery, status: "loading" });
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      searchMessages(messageQuery, { signal: abort.signal })
        .then((result) => {
          if (abort.signal.aborted) return;
          messageCache.current.set(messageQuery, result);
          setMessages({ query: messageQuery, status: "done", result });
        })
        .catch(() => {
          if (!abort.signal.aborted) setMessages({ query: messageQuery, status: "error" });
        });
    }, MESSAGE_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [open, messageQuery, retry]);

  const loading = messages?.status === "loading";
  useEffect(() => {
    setPendingNamed(false);
    if (!loading) return;
    const timer = window.setTimeout(() => setPendingNamed(true), PENDING_NAME_MS);
    return () => window.clearTimeout(timer);
  }, [loading, messageQuery]);

  const actions = useMemo(() => {
    const workspaceNames = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]));
    const threadItem = (thread: ThreadRecord, group: string): PaletteItem => ({
      id: `thread-${thread.id}`,
      group,
      label: thread.title,
      hint: workspaceNames.get(thread.workspaceId),
      icon: MessageSquare,
      run: () => {
        cancelled.current = false;
        closeAndReset();
        onSelectThread(thread);
      }
    });
    const scoped = commands.filter(c => mode === "work" ? c.id.startsWith("ws-")
      : mode === "slash" ? slashAction(c.id) : mode === "commands" ? !c.id.startsWith("ws-") : true);
    const commandItems = rankCommands(scoped, text, { threadTitle: activeThread?.title, fuzzy: discovery, ...usage }).map(({ command: c, group }): PaletteItem => ({
      id: c.id,
      group,
      label: c.label,
      hint: c.hint,
      shortcut: c.shortcut && formatShortcut(c.shortcut),
      icon: iconFor(c),
      // A review chain asks for its goal here; everything else closes the palette first.
      run: () => {
        if (discovery) rememberChoice(c.id);
        cancelled.current = false;
        restoreReply.current = c.id === "toggle-calm-ui";
        if (c.group !== "Review chains") closeAndReset();
        c.run();
      }
    }));

    if (mode === "commands" || mode === "slash") return commandItems;
    if (!text.trim()) {
      // F29: an empty search starts with recent work, as Claude and Codex do. In a thread, the
      // actions on it lead (ADR 0075: relevant first), then recent work, then the stable groups.
      const recent = recentThreads(threads, activeThread?.id ?? null).map((t) => threadItem(t, "Recent"));
      if (mode === "work") return [...recent, ...commandItems];
      const lead = activeThread ? commandItems.filter((i) => i.group === `In ${activeThread.title}`) : [];
      return [...lead, ...recent, ...commandItems.slice(lead.length)];
    }
    const titles = searchThreads(threads, workspaceNames, text).slice(0, TITLE_LIMIT);
    const titleItems = titles.map((t) => threadItem(t, "Threads"));
    const answered = messages?.status === "done" && messages.query === messageQuery ? messages.result : null;
    // Last, so a passage that arrives later never moves a row above the selection.
    const passages = answered
      ? authorizedHits(answered.hits, threads, new Set(titles.map((t) => t.id))).map(({ hit, thread }): PaletteItem => ({
          id: `passage-${hit.passageId}`,
          group: "In messages",
          label: thread.title,
          hint: [workspaceNames.get(thread.workspaceId), hit.matches > 1 ? `${hit.matches}${answered.complete ? "" : "+"} messages` : null].filter(Boolean).join(" · "),
          snippet: { text: hit.snippet, ranges: hit.ranges },
          icon: MessageSquare,
          run: () => {
            closeAndReset();
            cancelled.current = false;
            if (onOpenPassage) onOpenPassage(thread, hit, answered.terms);
            else onSelectThread(thread);
          }
        }))
      : [];
    return [...titleItems, ...commandItems, ...passages];
  }, [text, mode, discovery, usage, messageQuery, messages, commands, workspaces, threads, activeThread, onSelectThread, onOpenPassage]);

  const groups = actions.reduce<Array<{ group: string; items: typeof actions }>>((acc, item) => {
    const last = acc[acc.length - 1];
    if (last && last.group === item.group) last.items.push(item);
    else acc.push({ group: item.group, items: [item] });
    return acc;
  }, []);
  const flat = actions;
  const keyedIndex = activeKey ? flat.findIndex((f) => f.id === activeKey) : -1;
  // A removed/revoked row cannot turn Return into a click on a different item.
  const clampedIndex = activeKey ? keyedIndex : 0;
  const activeId = flat[clampedIndex]?.id;
  const initialThread = useRef(activeThread?.id);
  useEffect(() => {
    if (!open) { initialThread.current = activeThread?.id; return; }
    if (initialThread.current !== activeThread?.id) closeAndReset();
  }, [open, activeThread?.id]);
  const optionId = (id: string) => `${listId}-${id}`;
  const messageStatus = !messageQuery || selectedChain ? null
    : messages?.status === "error" && messages.query === messageQuery ? "error"
    : loading && pendingNamed ? "pending"
    : null;

  function onListKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || flat.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const offset = e.key === "ArrowDown" ? 1 : -1;
      const next = clampedIndex < 0 ? (offset > 0 ? 0 : flat.length - 1) : (clampedIndex + offset + flat.length) % flat.length;
      keyboardNavigation.current = next !== clampedIndex;
      setActiveKey(flat[next]?.id ?? null);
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

  const nativeStatus = messageStatus === "pending" ? "Searching messages…" : messageStatus === "error" ? "Messages couldn’t be searched. Titles and actions still work." : "";
  const nativeRows = messageStatus === "error" ? [...actions, {
    id: "search-retry", group: "Message search", label: "Try message search again", hint: nativeStatus,
    run: () => { setRetry(n => n + 1); setRetrySurface(n => n + 1); }
  }] : actions;
  const [retrySurface, setRetrySurface] = useState(0);
  const native = useNativeDiscovery(discovery && open && !selectedChain, query, nativeRows, nativeStatus, changeQuery, closeAndReset, captureInvoker, restoreInvoker, retrySurface);
  const labelFor = (label: string) => {
    const match = discovery && fuzzyMatch(label, text);
    if (!match) return label;
    let end = 0;
    const parts = match.ranges.map(([a, b]) => {
      const before = label.slice(end, a);
      end = b;
      return <Fragment key={a}>{before}<mark className="bg-transparent font-semibold text-fg">{label.slice(a, b)}</mark></Fragment>;
    });
    return <>{parts}{label.slice(end)}</>;
  };
  if (native) return null;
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
          onOpenAutoFocus={captureInvoker}
          onCloseAutoFocus={(event) => {
            if (!cancelled.current && !restoreReply.current) return;
            event.preventDefault();
            restoreInvoker();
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
              aria-label="Search threads, messages and actions"
              aria-expanded={!selectedChain}
              aria-controls={selectedChain ? undefined : listId}
              aria-autocomplete="list"
              aria-activedescendant={!selectedChain && activeId ? optionId(activeId) : undefined}
              placeholder={selectedChain ? selectedChain.label : "Search threads, messages and actions"}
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
                        onMouseMove={() => setActiveKey(item.id)}
                        onClick={item.run}
                        className="menu-item menu-item-roving"
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {item.snippet ? (
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline gap-2">
                              <span className="min-w-0 flex-1 truncate">{labelFor(item.label)}</span>
                              {item.hint && <span className="max-w-[45%] shrink-0 truncate text-caption text-fg-3">{item.hint}</span>}
                            </span>
                            <Snippet {...item.snippet} />
                          </span>
                        ) : item.id.startsWith("chain-") ? (
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{labelFor(item.label)}</span>
                            <span className="block truncate text-meta text-fg-3">{item.hint}</span>
                          </span>
                        ) : (
                          <>
                            <span className="min-w-0 flex-1 truncate">{labelFor(item.label)}</span>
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

              {messageStatus === "pending" && (
                <div role="status" className="px-3 py-3 text-meta text-fg-3" data-message-search="pending">Searching messages…</div>
              )}
              {messageStatus === "error" && (
                <div role="status" className="flex items-center gap-2 px-3 py-2 text-meta text-fg-3" data-message-search="error">
                  <span className="min-w-0 flex-1">Messages couldn’t be searched. Titles and actions still work.</span>
                  <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={() => setRetry((n) => n + 1)}>Try again</button>
                </div>
              )}
              {actions.length === 0 && !messageStatus && !loading && (
                  <div role="status" className="px-3 py-10 text-center text-ui text-fg-3">No matching threads, messages or actions</div>
              )}
            </div>
          )}
          {discovery && !selectedChain && <footer aria-label="Search tips" className="min-h-9 shrink-0 border-t border-subtle px-4 py-2 text-caption text-fg-3">
            &gt; Actions · @ Projects and threads · / Quick actions <span className="float-right hidden sm:inline">↑↓ Choose · ↵ Open · Esc Close</span>
          </footer>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
