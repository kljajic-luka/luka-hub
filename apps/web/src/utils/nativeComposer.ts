/**
 * The iPhone app's native composer (ADR 0048 F4, report 5.6 and section 6).
 *
 * Inside the Luka Hub iPhone app the message field is a native bar above the keyboard:
 * ＋, the text field, mic and send. The page keeps every rule (queue, steer, stop, drafts,
 * Tidy up, voice notes) and the bar is a remote control for them:
 *
 *   page → app   `lukaApp` `{cmd: "composer", state}`       what the bar shows
 *                `lukaApp` `{cmd: "composerText", key, text, focus}`  the page changed the text
 *                `lukaApp` `{cmd: "composerTidy", key, phase, text, settled}`  Tidy up streams (version 2)
 *                `lukaApp` `{cmd: "composerHold"}`           this tap must not take the keyboard away
 *                `lukaApp` `{cmd: "composerBlur"}`           the keyboard goes (an answer in the bar was cancelled)
 *   app → page   `window.__lukaComposer(message)`            text typed, send, stop, mic, a menu pick
 *
 * The app says it has the bar by setting `window.__lukaNativeComposer` before the page loads,
 * so an older app keeps the web composer, and the bar stays hidden until the page's first
 * `composer` message, so an older hub keeps it too. The app also sets `--composer-h` on
 * `<html>`: the space the page leaves at the bottom of the thread for the bar.
 *
 * `window.__lukaNativeComposer` is the bar's version. 2: it can show Tidy up's words as they
 * stream (ADR 0061). An older app gets the tidied text whole, through `composerText`.
 * 3: ＋ opens Photos, Camera and Files itself (`composerAttach`) and the field pastes pictures
 * (iPhone audit F56 A, F61 A). The files come back as `attachFiles` with a `luka-pick://` address
 * for each, read once with `fetch`; the page's own checks run before anything uploads. An older
 * app keeps the page's file inputs.
 */

import type { AccountSnapshot, EffortLevel, ThreadMode } from "../types.ts";
import { ENGINE_CANNOT_TAKE_FILES_SHORT } from "./attachmentReview.ts";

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
  /** VoiceOver's name for the field when it is not "Message" (a card's answer). An older app ignores it. */
  label?: string;
  /** A run is working in this thread: Return queues, the empty send button stops. */
  running: boolean;
  canStop: boolean;
  stopping: boolean;
  sending: boolean;
  /** False while the thread's history is still loading or this engine cannot take the attached files. */
  canSend: boolean;
  /** Optional VoiceOver hint explaining why Send is disabled (ignored by older apps). */
  sendHint?: string;
  /** Files wait in the strip: Return and the send button work without words. An older app ignores it. */
  hasAttachments: boolean;
  voice: NativeVoicePhase;
  voiceElapsed: number;
  menu: NativeMenuItem[];
  /** Opt-in 12b, independent of v3 file pickers. Absent in the legacy layout. */
  editor?: { session: string; home: boolean; micReason?: string };
}

export type NativePickerSource = "photos" | "camera" | "files";
export type NativeAttachmentSource = NativePickerSource | "paste" | "drop";

export interface NativeAttachedFilePayload {
  filename: string;
  mimeType?: string;
  sizeBytes?: number;
  dataBase64?: string;
  /** Version 3: where the page reads the bytes once (`luka-pick://file/<id>`). */
  url?: string;
  attachmentId?: string;
  uploadId?: string;
}

interface Stamp {
  session: string;
  revision: number;
  pageRevision: number;
}

export type NativeComposerMessage = Partial<Stamp> & { key?: string } & (
  | { type: "text"; key: string; text: string }
  | { type: "submit"; key: string; text: string; steer?: boolean; request?: number }
  | { type: "stop" }
  | { type: "mic" }
  | { type: "micPrepare" }
  | { type: "menu"; id: string }
  | { type: "focus"; focused: boolean }
  | {
      type: "attachFiles";
      key: string;
      source: NativeAttachmentSource;
      files: NativeAttachedFilePayload[];
      accompanyingText?: string | null;
      /** One pick, one answer: a repeated id is dropped. */
      pickId?: string;
      /** Picked but not delivered (over the limit, or unreadable on the phone): said once. */
      dropped?: number;
    }
  | {
      type: "attachUnavailable";
      key: string;
      source: NativeAttachmentSource;
      reason: "cancelled" | "denied" | "missing_bytes" | "unavailable";
      detail?: string;
    });

interface MessageHandler {
  postMessage: (message: unknown) => unknown;
}

type ComposerWindow = Window & {
  __lukaNativeComposer?: boolean | number;
  __lukaCalmComposer?: number;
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
  const bridge = w.webkit?.messageHandlers?.lukaApp;
  return typeof bridge?.postMessage === "function" ? bridge : null;
}

export function hasNativeComposer(win?: Window): boolean {
  return nativeComposerBridge(win) !== null;
}

export function hasCalmComposer(win?: Window): boolean {
  return nativeComposerStreamsTidy(win) && composerWindow(win)?.__lukaCalmComposer === 1;
}

// Never enable attachment pickers by incrementing the editor's version. A bridge may
// carry the new editor protocol but still need the page's Photos/Camera/Files inputs.
let nextSession = 0;
export function composerSession(key: string) {
  const id = String(++nextSession);
  let revision = 0;
  let pageRevision = 0;
  let request = 0;
  return {
    id,
    receive(message: NativeComposerMessage) {
      if (message.session !== id || message.key !== key || !Number.isSafeInteger(message.revision)) return false;
      const incoming = message.revision!;
      if (message.type === "text") {
        // A key pressed while a page write was crossing the bridge wins over that write.
        if (incoming <= revision) return false;
        revision = incoming;
        return true;
      }
      if (message.pageRevision !== pageRevision || incoming < revision) return false;
      if (message.type === "submit") {
        if (!Number.isSafeInteger(message.request) || message.request! <= request) return false;
        request = message.request!;
        revision = incoming;
      }
      return true;
    },
    write(): Stamp { return { session: id, revision, pageRevision: ++pageRevision }; }
  };
}

/** F21: engine, project, model and thinking are on the edge. Keep the legacy menu intact. */
export function phoneWritingMenu(rows: NativeMenuItem[]): NativeMenuItem[] {
  const attachments = rows.filter(m => m.id.startsWith("attach:"));
  return [
    ...attachments.map(m => ({ ...m, section: false })),
    { id: "newline", title: "New line", symbol: "return", section: attachments.length > 0 },
    ...rows.filter(m => ["tidy", "copy", "recordings"].includes(m.id)).map(m => ({ ...m, section: false })),
    ...rows.filter(m => ["steer", "stop"].includes(m.id)).map((m, index) => ({ ...m, section: index === 0 })),
    ...rows.filter(m => ["compact", "actions"].includes(m.id))
  ];
}

export function settleNativeSubmit(message: Extract<NativeComposerMessage, { type: "submit" }>) {
  const { key, session, revision, request } = message;
  if (session) post({ cmd: "composerSettled", key, session, revision, request });
}

/** A send is not accepted just because the optimistic bubble or an empty editor appeared. */
export function nativeSendReceipt(message: Extract<NativeComposerMessage, { type: "submit" }>) {
  const { key, session, revision, request } = message;
  let accepted = false;
  return (target: string) => {
    if (!session || accepted) return;
    accepted = true;
    post({ cmd: "composerAccepted", key, session, revision, request, target });
  };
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

export function postNativeComposerText(key: string, text: string, focus = false, win?: Window, stamp?: Stamp): void {
  post({ cmd: "composerText", key, text, focus, ...stamp }, win);
}

/** How often the streaming words reach the native field: about 12 times a second. */
export const NATIVE_TIDY_INTERVAL_MS = 80;

/** The bar can show Tidy up's words while they stream. Otherwise the text lands whole. */
export function nativeComposerStreamsTidy(win?: Window): boolean {
  return nativeComposerBridge(win) !== null && Number(composerWindow(win)?.__lukaNativeComposer) >= 2;
}

/** The bar handles native Photos, Camera, and Files pickers (version 3). */
export function nativeComposerSupportsAttachments(win?: Window): boolean {
  return nativeComposerBridge(win) !== null && Number(composerWindow(win)?.__lukaNativeComposer) >= 3;
}

/** Requests the native bar to present Photos, Camera, or Files; returns false if v3 bridge is absent. */
export function postNativeAttachmentPicker(
  source: NativePickerSource,
  key: string,
  win?: Window,
  limit?: number
): boolean {
  if (!nativeComposerSupportsAttachments(win)) return false;
  post({ cmd: "composerAttach", source, key, ...(limit === undefined ? {} : { limit }) }, win);
  return true;
}

/** Only the app's own pick store: never another scheme, host or path shape. */
export const NATIVE_PICK_URL = /^luka-pick:\/\/file\/[0-9a-f-]{36}$/;

export type NativeTidyMessage =
  /** The field dims and stops taking input. Its own text stays the draft. */
  | { phase: "start"; key: string }
  /** What the field shows: `settled` UTF-16 units in full colour, the rest dimmed. */
  | { phase: "text"; key: string; text: string; settled: number }
  /** The field takes input again and holds `text`; null leaves the draft as it was. */
  | { phase: "end"; key: string; text: string | null }
  /** The frame row closed: the bar, which held its height since the press, sizes to its text again. */
  | { phase: "release"; key: string };

export function postNativeComposerTidy(message: NativeTidyMessage, win?: Window, stamp?: Partial<Stamp>): void {
  post({ cmd: "composerTidy", ...message, ...stamp }, win);
}

/**
 * Hands a stream to the native field in batches: at most one message per interval, the first
 * words at once. Returns a stop.
 */
export function pumpTidyToNative(
  stream: { get(): { settled: string; pending: string; cleaned: string }; subscribe(listener: () => void): () => void },
  send: (text: string, settled: number) => void,
  intervalMs = NATIVE_TIDY_INTERVAL_MS
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = "";
  const flush = () => {
    timer = null;
    const snap = stream.get();
    if (!snap.cleaned || snap.cleaned === last) return;
    last = snap.cleaned;
    send(snap.settled + snap.pending, snap.settled.length);
    timer = setTimeout(flush, intervalMs);
  };
  const off = stream.subscribe(() => {
    if (!timer) flush();
  });
  // Back in a thread whose tidy is under way: the words so far, at once.
  flush();
  return () => {
    off();
    if (timer) clearTimeout(timer);
  };
}

/** Puts the caret in the native field (after "Edit" on a queued chip, for example). */
export function focusNativeComposer(win?: Window): void {
  post({ cmd: "composerFocus" }, win);
}

/** Takes the keyboard away from the native field. An older app ignores it. */
export function blurNativeComposer(win?: Window): void {
  post({ cmd: "composerBlur" }, win);
}

/**
 * Keeps the keyboard up for the tap that is landing now. A tap in the page normally takes the
 * focus from the native field; the buttons that only change its text (Cancel, Undo, Restore)
 * call this at touch-down, so he can go on typing.
 */
export function holdNativeKeyboard(win?: Window): void {
  post({ cmd: "composerHold" }, win);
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

/** Far more keystrokes than a page can fall behind before it renders again. */
const MAX_PENDING_KEYSTROKES = 4096;

/**
 * Which side wrote the text last. The bar sends every keystroke; the page must not send
 * those back (a late echo would overwrite newer typing), only its own changes: a cleared
 * field after send, a tidied prompt, a transcript, another thread's draft.
 */
export function createTextOrigin() {
  let key: string | null = null;
  let fromBar: string | null = null;
  /**
   * Keystrokes the page has not reported back yet. React runs its text effect after a render,
   * and the next keystrokes can arrive first: the effect then holds an older text than the bar,
   * and sending that would take the newest letters out of the field. A busy page (a heavy file,
   * a long thread) can fall many keys behind, so every keystroke since the page last caught up
   * counts (F55: with only the last 16 kept, "Where d" went back to the bar and was sent).
   */
  let pending: Array<{ key: string; text: string }> = [];
  return {
    /** The bar typed `text` for `k`. */
    typed(k: string, text: string) {
      key = k;
      fromBar = text;
      pending.push({ key: k, text });
      // Only a bound on memory: the page catches up on its next render and empties this.
      if (pending.length > MAX_PENDING_KEYSTROKES) pending.splice(0, pending.length - MAX_PENDING_KEYSTROKES);
    },
    /** True when the page should send `text` for `k` to the bar. */
    shouldSend(k: string, text: string): boolean {
      if (k === key && text === fromBar) {
        pending = [];
        return false;
      }
      const older = pending.findIndex((p) => p.key === k && p.text === text);
      if (older >= 0) {
        pending = pending.slice(older + 1);
        return false;
      }
      pending = [];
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
  hasFiles?: boolean;
  tidyWorking: boolean;
  /** Saved or untranscribed voice notes exist. */
  hasRecordings: boolean;
  /** Context used, 0–1, or null when unknown. */
  contextFraction: number | null;
  /** Test-only flag enabling attachment picker items in the native ＋ menu. */
  attachmentsEnabled?: boolean;
  /** The bar holds a card's typed answer (ADR 0073 F72 A): nothing to attach, pick or tidy. */
  answering?: boolean;
}

/**
 * The ＋ menu: model, thinking, agent and mode (Luka's choice, 2026-12-11), then what the
 * web composer's small buttons did. "New line" is added by the app itself, first.
 */
/** Stop is independent of the current words; stopping a run must never cost the draft. */
export function runningComposerActions(running: boolean, canStop: boolean, hasDraft: boolean): NativeMenuItem[] {
  if (!running) return [];
  return [
    ...(hasDraft ? [{ id: "steer", title: "Stop and send now", symbol: "arrow.up.circle" }] : []),
    { id: "stop", title: "Stop the run", symbol: "stop.circle", destructive: true, disabled: !canStop }
  ];
}

export function buildComposerMenu(i: ComposerMenuInput): NativeMenuItem[] {
  if (i.answering) return [];
  const items = runningComposerActions(i.running, i.canStop, i.hasText || Boolean(i.hasFiles));

  if (i.attachmentsEnabled) {
    items.push(
      { id: "attach:photos", title: "Photos", symbol: "photo.on.rectangle", section: items.length > 0 },
      { id: "attach:camera", title: "Camera", symbol: "camera" },
      { id: "attach:files", title: "Files", symbol: "folder" }
    );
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
        subtitle:
          i.hasFiles && a.id === "grok"
            ? a.available
              ? ENGINE_CANNOT_TAKE_FILES_SHORT
              : `Unavailable · ${ENGINE_CANNOT_TAKE_FILES_SHORT.toLowerCase()}`
            : a.available
              ? undefined
              : "Unavailable",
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
      section: Boolean(i.attachmentsEnabled) && items.length > 0 && !(account && account.models.length > 0) && i.agents.length <= 1,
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
