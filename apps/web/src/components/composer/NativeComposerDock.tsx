import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  buildComposerMenu,
  createTextOrigin,
  composerSession,
  phoneWritingMenu,
  nativeSendReceipt,
  settleNativeSubmit,
  nativeComposerStreamsTidy,
  onNativeComposerMessage,
  postNativeComposerState,
  postNativeComposerText,
  postNativeComposerTidy,
  pumpTidyToNative,
  type ComposerMenuInput,
  type NativeAttachedFilePayload,
  type NativeAttachmentSource,
  type NativeComposerMessage,
  type NativeComposerState,
  type NativeVoicePhase
} from "../../utils/nativeComposer.ts";
import { reduceMotion } from "../../utils/a11yFlags.ts";
import type { TidyStream } from "../../utils/promptTidy.ts";
import { VoiceButton, type VoiceRemoteApi, type VoiceRemoteState } from "../VoiceButton.tsx";

/**
 * Where the web composer sits, inside the iPhone app (ADR 0048 F4). It leaves `--composer-h`
 * of room for the native bar, tells the bar what to show, and turns what the bar sends into
 * the same calls the web form makes. The voice recorder stays mounted here, out of sight:
 * the native mic drives it.
 */
export interface NativeComposerDockProps {
  draftKey: string;
  editor?: { home: boolean; target: string };
  text: string;
  placeholder: string;
  /** The field's spoken name when it is not the message (a card's answer). */
  label?: string;
  running: boolean;
  canStop: boolean;
  stopping: boolean;
  sending: boolean;
  canSend: boolean;
  /** VoiceOver hint explaining why Send is disabled (F62). */
  disabledReason?: string;
  /** Files alone can be sent (ADR 0064). */
  hasAttachments: boolean;
  /** The mic stays off: the bar holds a card's answer, and a transcript belongs to the draft. */
  voiceOff?: boolean;
  menu: Omit<ComposerMenuInput, "hasText" | "hasRecordings" | "running" | "canStop">;
  /** Tidy up's words while they stream (ADR 0061); null otherwise. */
  tidyStream: TidyStream | null;
  /** Tidy up's row is open for this draft: the bar holds its height until it closes. */
  tidyOpen: boolean;
  /** The bar typed: same as the web field's change. */
  onText: (text: string) => void;
  /** Return or the send button. `steer` stops the run and sends now. */
  onSubmit: (opts: { steer: boolean; accepted?: (target: string) => void }) => Promise<void>;
  onStop: () => void;
  /** A ＋ menu pick the dock doesn't handle itself (model, mode, agent, tidy, …). */
  onMenu: (id: string) => void;
  onTyping?: () => void;
  onNativeAttachFiles?: (payload: {
    key: string;
    source: NativeAttachmentSource;
    files: NativeAttachedFilePayload[];
    accompanyingText?: string | null;
  }) => void;
  onNativeAttachUnavailable?: (payload: {
    key: string;
    source: NativeAttachmentSource;
    reason: "cancelled" | "denied" | "missing_bytes" | "unavailable";
    detail?: string;
  }) => void;
  voice: {
    onTranscript: (text: string) => void;
    onError: (message: string) => void;
    onBusyChange?: (busy: boolean) => void;
    workspaceId?: string;
    threadId?: string | null;
  };
}

/**
 * Whether something web (a drawer, a dialog, a menu) sits over the bar's place. `null` when
 * the page can't tell right now: mid-resize (the keyboard is moving the web view) the bar's
 * place can be outside the viewport for a frame, and that must not hide the bar.
 */
export function isCovered(el: HTMLElement, doc: Document = document): boolean | null {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;
  const y = r.top + Math.min(r.height / 2, 24);
  // Two points, clear of the middle where a toast may pass.
  for (const x of [r.left + r.width * 0.12, r.right - r.width * 0.12]) {
    const top = doc.elementFromPoint(x, y);
    if (!top) return null;
    if (!(top === el || el.contains(top))) return true;
  }
  return false;
}

export function NativeComposerDock(props: NativeComposerDockProps) {
  const { draftKey, text, placeholder, running, canStop, stopping, sending, canSend, disabledReason, hasAttachments, menu, voice, tidyStream, tidyOpen } = props;
  const spaceRef = useRef<HTMLDivElement | null>(null);
  const handlers = useRef(props);
  handlers.current = props;

  const [covered, setCovered] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceRemoteState>({ phase: "idle", elapsed: 0, usable: false, hasSaved: false });
  const voiceApi = useRef<VoiceRemoteApi | null>(null);
  // Leaving and returning to the same thread is a different visit. Engine changes
  // also invalidate a previously presented menu or Submit, but never stored drafts.
  const target = props.editor?.target;
  const session = useMemo(() => target ? composerSession(draftKey) : undefined, [draftKey, target]);
  const current = useRef(session);
  current.current = session;
  const origin = useMemo(() => createTextOrigin(), [session]);
  const activeOrigin = useRef(origin);
  activeOrigin.current = origin;

  const remote = useCallback((state: VoiceRemoteState, api: VoiceRemoteApi) => {
    voiceApi.current = api;
    setVoiceState((prev) =>
      prev.phase === state.phase && prev.elapsed === state.elapsed && prev.usable === state.usable && prev.hasSaved === state.hasSaved && prev.reason === state.reason
        ? prev
        : state
    );
  }, []);

  // Web overlays are portals on <body>: watch for them, and look again once they settle.
  useEffect(() => {
    const el = spaceRef.current;
    if (!el) return;
    let frame = 0;
    let seen = 0;
    const check = () => {
      frame = 0;
      const now = isCovered(el);
      if (now === null) return;
      if (!now) {
        seen = 0;
        setCovered(false);
        return;
      }
      // Covered on two frames in a row: one odd frame while the layout settles doesn't count.
      seen += 1;
      if (seen >= 2) setCovered(true);
      else frame = window.requestAnimationFrame(check);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(check);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, attributes: true, attributeFilter: ["style", "class"] });
    const timer = window.setInterval(schedule, 400);
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  const hasText = Boolean(text.trim());
  const voicePhase: NativeVoicePhase = props.voiceOff ? "off" : voiceState.usable || voiceState.phase !== "idle" ? voiceState.phase : "off";
  const state = useMemo<NativeComposerState>(
    () => ({
      visible: !covered,
      key: draftKey,
      placeholder,
      ...(props.label ? { label: props.label } : {}),
      running,
      canStop,
      stopping,
      sending,
      canSend,
      ...(!canSend && disabledReason ? { sendHint: disabledReason } : {}),
      hasAttachments,
      voice: voicePhase,
      voiceElapsed: Math.floor(voiceState.elapsed),
      editor: session && { session: session.id, home: Boolean(props.editor?.home), micReason: voiceState.reason },
      menu: (session ? phoneWritingMenu : (rows: NativeComposerState["menu"]) => rows)(
        buildComposerMenu({ ...menu, running, canStop, hasText, hasFiles: hasAttachments, hasRecordings: voiceState.hasSaved })
      )
    }),
    [session, props.editor?.home, voiceState.reason, covered, draftKey, placeholder, props.label, running, canStop, stopping, sending, canSend, disabledReason, hasAttachments, voicePhase, voiceState.elapsed, voiceState.hasSaved, menu, hasText]
  );

  // Send only what changed: the menu is rebuilt on every render of the app.
  const lastSent = useRef("");
  useEffect(() => {
    const json = JSON.stringify(state);
    if (json === lastSent.current) return;
    lastSent.current = json;
    postNativeComposerState(state);
  }, [state]);

  // The page's own text changes (cleared after send, a tidied prompt, a transcript, another
  // thread's draft) go to the bar; what the bar typed is never sent back.
  useEffect(() => {
    if (origin.shouldSend(draftKey, text)) postNativeComposerText(draftKey, text, false, undefined, session?.write());
  }, [origin, draftKey, text, session]);

  // Tidy up's words go to the native field in batches while they stream. React runs this
  // cleanup before the text effect above, with the text of the same commit: the field gets its
  // final words and its caret back in one message, never his old text in between. The start
  // runs after it, so the field already holds this draft.
  useEffect(() => {
    if (!tidyStream || !nativeComposerStreamsTidy()) return;
    const key = draftKey;
    const scope = session && { session: session.id };
    postNativeComposerTidy({ phase: "start", key }, undefined, scope);
    const stop = reduceMotion() ? () => undefined : pumpTidyToNative(tidyStream, (shown, settled) => postNativeComposerTidy({ phase: "text", key, text: shown, settled }, undefined, scope));
    return () => {
      stop();
      const now = handlers.current;
      const changed = now.draftKey === key && origin.shouldSend(key, now.text);
      postNativeComposerTidy({ phase: "end", key, text: changed ? now.text : null }, undefined, changed ? session?.write() : scope);
    };
  }, [origin, tidyStream, draftKey, session]);

  // The bar held its height from the press; when the row closes it may size to its text again.
  // After the effect above, so a cancelled stream ends first.
  useEffect(() => {
    if (!tidyOpen || !nativeComposerStreamsTidy()) return;
    const key = draftKey;
    return () => postNativeComposerTidy({ phase: "release", key }, undefined, session && { session: session.id });
  }, [tidyOpen, draftKey, session]);

  useEffect(() => {
    const off = onNativeComposerMessage((message: NativeComposerMessage) => {
      const h = handlers.current;
      const live = current.current;
      if (live ? !live.receive(message) : message.session !== undefined) {
        if (message.type === "submit") settleNativeSubmit(message);
        return;
      }
      switch (message.type) {
        case "text":
          if (message.key !== h.draftKey) return;
          activeOrigin.current.typed(message.key, message.text);
          h.onText(message.text);
          return;
        case "submit":
          if (message.key !== h.draftKey) return;
          // The send reads the text from the app's state: make sure it is the bar's text first.
          activeOrigin.current.typed(message.key, message.text);
          flushSync(() => h.onText(message.text));
          if (current.current !== live || handlers.current.draftKey !== message.key) return;
          void handlers.current.onSubmit({
            steer: Boolean(message.steer),
            accepted: live ? nativeSendReceipt(message) : undefined
          }).finally(() => settleNativeSubmit(message));
          return;
        case "stop":
          h.onStop();
          return;
        case "mic":
          voiceApi.current?.toggle();
          return;
        case "micPrepare":
          voiceApi.current?.prepare();
          return;
        case "focus":
          if (message.focused) h.onTyping?.();
          return;
        case "menu":
          if (message.id === "recordings") voiceApi.current?.openRecent();
          else if (message.id === "stop") h.onStop();
          else if (message.id === "steer") handlers.current.onSubmit({ steer: true });
          else h.onMenu(message.id);
          return;
        case "attachFiles":
          if (message.key !== h.draftKey) return;
          h.onNativeAttachFiles?.(message);
          return;
        case "attachUnavailable":
          if (message.key !== h.draftKey) return;
          h.onNativeAttachUnavailable?.(message);
          return;
      }
    });
    return () => {
      off();
      // The composer left the screen (Home, another view): hide the bar.
      lastSent.current = "";
      postNativeComposerState({ ...EMPTY_STATE, key: handlers.current.draftKey });
    };
  }, []);

  return (
    <div
      ref={spaceRef}
      data-craft="composer"
      data-native-composer-space
      aria-hidden
      className="relative"
      style={{ height: "var(--composer-h, 64px)" }}
    >
      {/* The recorder, its saved list and its transcriber, driven by the native mic. */}
      <div className="pointer-events-none absolute right-2 top-0 h-px w-px overflow-hidden opacity-0" inert>
        <VoiceButton {...voice} remote={remote} />
      </div>
    </div>
  );
}

const EMPTY_STATE: NativeComposerState = {
  visible: false,
  key: "",
  placeholder: "",
  running: false,
  canStop: false,
  stopping: false,
  sending: false,
  canSend: false,
  hasAttachments: false,
  voice: "off",
  voiceElapsed: 0,
  menu: []
};
