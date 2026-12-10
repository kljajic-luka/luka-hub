import * as Dialog from "@radix-ui/react-dialog";
import {
  BookmarkPlus,
  Brain,
  FileCode2,
  FileText,
  FlaskConical,
  FolderGit2,
  Home,
  Image as ImageIcon,
  Layers,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  X
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type {
  GrokPersonaInfo,
  ThreadRecord,
  TwoStepChainPreset,
  WorkspaceWithMeta
} from "../types.ts";
import { CHAIN_PRESETS } from "../utils/format.ts";
import { searchThreads } from "../utils/threadSearch.ts";
import { CopyFieldButton, FieldWithCopy } from "./CopyFieldButton.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaces: WorkspaceWithMeta[];
  threads: ThreadRecord[];
  personas: GrokPersonaInfo[];
  theme: "dark" | "light";
  activeWorkspaceKind: "brain" | "repo";
  onGoHome: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onSelectThread: (thread: ThreadRecord) => void;
  onNewThread: () => void;
  onSelectAgent: (agentId: string, personaId?: string) => void;
  onOpenCapture: (kind: "idea" | "adr" | "state") => void;
  onOpenDistillReview: () => void;
  onNewDecision: () => void;
  onOpenOutputs: () => void;
  pendingReviewCount: number;
  onOpenDiffDrawer: () => void;
  onSyncBrain: () => void;
  onToggleTheme: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onOpenMascotLab?: () => void;
  onStartChain: (preset: TwoStepChainPreset, prompt: string) => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  workspaces,
  threads,
  personas,
  theme,
  activeWorkspaceKind,
  onGoHome,
  onSelectWorkspace,
  onSelectThread,
  onNewThread,
  onSelectAgent,
  onOpenCapture,
  onOpenDistillReview,
  onNewDecision,
  onOpenOutputs,
  pendingReviewCount,
  onOpenDiffDrawer,
  onSyncBrain,
  onToggleTheme,
  soundEnabled,
  onToggleSound,
  onOpenMascotLab,
  onStartChain
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedChain, setSelectedChain] = useState<TwoStepChainPreset | null>(null);
  const [chainPrompt, setChainPrompt] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const keyboardNavigation = useRef(false);
  const listId = useId();

  function changeQuery(value: string) {
    setQuery(value);
    setActiveIndex(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  function closeAndReset() {
    setQuery("");
    setSelectedChain(null);
    setChainPrompt("");
    setActiveIndex(0);
    onOpenChange(false);
  }

  const actions = useMemo(() => {
    const items: Array<{
      id: string;
      group: string;
      label: string;
      hint?: string;
      icon: typeof Home;
      run: () => void;
    }> = [
      {
        id: "home",
        group: "Navigation",
        label: "Go home",
        
        icon: Home,
        run: () => {
          onGoHome();
          closeAndReset();
        }
      },
      {
        id: "new-thread",
        group: "Navigation",
        label: "New thread",
        icon: MessageSquarePlus,
        run: () => {
          onNewThread();
          closeAndReset();
        }
      },
      {
        id: "agent-claude",
        group: "Agents",
        label: "Switch to Claude",
        
        icon: Brain,
        run: () => {
          onSelectAgent("claude");
          closeAndReset();
        }
      },
      {
        id: "agent-agy",
        group: "Agents",
        label: "Switch to Antigravity",
        
        icon: FileCode2,
        run: () => {
          onSelectAgent("antigravity");
          closeAndReset();
        }
      },
      ...personas.map((p) => ({
        id: `persona-${p.id}`,
        group: "Agents",
        label: `Ask ${p.handle}`,
        hint: p.role,
        icon: Brain,
        run: () => {
          onSelectAgent("grok", p.id);
          closeAndReset();
        }
      })),
      {
        id: "cap-idea",
        group: "Capture",
        label: "Capture idea",
        icon: BookmarkPlus,
        run: () => {
          closeAndReset();
          onOpenCapture("idea");
        }
      },
      {
        id: "cap-adr",
        group: "Capture",
        label: "Draft ADR",
        icon: FileText,
        run: () => {
          closeAndReset();
          onOpenCapture("adr");
        }
      },
      {
        id: "cap-state",
        group: "Capture",
        label: "Update STATE.md",
        icon: Layers,
        run: () => {
          closeAndReset();
          onOpenCapture("state");
        }
      },
      {
        id: "distill-review",
        group: "Capture",
        label:
          pendingReviewCount > 0
            ? `Distill & review (${pendingReviewCount} pending)`
            : "Distill thread & review",
        icon: Sparkles,
        run: () => {
          closeAndReset();
          onOpenDistillReview();
        }
      },
      {
        id: "new-decision",
        group: "Capture",
        label: "Record decision",
        icon: FileText,
        run: () => {
          closeAndReset();
          onNewDecision();
        }
      },
      {
        id: "open-outputs",
        group: "Navigation",
        label: "Open Outputs panel",
        icon: ImageIcon,
        run: () => {
          closeAndReset();
          onOpenOutputs();
        }
      },
      ...(activeWorkspaceKind === "repo"
        ? [
            {
              id: "diff-drawer",
              group: "Git and brain",
              label: "Review changes",
              icon: FileCode2,
              run: () => {
                closeAndReset();
                onOpenDiffDrawer();
              }
            }
          ]
        : []),
      {
        id: "sync-brain",
        group: "Git and brain",
        label: "Sync Global Brain",
        icon: RefreshCw,
        run: () => {
          closeAndReset();
          onSyncBrain();
        }
      },
      {
        id: "toggle-theme",
        group: "Preferences",
        label: theme === "dark" ? "Light appearance" : "Dark appearance",
        icon: theme === "dark" ? Sun : Moon,
        run: () => {
          onToggleTheme();
          closeAndReset();
        }
      },
      {
        id: "toggle-sound",
        group: "Preferences",
        label: soundEnabled ? "Mute companion sounds" : "Enable companion sounds",
        icon: soundEnabled ? VolumeX : Volume2,
        run: () => {
          onToggleSound();
          closeAndReset();
        }
      },
      ...(onOpenMascotLab
        ? [
            {
              id: "mascot-lab",
              group: "Preferences",
              label: "Open Mascot Lab",
              hint: "Pixel rig & motion",
              icon: FlaskConical,
              run: () => {
                closeAndReset();
                onOpenMascotLab();
              }
            }
          ]
        : []),
      ...workspaces.map((ws) => ({
        id: `ws-${ws.id}`,
        group: "Projects",
        label: ws.name,
        hint: ws.kind === "brain" ? "~/luka-brain" : ws.path,
        icon: ws.kind === "brain" ? Brain : FolderGit2,
        run: () => {
          onSelectWorkspace(ws.id);
          closeAndReset();
        }
      }))
    ];

    const order = ["Navigation", "Projects", "Agents", "Capture", "Git and brain", "Preferences"];
    items.sort((x, y) => order.indexOf(x.group) - order.indexOf(y.group));

    const q = query.trim().toLowerCase();
    if (!q) return items;
    const matchingActions = items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        (i.hint?.toLowerCase().includes(q) ?? false)
    );
    const workspaceNames = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]));
    const matchingThreads = searchThreads(threads, workspaceNames, query).map((thread) => ({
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
  }, [
    query,
    workspaces,
    threads,
    personas,
    theme,
    activeWorkspaceKind,
    onGoHome,
    onSelectWorkspace,
    onSelectThread,
    onNewThread,
    onSelectAgent,
    onOpenCapture,
    onOpenDistillReview,
    onNewDecision,
    onOpenOutputs,
    pendingReviewCount,
    onOpenDiffDrawer,
    onSyncBrain,
    onToggleTheme,
    soundEnabled,
    onToggleSound,
    onOpenMascotLab
  ]);

  const showChains = !query.trim();
  const groups = actions.reduce<Array<{ group: string; items: typeof actions }>>((acc, item) => {
    const last = acc[acc.length - 1];
    if (last && last.group === item.group) last.items.push(item);
    else acc.push({ group: item.group, items: [item] });
    return acc;
  }, []);
  const flat = [
    ...(showChains ? CHAIN_PRESETS.map((p) => ({ id: `chain-${p.id}`, run: () => setSelectedChain(p) })) : []),
    ...actions.map((a) => ({ id: a.id, run: a.run }))
  ];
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
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-[20px] bg-[var(--bg-elevated)] shadow-[var(--shadow-elevated)] sm:inset-x-auto sm:bottom-auto sm:left-[calc(50%-17.5rem)] sm:top-[14vh] sm:max-h-[68vh] sm:w-[35rem] sm:rounded-2xl"
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <SheetGrabber className="sm:hidden" />

          <div className="flex items-center gap-3 px-4 py-3 hairline-b">
            <Search className="h-[18px] w-[18px] shrink-0 text-[var(--text-muted)]" />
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
              className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-subtle)] focus:outline-none sm:text-[15px]"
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
                <div className="text-[15px] font-semibold text-[var(--text-primary)]">{selectedChain.label}</div>
                <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-muted)]">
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
                  setSelectedChain(null);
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
              {showChains && (
                <div className="pb-1" role="group" aria-label="Review chains">
                  <div className="menu-label" aria-hidden="true">Review chains</div>
                  {CHAIN_PRESETS.map((preset) => {
                    const id = `chain-${preset.id}`;
                    return (
                      <button
                        key={preset.id}
                        id={optionId(id)}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={activeId === id}
                        data-active={activeId === id ? "true" : undefined}
                        onMouseMove={() => setActiveIndex(flat.findIndex((f) => f.id === id))}
                        onClick={() => setSelectedChain(preset)}
                        className="menu-item menu-item-roving"
                      >
                        <Play className="h-4 w-4 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{preset.label}</span>
                          <span className="block truncate text-[12px] text-[var(--text-muted)]">
                            {preset.description}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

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
                        tabIndex={-1}
                        aria-selected={activeId === item.id}
                        data-active={activeId === item.id ? "true" : undefined}
                        onMouseMove={() => setActiveIndex(flat.findIndex((f) => f.id === item.id))}
                        onClick={item.run}
                        className="menu-item menu-item-roving"
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.hint && (
                          <span className="max-w-[40%] shrink-0 truncate font-mono text-[11px] text-[var(--text-muted)]">
                            {item.hint}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}

              {actions.length === 0 && (
                  <div role="status" className="px-3 py-10 text-center text-[13px] text-[var(--text-muted)]">No matching threads or actions</div>
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
