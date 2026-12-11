/**
 * The iPhone app's native composer (ADR 0048 F4, report 5.6 and section 6).
 *
 * Inside the Luka Hub iPhone app the message field is a native bar above the keyboard:
 * ＋, the text field, mic and send. The page keeps every rule (queue, steer, stop, drafts,
 * Tidy up, voice notes) and the bar is a remote control for them:
 *
 *   page → app   `lukaApp` `{cmd: "composer", state}`       what the bar shows
 *                `lukaApp` `{cmd: "composerText", key, text, focus}`  the page changed the text
 *   app → page   `window.__lukaComposer(message)`            text typed, send, stop, mic, a menu pick
 *
 * The app says it has the bar by setting `window.__lukaNativeComposer` before the page loads,
 * so an older app keeps the web composer, and the bar stays hidden until the page's first
 * `composer` message, so an older hub keeps it too. The app also sets `--composer-h` on
 * `<html>`: the space the page leaves at the bottom of the thread for the bar.
 */

import type { AccountSnapshot, EffortLevel, ThreadMode } from "../types.ts";

export type NativeVoicePhase = "off" | "idle" | "starting" | "recording" | "transcribing";

/** One row of the ＋ menu. `children` makes a submenu; `section` starts a new group. */
export interface NativeMenuItem {
  id: string;
  title: string;
  subtitle?: string;
  /** SF Symbol name. */
  symbol?: string;
  checked?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  section?: boolean;
  children?: NativeMenuItem[];
}

export interface NativeComposerState {
  /** False while the page has no composer on screen, or something web covers it. */
  visible: boolean;
  /** The draft this text belongs to (the thread id, or the new-thread key). */
  key: string;
  placeholder: string;
  /** A run is working in this thread: Return queues, the empty send button stops. */
  running: boolean;
  canStop: boolean;
  stopping: boolean;
  sending: boolean;
  /** False while the thread's history is still loading. */
  canSend: boolean;
  voice: NativeVoicePhase;
  voiceElapsed: number;
  menu: NativeMenuItem[];
}

export type NativeComposerMessage =
  | { type: "text"; key: string; text: string }
  | { type: "submit"; key: string; text: string; steer?: boolean }
  | { type: "stop" }
  | { type: "mic" }
  | { type: "micPrepare" }
  | { type: "menu"; id: string }
  | { type: "focus"; focused: boolean };

interface MessageHandler {
  postMessage: (message: unknown) => unknown;
}

type ComposerWindow = Window & {
  __lukaNativeComposer?: boolean | number;
  __lukaComposer?: (message: NativeComposerMessage) => void;
  webkit?: { messageHandlers?: Record<string, MessageHandler | undefined> };
};

function composerWindow(win?: Window): ComposerWindow | undefined {
  return (win ?? (typeof window === "undefined" ? undefined : window)) as ComposerWindow | undefined;
}

/** The app's bridge, when this page runs in an iPhone app that has the native bar. */
export function nativeComposerBridge(win?: Window): MessageHandler | null {
  const w = composerWindow(win);
  if (!w?.__lukaNativeComposer) return null;
  return w.webkit?.messageHandlers?.lukaApp ?? null;
}

export function hasNativeComposer(win?: Window): boolean {
  return nativeComposerBridge(win) !== null;
}

function post(message: Record<string, unknown>, win?: Window): void {
  try {
    void nativeComposerBridge(win)?.postMessage(message);
  } catch {
    // The bar is a remote control: a failed message must never break the page.
  }
}

export function postNativeComposerState(state: NativeComposerState, win?: Window): void {
  post({ cmd: "composer", state }, win);
}

export function postNativeComposerText(key: string, text: string, focus = false, win?: Window): void {
  post({ cmd: "composerText", key, text, focus }, win);
}

/** Puts the caret in the native field (after "Edit" on a queued chip, for example). */
export function focusNativeComposer(win?: Window): void {
  post({ cmd: "composerFocus" }, win);
}

/** Registers the page's handler for what the bar sends. Returns the cleanup. */
export function onNativeComposerMessage(handler: (message: NativeComposerMessage) => void, win?: Window): () => void {
  const w = composerWindow(win);
  if (!w) return () => undefined;
  w.__lukaComposer = handler;
  return () => {
    if (w.__lukaComposer === handler) delete w.__lukaComposer;
  };
}

/**
 * Which side wrote the text last. The bar sends every keystroke; the page must not send
 * those back (a late echo would overwrite newer typing), only its own changes: a cleared
 * field after send, a tidied prompt, a transcript, another thread's draft.
 */
export function createTextOrigin() {
  let key: string | null = null;
  let fromBar: string | null = null;
  return {
    /** The bar typed `text` for `k`. */
    typed(k: string, text: string) {
      key = k;
      fromBar = text;
    },
    /** True when the page should send `text` for `k` to the bar. */
    shouldSend(k: string, text: string): boolean {
      if (k === key && text === fromBar) return false;
      key = k;
      fromBar = text;
      return true;
    }
  };
}

const EFFORT_TITLE: Record<EffortLevel, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max"
};

export interface ComposerMenuInput {
  agents: Array<{ id: string; name: string; available: boolean }>;
  selectedAgent: string;
  /** The selected agent's subscription account, when it has one. */
  account: AccountSnapshot | null;
  mode: ThreadMode;
  /** Hub policy: every thread edits, so there is no Ask/Edit choice. */
  alwaysEdit: boolean;
  /** Global Brain and Scratch stay in Ask. */
  editLocked: boolean;
  running: boolean;
  canStop: boolean;
  hasText: boolean;
  tidyWorking: boolean;
  /** Saved or untranscribed voice notes exist. */
  hasRecordings: boolean;
  /** Context used, 0–1, or null when unknown. */
  contextFraction: number | null;
}

/**
 * The ＋ menu: model, thinking, agent and mode (Luka's choice, 2026-12-11), then what the
 * web composer's small buttons did. "New line" is added by the app itself, first.
 */
export function buildComposerMenu(i: ComposerMenuInput): NativeMenuItem[] {
  const items: NativeMenuItem[] = [];

  if (i.running) {
    if (i.hasText) items.push({ id: "steer", title: "Stop and send now", symbol: "arrow.up.circle" });
    items.push({ id: "stop", title: "Stop the run", symbol: "stop.circle", destructive: true, disabled: !i.canStop });
  }

  const account = i.account;
  if (account && account.models.length > 0) {
    const current = account.models.find((m) => m.id === account.selection.model);
    items.push({
      id: "model",
      title: "Model",
      subtitle: current?.label ?? (account.selection.model || "Default"),
      symbol: "cpu",
      section: items.length > 0,
      children: account.models.map((m) => ({
        id: `model:${m.id}`,
        title: m.label,
        subtitle: account.cliDefault?.model === m.id ? "Default" : undefined,
        checked: m.id === account.selection.model
      }))
    });
    const efforts = current?.efforts ?? [];
    if (efforts.length > 0) {
      const effort = account.selection.effort;
      items.push({
        id: "effort",
        title: "Thinking",
        subtitle: effort ? EFFORT_TITLE[effort] : "Auto",
        symbol: "brain",
        children: efforts.map((level) => ({
          id: `effort:${level}`,
          title: EFFORT_TITLE[level],
          subtitle: current?.defaultEffort === level ? "Default" : undefined,
          checked: level === effort
        }))
      });
    }
  }

  if (i.agents.length > 1) {
    const selected = i.agents.find((a) => a.id === i.selectedAgent);
    items.push({
      id: "agent",
      title: "Agent",
      subtitle: selected?.name,
      symbol: "person.crop.circle",
      section: items.length > 0 && !account,
      children: i.agents.map((a) => ({
        id: `agent:${a.id}`,
        title: a.name,
        subtitle: a.available ? undefined : "Unavailable",
        checked: a.id === i.selectedAgent
      }))
    });
  }

  if (!i.alwaysEdit) {
    items.push({
      id: "mode",
      title: "Mode",
      subtitle: i.mode === "edit" ? "Edit" : "Ask",
      symbol: "pencil.and.outline",
      children: [
        { id: "mode:ask", title: "Ask", subtitle: "Reads and answers", checked: i.mode !== "edit" },
        {
          id: "mode:edit",
          title: "Edit",
          subtitle: i.editLocked ? "Only in a repo project" : "Changes files in a worktree",
          checked: i.mode === "edit",
          disabled: i.editLocked
        }
      ]
    });
  }

  items.push({
    id: "tidy",
    title: i.tidyWorking ? "Tidying up…" : "Tidy up this prompt",
    symbol: "sparkles",
    section: true,
    disabled: !i.hasText || i.tidyWorking
  });
  items.push({ id: "copy", title: "Copy message", symbol: "doc.on.doc", disabled: !i.hasText });
  if (i.hasRecordings) items.push({ id: "recordings", title: "Recent recordings", symbol: "waveform" });

  if (i.contextFraction !== null) {
    items.push({
      id: "compact",
      title: "Compact session",
      subtitle: `Context ${Math.round(Math.min(1, Math.max(0, i.contextFraction)) * 100)}%`,
      symbol: "arrow.down.right.and.arrow.up.left",
      section: true,
      disabled: i.running
    });
  }
  items.push({ id: "actions", title: "Actions and review chains", symbol: "command", section: i.contextFraction === null });
  return items;
}
