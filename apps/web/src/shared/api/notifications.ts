import { apiJson } from "./client.ts";

// ---- iPhone Push Notifications (ADR 0039) ----

export interface NotificationSettings {
  enabled: boolean;
  events: {
    needsYou: boolean;
    done: boolean;
    error: boolean;
    stalled: boolean;
    quota: boolean;
    pr: boolean;
  };
  quietHours: {
    enabled: boolean;
    start: string;
    end: string;
    allowUrgent: boolean;
  };
}

export type NotificationSettingsPatch = {
  enabled?: boolean;
  events?: Partial<NotificationSettings["events"]>;
  quietHours?: Partial<NotificationSettings["quietHours"]>;
};

export async function fetchNotificationSettings(): Promise<{
  settings: NotificationSettings;
  configured: boolean;
  provider: string;
}> {
  return apiJson("/api/notifications/settings");
}

export async function saveNotificationSettings(patch: NotificationSettingsPatch): Promise<{
  settings: NotificationSettings;
  configured: boolean;
  provider: string;
}> {
  return apiJson("/api/notifications/settings", {
    method: "PUT",
    body: JSON.stringify(patch)
  });
}

export async function sendTestNotification(): Promise<{ ok: boolean }> {
  return apiJson("/api/notifications/test", { method: "POST" });
}

export async function reportNotificationPresence(threadId: string | null, visible: boolean): Promise<void> {
  try {
    await apiJson("/api/notifications/presence", {
      method: "POST",
      body: JSON.stringify({ threadId, visible })
    });
  } catch {
    // Presence updates are best-effort.
  }
}
