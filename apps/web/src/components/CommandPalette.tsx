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
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import type {
  GrokPersonaInfo,
  TwoStepChainPreset,
  WorkspaceWithMeta
} from "../types.ts";
import { CHAIN_PRESETS } from "../utils/format.ts";
import { SheetGrabber } from "./SheetGrabber.tsx";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaces: WorkspaceWithMeta[];
  personas: GrokPersonaInfo[];
  theme: "dark" | "light";
  activeWorkspaceKind: "brain" | "repo";
  onGoHome: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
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
  onOpenMascotLab: () => void;
  onStartChain: (preset: TwoStepChainPreset, prompt: string) => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  workspaces,
  personas,
  theme,
  activeWorkspaceKind,
  onGoHome,
  onSelectWorkspace,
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
      },
      ...workspaces.map((ws) => ({
        id: `ws-${ws.id}`,
        group: "Companies",
        label: ws.name,
        hint: ws.kind === "brain" ? "~/luka-brain" : ws.path,
        icon: ws.kind === "brain" ? Brain : FolderGit2,
        run: () => {
          onSelectWorkspace(ws.id);
          closeAndReset();
        }
      }))
    ];

    const order = ["Navigation", "Companies", "Agents", "Capture", "Git and brain", "Preferences"];
    items.sort((x, y) => order.indexOf(x.group) - order.indexOf(y.group));

    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        (i.hint?.toLowerCase().includes(q) ?? false)
    );
  }, [
    query,
    workspaces,
    personas,
    theme,
    activeWorkspaceKind,
    onGoHome,
    onSelectWorkspace,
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

  function onListKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, flat.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      flat[clampedIndex]?.run();
    }
  }

  useEffect(() => {
    if (!activeId) return;
    document.getElementById(`cmd-${activeId}`)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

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
              type="text"
              autoFocus
              placeholder={selectedChain ? selectedChain.label : "Search companies, agents and actions"}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={selectedChain ? undefined : onListKeyDown}
              disabled={Boolean(selectedChain)}
              className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-subtle)] focus:outline-none sm:text-[15px]"
            />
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
              <textarea
                rows={4}
                autoFocus
                placeholder="Describe the goal for step 1…"
                value={chainPrompt}
                onChange={(e) => setChainPrompt(e.target.value)}
                className="field resize-none"
              />
              <div className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => setSelectedChain(null)} className="btn btn-ghost">
                  Back
                </button>
                <button type="submit" disabled={!chainPrompt.trim()} className="btn btn-primary">
                  <Play className="h-3.5 w-3.5" />
                  Run step 1
                </button>
              </div>
            </form>
          ) : (
            <div className="safe-pb flex-1 overflow-y-auto thin-scroll p-2" role="listbox">
              {showChains && (
                <div className="pb-1">
                  <div className="menu-label">Review chains</div>
                  {CHAIN_PRESETS.map((preset) => {
                    const id = `chain-${preset.id}`;
                    return (
                      <button
                        key={preset.id}
                        id={`cmd-${id}`}
                        type="button"
                        role="option"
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
                <div key={group} className="pb-1">
                  <div className="menu-label">{group}</div>
                  {items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        id={`cmd-${item.id}`}
                        type="button"
                        role="option"
                        aria-selected={activeId === item.id}
                        data-active={activeId === item.id ? "true" : undefined}
                        onMouseMove={() => setActiveIndex(flat.findIndex((f) => f.id === item.id))}
                        onClick={item.run}
                        className="menu-item menu-item-roving"
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.hint && (
                          <span className="max-w-[40%] shrink-0 truncate font-mono text-[11px] text-[var(--text-subtle)]">
                            {item.hint}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}

              {actions.length === 0 && (
                <div className="px-3 py-10 text-center text-[13px] text-[var(--text-muted)]">No matches</div>
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
