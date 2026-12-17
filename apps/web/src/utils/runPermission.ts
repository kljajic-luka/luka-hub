type Run = { id: string; threadId?: string | null; status: string };
interface RunAlertBridge {
  __lukaRunAlerts?: boolean;
  __lukaConfirmAlerts?: (ticket: string) => boolean;
  webkit?: { messageHandlers?: { lukaApp?: { postMessage: (body: unknown) => void } } };
}

export function runAlertBridge(): RunAlertBridge | undefined {
  const page = typeof window === "undefined" ? undefined : window as RunAlertBridge;
  return page?.__lukaRunAlerts ? page : undefined;
}

/** Only from a button press. The server, not a potentially stale stream, confirms this run.
 * iOS rechecks the single-use ticket after its settings lookup. Never queue a request. */
export async function askForRunAlerts(o: {
  page: RunAlertBridge;
  threadId: string;
  id: string;
  ticket: string;
  active: () => boolean;
  permission: () => string;
  check: (threadId: string) => Promise<Run | null>;
}): Promise<boolean> {
  const bridge = o.page.webkit?.messageHandlers?.lukaApp;
  const eligible = () => o.active() && o.permission() === "default";
  if (!bridge || !o.page.__lukaRunAlerts || !eligible()) return false;
  try {
    const run = await o.check(o.threadId);
    if (run?.id !== o.id || run.threadId !== o.threadId || run.status !== "running" || !eligible()) return false;
    const confirm = (ticket: string) => {
      if (ticket !== o.ticket || o.page.__lukaConfirmAlerts !== confirm) return false;
      delete o.page.__lukaConfirmAlerts;
      return eligible();
    };
    o.page.__lukaConfirmAlerts = confirm;
    bridge.postMessage({ cmd: "askRunAlerts", ticket: o.ticket });
    return true;
  } catch {
    return false;
  }
}
