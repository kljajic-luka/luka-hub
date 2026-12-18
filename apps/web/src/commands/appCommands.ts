/**
 * Every command the app has, once (ADR 0048 F1, report 6 item 5). The ⌘K palette lists them,
 * the keyboard shortcuts come from them, and the Mac app builds its menu bar from them: the
 * page sends the list over the bridge (`nativeMenus.ts`), so the menus can't drift from the
 * palette. Add a command here and it appears in all three.
 */
import type { PersonaInfo, TwoStepChainPreset, WorkspaceWithMeta } from "../types.ts";

export interface Shortcut {
  /** `KeyboardEvent.code`: ⌥ and ⇧ change `key` on a Mac keyboard, never `code`. */
  code: string;
  cmd?: boolean;
  alt?: boolean;
  shift?: boolean;
  /** A real ⌃. Elsewhere ⌃ only stands in for ⌘ off a Mac. */
  ctrl?: boolean;
}

export type MenuId = "file" | "view" | "go" | "agent";

export interface AppCommand {
  hideToolbarButton?: boolean;
  id: string;
  /** Palette heading. */
  group: PaletteGroup;
  /** Palette text. */
  label: string;
  hint?: string;
  shortcut?: Shortcut;
  /** More key combinations for the same command. */
  aliases?: Shortcut[];
  menu: MenuId;
  /** Menu text when it differs from the label; "…" means it asks for more first. */
  menuTitle?: string;
  /** Commands with another section number are split by a divider. */
  section: number;
  /** Collected under one submenu with this title. */
  submenu?: string;
  checked?: boolean;
  /** In the menus only: the palette doesn't list "open the palette". */
  menuOnly?: boolean;
  /**
   * For building the hub, not for using it (S06): out of the palette's empty list, found by
   * typing, and unchanged in the menus.
   */
  advanced?: boolean;
  run: (via?: CommandSource) => void;
}

/** Keyboard and menus act at once; a click on a toolbar button may animate. */
export type CommandSource = "keyboard" | "pointer";

export const PALETTE_GROUPS = ["Review chains", "Navigation", "Projects", "Agents", "Capture", "Git and brain", "View", "Preferences"] as const;
export type PaletteGroup = (typeof PALETTE_GROUPS)[number];

export interface CommandState {
  workspaces: ReadonlyArray<Pick<WorkspaceWithMeta, "id" | "name" | "kind" | "path">>;
  personas: ReadonlyArray<Pick<PersonaInfo, "id" | "handle" | "role">>;
  chains: ReadonlyArray<TwoStepChainPreset>;
  theme: "dark" | "light";
  calmUi: boolean;
  /** The Calm UI switch changes something here: the iPhone and a narrow window, never a wide one (slice 20b). */
  calmSwitchable?: boolean;
  soundEnabled: boolean;
  pendingReviewCount: number;
  inspectorOpen: boolean;
  sidebarCollapsed: boolean;
  /** A thread is open, so commands about it make sense. */
  inThread: boolean;
  /** A real saved conversation, not its unsent Home draft. */
  hasThread?: boolean;
  hasDraftText?: boolean;
  /** The open thread is a brainstorm (a walk, with the Say-Back; ADR 0042). */
  brainstorm?: boolean;
  /** Luka marked this thread "I had to re-explain myself" (ADR 0042 decision 14). */
  reExplained?: boolean;
  activeWorkspaceId: string | null;
  /** No hover, so a phone or tablet: the sidebar is a drawer opened by hand. */
  touch: boolean;
  mascotLab: boolean;
  /** The picked agent has a subscription account, so there is usage to show. */
  usage?: boolean;
  /** Calm 10b: an unsent new-thread draft is open, so it can move to another project. */
  macInbox?: boolean;
  draftMovable?: boolean;
}

export interface CommandActions {
  openPalette: () => void;
  openSettings?: () => void;
  openTool?: (key: "brief" | "ci" | "tidy" | "update") => void;
  tidyPrompt?: () => void;
  openChain: (chainId: string) => void;
  goHome: () => void;
  newThread: () => void;
  nextNeedsYou: () => void;
  selectWorkspace: (workspaceId: string) => void;
  selectAgent: (agentId: string, personaId?: string) => void;
  capture: (kind: "idea" | "adr" | "state") => void;
  distillReview: () => void;
  newDecision: () => void;
  /** The Brainstorm chip: on gives the thread an End-of-Walk Say-Back (ADR 0042). */
  toggleBrainstorm?: () => void;
  /** One tap: this thread made Luka explain a preference again (the Sunday CUSUM counts it). */
  toggleReExplained?: () => void;
  syncBrain: () => void;
  /** Home with the Sunday digest open, on any day (ADR 0042 decision 8). */
  openBrainDigest?: () => void;
  /** Copies the redacted core for a Grok Private Chat (ADR 0042 decision 11). */
  copyGrokSafePack?: () => void;
  openInspector: (view: "changes" | "files" | "context" | "health") => void;
  toggleInspector: (via?: CommandSource) => void;
  toggleSidebar: () => void;
  cycleDensity: () => void;
  toggleTheme: () => void;
  toggleCalmUi: () => void;
  toggleSound: () => void;
  openMascotLab: () => void;
  /** The usage popover, also when Calm UI keeps its pill out of the title bar (ADR 0066). */
  openUsage?: () => void;
  openAutoRuns?: () => void;
  /** "This got in my way": the flag dialog. */
  logFriction?: () => void;
  /** Counts the last hop, wave or sound as annoying, on this device (ADR 0066 slice 02). */
  markAnnoyingEffect?: () => void;
  /** Calm UI: opens the latest reply's options on Hand off (ADR 0066 slice 06). */
  handOffLatest?: () => void;
  /** Calm 10b: "Move this draft here", the only way a draft changes project. */
  moveDraft?: (workspaceId: string) => void;
}

const cmd = (code: string, mods: Omit<Shortcut, "code" | "cmd"> = {}): Shortcut => ({ code, cmd: true, ...mods });

/** `actions` is a getter so the list only changes when what it shows changes. */
export function buildCommands(s: CommandState, actions: () => CommandActions): AppCommand[] {
  const list: AppCommand[] = [
    { id: "search", group: "Navigation", label: "Search or jump to", menuTitle: "Search or Jump To…", menu: "view", section: 0, shortcut: cmd("KeyK"), menuOnly: true, run: () => actions().openPalette() },

    ...(s.calmUi ? [
      ...(s.macInbox ? ([["brief", "Morning brief"], ["ci", "CI and reviews"], ["tidy", "Weekly tidy up"], ["update", "Hub update"]] as const).map(([key, label]): AppCommand => ({
        id: "tool-" + key, group: "View", label, menu: "go", section: 2, run: () => actions().openTool?.(key)
      })) : []),
      { id: "settings", group: "Preferences", label: "Settings", hint: "Preferences for this device", menu: "view", section: 3, run: () => actions().openSettings?.() },
      ...(s.inThread ? [{ id: "tidy-prompt", group: "Capture", label: "Tidy up", hint: s.hasDraftText ? "Refine this draft" : "Write or dictate a draft first", menu: "agent", section: 0, run: () => actions().tidyPrompt?.() } satisfies AppCommand] : [])
    ] satisfies AppCommand[] : []),

    ...s.chains.map((c): AppCommand => ({ id: `chain-${c.id}`, group: "Review chains", label: c.label, hint: c.description, menuTitle: `${c.label}…`, menu: "agent", section: 2, submenu: "Review Chains", advanced: true, run: () => actions().openChain(c.id) })),

    { id: "home", group: "Navigation", label: s.macInbox ? "Inbox" : "Go home", menuTitle: s.macInbox ? "Inbox" : "Home", ...(s.macInbox ? { shortcut: cmd("Digit1") } : {}), menu: "go", section: 0, run: () => actions().goHome() },
    { id: "new-thread", group: "Navigation", label: "New thread", menuTitle: "New Thread", menu: "file", section: 0, shortcut: cmd("KeyN"), run: () => actions().newThread() },
    { id: "auto-runs", group: "Navigation", label: "Auto-runs", hint: "Background runs and their queue", menuTitle: "Auto-Runs", menu: "go", section: 0, run: () => actions().openAutoRuns?.() },
    { id: "next-needs-you", group: "Navigation", label: "Next thread that needs you", menuTitle: "Next Thread That Needs You", menu: "go", section: 0, shortcut: cmd("KeyA", { alt: true }), run: () => actions().nextNeedsYou() },

    ...s.workspaces.map((w): AppCommand => ({
      id: `ws-${w.id}`,
      group: "Projects",
      label: w.name,
      // A project's name is enough to find it; a folder path reads as a developer tool (S06).
      hint: w.kind === "brain" ? "Shared notes" : w.kind === "scratch" ? "Brainstorms, read-only" : undefined,
      menu: "go",
      section: 1,
      checked: s.inThread && w.id === s.activeWorkspaceId,
      run: () => actions().selectWorkspace(w.id)
    })),

    // Distinct from opening a project (Calm 10b, R23): only these move the words.
    ...(s.calmUi && s.draftMovable
      ? s.workspaces
          .filter((w) => w.id !== s.activeWorkspaceId)
          .map((w): AppCommand => ({
            id: `move-draft-${w.id}`,
            group: "Projects",
            label: `Move this draft to ${w.name}`,
            hint: "Moves the words; files stay with their project",
            menu: "go",
            menuTitle: w.name,
            section: 1,
            submenu: "Move This Draft To",
            run: () => actions().moveDraft?.(w.id)
          }))
      : []),

    { id: "agent-claude", group: "Agents", label: "Switch to Claude", menu: "agent", section: 0, run: () => actions().selectAgent("claude") },
    { id: "agent-agy", group: "Agents", label: "Switch to Antigravity", menu: "agent", section: 0, run: () => actions().selectAgent("antigravity") },
    // With Calm UI the reply's Hand off button is a row of its ⋯ menu; ⇧⌘H goes straight to it.
    ...(s.calmUi && (s.hasThread ?? s.inThread)
      ? [{ id: "hand-off", group: "Agents", label: "Hand off the latest reply", hint: "Pick who continues", menuTitle: "Hand Off Latest Reply…", menu: "agent", section: 0, shortcut: cmd("KeyH", { shift: true }), run: () => actions().handOffLatest?.() } satisfies AppCommand]
      : []),
    ...s.personas.map((p): AppCommand => ({ id: `persona-${p.id}`, group: "Agents", label: `Ask ${p.handle}`, hint: p.role, menu: "agent", section: 1, advanced: true, run: () => actions().selectAgent("persona", p.id) })),

    { id: "cap-idea", group: "Capture", label: "Capture idea", menuTitle: "Capture Idea…", menu: "file", section: 1, run: () => actions().capture("idea") },
    { id: "cap-adr", group: "Capture", label: "Draft ADR", menuTitle: "Draft ADR…", menu: "file", section: 1, advanced: true, run: () => actions().capture("adr") },
    { id: "cap-state", group: "Capture", label: "Update STATE.md", menuTitle: "Update STATE.md…", menu: "file", section: 1, advanced: true, run: () => actions().capture("state") },
    {
      id: "distill-review",
      group: "Capture",
      label: s.pendingReviewCount > 0 ? `Distill & review (${s.pendingReviewCount} pending)` : "Distill thread & review",
      menuTitle: s.pendingReviewCount > 0 ? `Distill & Review (${s.pendingReviewCount} Pending)…` : "Distill Thread & Review…",
      menu: "file",
      section: 1,
      advanced: s.pendingReviewCount === 0,
      run: () => actions().distillReview()
    },
    { id: "friction", group: "Capture", label: "This got in my way", hint: "Adds a note to the auto-run queue", menuTitle: "This Got in My Way…", menu: "file", section: 1, advanced: true, run: () => actions().logFriction?.() },
    ...(s.calmUi
      ? [{ id: "annoying-effect", group: "Capture", label: "That effect was annoying", hint: "Counts the last hop, wave or sound on this device", menuTitle: "That Effect Was Annoying", menu: "file", section: 1, advanced: true, shortcut: cmd("KeyX", { alt: true }), run: () => actions().markAnnoyingEffect?.() } satisfies AppCommand]
      : []),
    { id: "new-decision", group: "Capture", label: "Record decision", menuTitle: "Record Decision…", menu: "file", section: 1, advanced: true, run: () => actions().newDecision() },
    ...(s.inThread
      ? [{ id: "brainstorm", group: "Capture", label: s.brainstorm ? "Not a brainstorm" : "Brainstorm: say back at the end", hint: "Say-Back on this Mac", menuTitle: "Brainstorm Thread", checked: Boolean(s.brainstorm), menu: "file", section: 1, advanced: true, run: () => actions().toggleBrainstorm?.() } satisfies AppCommand,
         { id: "re-explained", group: "Capture", label: s.reExplained ? "Unmark: had to re-explain myself" : "I had to re-explain myself here", hint: "Counts in the Sunday brain health", menuTitle: "Had to Re-explain Myself", checked: Boolean(s.reExplained), menu: "file", section: 1, advanced: true, run: () => actions().toggleReExplained?.() } satisfies AppCommand]
      : []),

    { id: "sync-brain", group: "Git and brain", label: "Sync Global Brain", menu: "file", section: 2, advanced: true, run: () => actions().syncBrain() },
    { id: "brain-digest", group: "Git and brain", label: "Weekly brain digest", hint: "Records from your walks", menuTitle: "Weekly Brain Digest", menu: "file", section: 2, advanced: true, run: () => actions().openBrainDigest?.() },
    { id: "grok-safe-pack", group: "Git and brain", label: "Copy Grok-safe pack", hint: "For a Grok Private Chat", menuTitle: "Copy Grok-Safe Pack", menu: "file", section: 2, advanced: true, run: () => actions().copyGrokSafePack?.() },
    // ⇧⌘D as in Claude Code desktop; ⌥⌘1–4 are the inspector's four views (report 5.4).
    { id: "diff-drawer", group: "Git and brain", label: "Review changes", menuTitle: "Review Changes", menu: "view", section: 2, shortcut: cmd("KeyD", { shift: true }), aliases: [cmd("Digit1", { alt: true })], run: () => actions().openInspector("changes") },

    ...(s.touch
      ? []
      : [
          // ⌃⌘S is the Mac convention; ⌘B is what code editors use.
          { id: "toggle-sidebar", group: "View", label: s.sidebarCollapsed ? "Show sidebar" : "Hide sidebar", menuTitle: s.sidebarCollapsed ? "Show Sidebar" : "Hide Sidebar", menu: "view", section: 1, shortcut: cmd("KeyS", { ctrl: true }), aliases: [cmd("KeyB")], run: () => actions().toggleSidebar() } satisfies AppCommand
        ]),
    { id: "toggle-inspector", hideToolbarButton: !!(s.macInbox && s.draftMovable && !s.inspectorOpen), group: "View", label: s.inspectorOpen ? "Hide inspector" : "Show inspector", menuTitle: s.inspectorOpen ? "Hide Inspector" : "Show Inspector", menu: "view", section: 1, shortcut: cmd("KeyI", { alt: true }), run: (via) => actions().toggleInspector(via) },
    { id: "open-outputs", group: "View", label: "Show files", menuTitle: "Files", menu: "view", section: 2, shortcut: cmd("Digit2", { alt: true }), run: () => actions().openInspector("files") },
    { id: "open-context", group: "View", label: "Show context", menuTitle: "Context", menu: "view", section: 2, shortcut: cmd("Digit3", { alt: true }), run: () => actions().openInspector("context") },
    { id: "open-health", group: "View", label: "Show health", menuTitle: "Health", menu: "view", section: 2, shortcut: cmd("Digit4", { alt: true }), run: () => actions().openInspector("health") },
    ...(s.usage
      ? [{ id: "usage", group: "View", label: "Usage and limits", hint: "5-hour and weekly windows, all accounts", menuTitle: "Usage and Limits", menu: "view", section: 2, run: () => actions().openUsage?.() } satisfies AppCommand]
      : []),
    // ⌃O, as in Claude Code desktop. Not ⌘O: that is Open in Mac apps.
    ...((s.hasThread ?? s.inThread)
      ? [{ id: "transcript-detail", group: "View", label: s.calmUi ? "Transcript density" : "Change transcript detail", menuTitle: s.calmUi ? "Transcript Density" : "Change Transcript Detail", menu: "view", section: 2, shortcut: { code: "KeyO", ctrl: true }, run: () => actions().cycleDensity() } satisfies AppCommand]
      : []),

    { id: "toggle-theme", group: "Preferences", label: s.theme === "dark" ? "Light appearance" : "Dark appearance", menuTitle: s.theme === "dark" ? "Use Light Appearance" : "Use Dark Appearance", menu: "view", section: 3, run: () => actions().toggleTheme() },
    ...(s.calmSwitchable
      ? [{ id: "toggle-calm-ui", group: "Preferences", label: "Toggle Calm UI", hint: s.calmUi ? "On · Return to the original layout" : "Off · Use the calm layout", menuTitle: s.calmUi ? "Turn Calm UI Off" : "Turn Calm UI On", menu: "view", section: 3, advanced: true, run: () => actions().toggleCalmUi() } satisfies AppCommand]
      : []),
    { id: "toggle-sound", group: "Preferences", label: s.soundEnabled ? "Turn sounds off" : "Turn sounds on", hint: "Sent, needs you, done", menuTitle: s.soundEnabled ? "Turn Sounds Off" : "Turn Sounds On", menu: "view", section: 3, run: () => actions().toggleSound() },
    ...(s.mascotLab
      ? [{ id: "mascot-lab", group: "Preferences", label: "Open Mascot Lab", hint: "Pixel rig & motion", menu: "view", section: 3, advanced: true, run: () => actions().openMascotLab() } satisfies AppCommand]
      : [])
  ];
  return list;
}

/** What the palette lists, in its order. */
export function paletteCommands(commands: readonly AppCommand[]): AppCommand[] {
  return commands
    .filter((c) => !c.menuOnly)
    .sort((a, b) => PALETTE_GROUPS.indexOf(a.group) - PALETTE_GROUPS.indexOf(b.group));
}

type KeyLike = Pick<KeyboardEvent, "code" | "altKey" | "metaKey" | "ctrlKey" | "shiftKey">;

export function matchesShortcut(s: Shortcut, e: KeyLike): boolean {
  if (e.code !== s.code || e.altKey !== Boolean(s.alt) || e.shiftKey !== Boolean(s.shift)) return false;
  if (s.cmd && s.ctrl) return e.metaKey && e.ctrlKey;
  if (s.ctrl) return e.ctrlKey && !e.metaKey;
  // ⌃ stands in for ⌘ off a Mac.
  return s.cmd ? e.metaKey !== e.ctrlKey : !e.metaKey && !e.ctrlKey;
}

export function commandForKey(commands: readonly AppCommand[], e: KeyLike): AppCommand | null {
  return commands.find((c) => [c.shortcut, ...(c.aliases ?? [])].some((s) => s && matchesShortcut(s, e))) ?? null;
}

/**
 * The commands whose keys the page handles. The Mac menu bar owns every ⌘ shortcut, but never
 * gets one without ⌘: with the caret in a field macOS text editing takes it first (⌃O is
 * "open line"), so the page keeps those and stops the event before the menu sees it.
 */
export function pageKeyCommands(commands: readonly AppCommand[], nativeMenus: boolean): readonly AppCommand[] {
  return nativeMenus ? commands.filter((c) => c.shortcut && !c.shortcut.cmd) : commands;
}

/** The unshifted character a key code types: what AppKit wants as a key equivalent. */
export function shortcutKey(s: Shortcut): string {
  return s.code.replace(/^(Key|Digit)/, "").toLowerCase();
}

/** ⌃⌥⇧⌘ in Apple's order, then the key. */
export function formatShortcut(s: Shortcut): string {
  return `${s.ctrl ? "⌃" : ""}${s.alt ? "⌥" : ""}${s.shift ? "⇧" : ""}${s.cmd ? "⌘" : ""}${shortcutKey(s).toUpperCase()}`;
}
