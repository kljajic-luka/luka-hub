import { hasNativeComposer } from "../utils/nativeComposer.ts";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { claudeConnection, type ClaudeStatus } from "../api.ts";
import { isTransportFailure } from "../shared/api/hubReach.ts";

const Connection = createContext<{
  status: ClaudeStatus;
  act: (action: string, value?: string) => void;
  dismissed?: number;
  dismiss: () => void;
  success: boolean;
  /** False until the hub first answered about Claude: `status` is then only a placeholder. */
  read: boolean;
} | null>(null);

export function useClaudeConnection() { return useContext(Connection); }

/**
 * Whether Claude's sign-in holds a send: only known trouble (signed out, blocked, mid sign-in).
 * "unknown" is no evidence against Claude and never blocks or pauses anything (F64, F42).
 */
export function claudeNeedsSignIn(state: ClaudeStatus["state"] | undefined): boolean {
  return state !== undefined && !["ready", "unavailable", "unknown"].includes(state);
}

export function ClaudeProvider({ children }: { children: ReactNode }) {
  const [owner] = useState(() => globalThis.crypto?.randomUUID?.());
  const [status, setStatus] = useState<ClaudeStatus>({ state: "unavailable" });
  const [dismissed, setDismissed] = useState<number>();
  const [success, setSuccess] = useState(false);
  const [read, setRead] = useState(false);
  const current = useRef(status);
  const busy = useRef("");
  const sequence = useRef(0);
  const popup = useRef<Window | null>(null);
  const opening = useRef(false);

  const act = useCallback(async (action: string, value?: string) => {
    if (!owner || (busy.current && (busy.current !== "status" || action === "status"))) return;
    const request = ++sequence.current;
    busy.current = action;
    const previous = current.current;
    const native = (window as { webkit?: { messageHandlers?: Record<string, unknown> } }).webkit?.messageHandlers;
    if (action === "start") {
      opening.current = true;
      // Open on the gesture. WebKit shells route external links to the system browser.
      if (!native?.lukaApp && !native?.lukaMac) {
        popup.current = window.open("about:blank", "_blank");
        if (popup.current) popup.current.opener = null;
      }
    }
    // A hub that does not answer says nothing about Claude (F64): keep the last answer. Whether
    // the hub answers is shared/api/reach.ts's to say, once, at the bar.
    const next = await claudeConnection(owner, action, previous.id, value)
      .catch((err: unknown): ClaudeStatus => isTransportFailure(err) ? previous : { state: "unknown" });
    if (request !== sequence.current) return;
    busy.current = "";
    if (next !== previous) setRead(true);
    if (action === "status" && JSON.stringify(previous) === JSON.stringify(next)) return;
    current.current = next;
    setStatus(next);
    if (next.state === "ready" && !next.failure && ["waiting", "confirm", "missing"].includes(previous.state)) setSuccess(true);
    if (opening.current && next.url) {
      opening.current = false;
      if (native?.lukaApp || native?.lukaMac) window.location.assign(next.url);
      else if (popup.current && !popup.current.closed) popup.current.location.replace(next.url);
      popup.current = null;
    } else if (next.state !== "waiting" || !next.id) {
      opening.current = false;
      popup.current?.close();
      popup.current = null;
    }
  }, [owner]);

  useEffect(() => {
    const check = () => { if (!document.hidden) void act("status"); };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [act]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden || opening.current) void act("status");
    }, status.state === "waiting" ? status.url || !status.id || status.sent ? 1500 : 300 : status.state === "missing" ? 5000 : 60000);
    return () => window.clearInterval(timer);
  }, [act, status.state, status.url, status.id, status.sent]);
  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(() => setSuccess(false), 3500);
    return () => window.clearTimeout(timer);
  }, [success]);
  return <Connection.Provider value={{ status, act, dismissed, dismiss: () => setDismissed(status.expires), success, read }}>
    {children}
  </Connection.Provider>;
}

export function ClaudeRecovery({ place = "composer", review }: {
  place?: "composer" | "usage" | "turn"; review?: () => void;
}) {
  const connection = useClaudeConnection();
  const [entry, setEntry] = useState<string>();
  const tapped = useRef(-Infinity);
  if (!connection || connection.status.state === "unavailable") return null;
  const { status: s, act, dismissed, dismiss, success } = connection;
  const btn = "btn btn-sm min-h-[44px] sm:min-h-[34px]";
  const button = (label: string, click: () => void, primary = true) =>
    <button type="button" className={btn + (primary ? " btn-primary" : " btn-ghost")} onPointerUp={event => {
      // The native keyboard can move the web view before WebKit synthesizes click.
      if (event.pointerType !== "touch" || !hasNativeComposer()) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
      tapped.current = performance.now();
      click();
    }} onClick={event => {
      if (event.detail === 0 || performance.now() - tapped.current > 500) click();
    }}>{label}</button>;
  const start = () => act("start");
  const soon = s.expires && s.expires - Date.now() <= 3 * 86400000;
  let title: string;
  let actions: ReactNode;
  let note: string | undefined;

  if (s.state === "ready") {
    if (place === "turn") {
      title = "Claude reconnected";
      note = "Check what changed before continuing.";
      actions = review && button("Review changes", review);
    } else if (success) title = "Claude reconnected";
    else if (soon && (place === "usage" || dismissed !== s.expires)) {
      title = "Claude sign-in may end soon";
      actions = <>{button("Renew", start, false)}{place === "composer" && button("Dismiss", dismiss, false)}</>;
    } else if (place === "usage") title = "Personal · Connected";
    else return null;
  } else if (s.state === "waiting") {
    title = !s.id ? "Connecting on another device" : s.sent ? "Checking sign-in…" : "Waiting for Anthropic";
    if (s.id && !s.sent) note = "Use your personal account.";
    actions = s.id && <>
      {s.url && <a className={btn + " btn-primary"} rel="noopener noreferrer" href={s.url} target="_blank">Open again</a>}
      {s.url && entry !== s.id && button("Enter code", () => setEntry(s.id), false)}
      {button("Cancel", () => act("cancel"), false)}
    </>;
  } else if (s.state === "confirm") {
    title = "Confirm your personal account";
    note = s.email;
    actions = <>{button("Confirm", () => act("confirm", s.email))}{button("Sign in again", start, false)}</>;
  } else if (s.state === "unknown") {
    // Not knowing is no evidence against Claude: it never interrupts the message box (F44).
    if (place === "composer") return null;
    title = "Couldn’t check Claude";
    actions = button("Check again", () => act("status"));
  } else {
    title = s.state === "blocked" ? "Use your personal Claude account" :
      place === "turn" ? "Claude paused" : place === "usage" ? "Personal · Signed out" : "Reconnect Claude to send";
    note = s.failure === "timeout" ? "Sign-in timed out." : s.failure === "failed" ? "Sign-in didn’t finish." :
      place === "composer" ? "Your draft stays here." : undefined;
    actions = button("Reconnect", start);
  }
  return <div data-claude-recovery={place} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-raised px-3 py-2 text-meta text-fg">
    <div role="status" className="min-w-0 flex-auto">
      <div className="font-medium">{title}</div>
      {note && <div className="break-all text-caption text-fg-2">{note}</div>}
    </div>
    {actions}
    {s.url && s.id && entry === s.id && <form key={s.id} autoComplete="off" className="flex w-full items-center gap-2"
      onSubmit={event => {
        event.preventDefault();
        const input = event.currentTarget.querySelector("input")!;
        const code = input.value.trim();
        input.value = "";
        if (/^[\x21-\x7e]{4,2048}$/.test(code)) act("code", code);
        else input.setCustomValidity("Paste the complete code from Anthropic.");
        input.reportValidity();
      }}>
      <input autoFocus type="password" autoComplete="off" required maxLength={2048} aria-label="One-time Anthropic code"
        onInput={e => e.currentTarget.setCustomValidity("")} onKeyDown={e => e.stopPropagation()}
        className="min-w-0 flex-1 rounded-md bg-surface-canvas p-2 text-input" placeholder="Paste the code from Anthropic" />
      <button type="submit" className={btn + " btn-primary"}>Verify</button>
    </form>}
  </div>;
}
