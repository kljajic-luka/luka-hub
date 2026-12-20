export type NotificationMoment = "done" | "error" | "needs_you";

const STORAGE_KEY = "luka-hub-desktop-notifications";

export function isDesktopNotificationSupported(): boolean {
  return typeof window !== "undefined" && typeof Notification !== "undefined";
}

export function getNotificationPermission(): NotificationPermission | "unsupported" {
  if (!isDesktopNotificationSupported()) return "unsupported";
  return Notification.permission;
}

/** Inside the Mac or iPhone app, which turn `Notification` into a native one. */
export function inNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  const handlers = (window as { webkit?: { messageHandlers?: Record<string, unknown> } }).webkit?.messageHandlers;
  return Boolean(handlers?.lukaMac || handlers?.lukaApp);
}

/** Inside the iPhone app, old bridge or new: there is no browser tab and no window title. */
export function inPhoneApp(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean((window as { webkit?: { messageHandlers?: Record<string, unknown> } }).webkit?.messageHandlers?.lukaApp);
}

/**
 * Opted in from Inspector Preferences. The Mac and iPhone apps are on unless switched off
 * there: Luka chose run notifications (ADR 0048 C4), and the app asks the OS itself.
 */
export function readNotificationsEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === "1" || (stored === null && inNativeApp());
  } catch {
    return false;
  }
}

export function writeNotificationsEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors.
  }
}

/** A run shorter than this finishes while Luka is still around (report 5.5). */
export const NOTIFY_DONE_AFTER_MS = 60_000;

/**
 * Pure policy gate (ADR 0048 C4, Luka's choice 2026-12-11): needs you and failed always, done
 * only for a run over 60 s, and never while Luka is looking at that thread (window in front,
 * focused, thread open). Permission and the opt-in come first.
 */
export function shouldFireDesktopNotification(opts: {
  permission: NotificationPermission | "unsupported";
  enabled: boolean;
  /** The thread is open in a visible, focused window. */
  lookingAtThread: boolean;
  moment: NotificationMoment;
  /** How long the run took; done needs this. */
  runMs?: number | null;
}): boolean {
  if (!opts.enabled || opts.permission !== "granted" || opts.lookingAtThread) return false;
  if (opts.moment === "done") return typeof opts.runMs === "number" && opts.runMs > NOTIFY_DONE_AFTER_MS;
  return opts.moment === "error" || opts.moment === "needs_you";
}

/** Whether Luka is looking at `threadId` right now. */
export function lookingAtThread(threadId: string, activeThreadId: string | null, inThreadView: boolean): boolean {
  if (typeof document === "undefined") return false;
  return inThreadView && activeThreadId === threadId && !document.hidden && document.hasFocus();
}

/** Explicitly called only from the Inspector Preferences button, never on page load. */
export async function requestNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  if (!isDesktopNotificationSupported()) return "unsupported";
  try {
    const res = await Notification.requestPermission();
    if (res === "granted") {
      writeNotificationsEnabled(true);
    }
    return res;
  } catch {
    return getNotificationPermission();
  }
}

export function showRunNotification(opts: {
  title: string;
  body: string;
  threadId?: string | null;
  onFocusThread?: (threadId: string) => void;
}): void {
  if (!isDesktopNotificationSupported() || Notification.permission !== "granted") return;
  try {
    const note = new Notification(opts.title, {
      body: opts.body,
      // The Mac app opens `thread:<id>` from the notification (lukahub://thread/<id>).
      tag: opts.threadId ? `thread:${opts.threadId}` : "luka-hub"
    });
    note.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore browser focus restriction.
      }
      if (opts.threadId && opts.onFocusThread) {
        opts.onFocusThread(opts.threadId);
      }
      note.close();
    };
  } catch {
    // Ignore platform Notification constructor errors.
  }
}
