export type NotificationMoment = "done" | "error" | "needs_you";

const STORAGE_KEY = "luka-hub-desktop-notifications";

export function isDesktopNotificationSupported(): boolean {
  return typeof window !== "undefined" && typeof Notification !== "undefined";
}

export function getNotificationPermission(): NotificationPermission | "unsupported" {
  if (!isDesktopNotificationSupported()) return "unsupported";
  return Notification.permission;
}

export function readNotificationsEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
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

/**
 * Pure policy gate: notifications fire only when permission is granted, the user
 * opted in via Inspector Preferences, and the hub tab is currently hidden.
 */
export function shouldFireDesktopNotification(opts: {
  permission: NotificationPermission | "unsupported";
  enabled: boolean;
  documentHidden: boolean;
  moment: NotificationMoment;
}): boolean {
  if (!opts.enabled || !opts.documentHidden) return false;
  if (opts.permission !== "granted") return false;
  return opts.moment === "done" || opts.moment === "error" || opts.moment === "needs_you";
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
      tag: opts.threadId ? `luka-hub-${opts.threadId}` : "luka-hub"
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
