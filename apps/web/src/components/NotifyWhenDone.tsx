import { useLayoutEffect, useRef, useState } from "react";
import { fetchActiveRun } from "../api.ts";
import { getNotificationPermission, readNotificationsEnabled } from "../utils/notifications.ts";
import { askForRunAlerts, runAlertBridge } from "../utils/runPermission.ts";

/** Keyed to the viewed run. A hide, navigation, stop or error invalidates the pending tap. */
export function NotifyWhenDone({ threadId, runId }: { threadId: string; runId: string }) {
  const [permission, setPermission] = useState(getNotificationPermission);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<string | null>(null);
  const page = runAlertBridge();
  useLayoutEffect(() => {
    if (!page) return;
    const cancel = () => {
      pending.current = null;
      delete page.__lukaConfirmAlerts;
    };
    const refresh = () => {
      cancel();
      setBusy(false);
      setPermission(getNotificationPermission());
    };
    refresh();
    window.addEventListener("luka:runPermission", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancel();
      window.removeEventListener("luka:runPermission", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [page]);
  if (!page || permission !== "default" || !readNotificationsEnabled()) return null;

  const ask = async () => {
    if (pending.current || document.hidden) return;
    const ticket = crypto.getRandomValues(new Uint32Array(4)).join("-");
    pending.current = ticket;
    setBusy(true);
    setFailed(false);
    const expire = () => {
      if (pending.current !== ticket) return;
      pending.current = null;
      delete page.__lukaConfirmAlerts;
      setBusy(false);
      setFailed(true);
    };
    // A detached bridge or a hung network request must never replay a stale tap on return.
    window.setTimeout(expire, 5000);
    const sent = await askForRunAlerts({
      page, id: runId, threadId, ticket, check: fetchActiveRun, permission: getNotificationPermission,
      active: () => pending.current === ticket && !document.hidden && readNotificationsEnabled()
    });
    if (!sent) expire();
  };
  return (
    <div className="mx-auto max-w-3xl px-4 py-2 text-meta text-fg-2">
      <button type="button" className="min-h-11 font-medium text-accent-fg" disabled={busy}
        onClick={(event) => { if (event.isTrusted) void ask(); }}>
        {busy ? "Checking…" : "Notify me when done"}
      </button>
      <p role="status">{failed ? "Couldn’t confirm this run. Try again." :
        "When you’re away: runs over a minute, failures and requests for input."}</p>
    </div>
  );
}
