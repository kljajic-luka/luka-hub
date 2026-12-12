import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { hubLink, type PushAction, type PushMessage, type PushOpen, type PushSender } from "./watch/push.js";

export interface NotificationEventsConfig {
  needsYou: boolean;
  done: boolean;
  error: boolean;
  stalled: boolean;
  quota: boolean;
  pr: boolean;
}

export interface QuietHoursConfig {
  enabled: boolean;
  /** HH:MM 24h local time */
  start: string;
  /** HH:MM 24h local time */
  end: string;
  allowUrgent: boolean;
}

export interface NotificationSettings {
  enabled: boolean;
  events: NotificationEventsConfig;
  quietHours: QuietHoursConfig;
}

export type NotificationSettingsPatch = {
  enabled?: boolean;
  events?: Partial<NotificationEventsConfig>;
  quietHours?: Partial<QuietHoursConfig>;
};

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  events: {
    needsYou: true,
    done: true,
    error: true,
    stalled: true,
    quota: true,
    pr: true
  },
  quietHours: {
    enabled: false,
    start: "23:00",
    end: "07:00",
    allowUrgent: true
  }
};

const PRESENCE_TTL_MS = 30_000;

export function cleanNotificationSnippet(raw: string, maxChars = 180): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>-]{1,3}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function parseHhMm(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return h * 60 + min;
}

export function isInQuietHours(now: Date, quiet: QuietHoursConfig): boolean {
  if (!quiet.enabled) return false;
  const start = parseHhMm(quiet.start);
  const end = parseHhMm(quiet.end);
  if (start === null || end === null || start === end) return false;
  const current = now.getHours() * 60 + now.getMinutes();
  if (start < end) {
    return current >= start && current < end;
  }
  // Overnight span (e.g. 23:00 -> 07:00)
  return current >= start || current < end;
}

function sanitizeTime(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  return parseHhMm(raw) === null ? fallback : raw.trim();
}

function mergeSettings(base: NotificationSettings, patch: NotificationSettingsPatch): NotificationSettings {
  return {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : base.enabled,
    events: {
      needsYou: typeof patch.events?.needsYou === "boolean" ? patch.events.needsYou : base.events.needsYou,
      done: typeof patch.events?.done === "boolean" ? patch.events.done : base.events.done,
      error: typeof patch.events?.error === "boolean" ? patch.events.error : base.events.error,
      stalled: typeof patch.events?.stalled === "boolean" ? patch.events.stalled : base.events.stalled,
      quota: typeof patch.events?.quota === "boolean" ? patch.events.quota : base.events.quota,
      pr: typeof patch.events?.pr === "boolean" ? patch.events.pr : base.events.pr
    },
    quietHours: {
      enabled: typeof patch.quietHours?.enabled === "boolean" ? patch.quietHours.enabled : base.quietHours.enabled,
      start: sanitizeTime(patch.quietHours?.start, base.quietHours.start),
      end: sanitizeTime(patch.quietHours?.end, base.quietHours.end),
      allowUrgent:
        typeof patch.quietHours?.allowUrgent === "boolean"
          ? patch.quietHours.allowUrgent
          : base.quietHours.allowUrgent
    }
  };
}

export class HubNotificationService {
  private readonly settingsPath?: string;
  private settings: NotificationSettings;
  private readonly push?: PushSender;
  private readonly publicUrl?: string;
  private readonly open: PushOpen;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;
  private readonly stalledRunIds = new Set<string>();
  private activeThreadId: string | null = null;
  private activeVisible = false;
  private activeAtMs = 0;

  constructor(opts: {
    stateDir?: string;
    push?: PushSender;
    publicUrl?: string;
    /** Open links go to the LukaHub app (`app`) or the browser (`web`, default). */
    open?: PushOpen;
    now?: () => number;
    log?: (msg: string) => void;
  }) {
    this.settingsPath = opts.stateDir ? path.join(opts.stateDir, "notifications.json") : undefined;
    this.push = opts.push;
    this.publicUrl = opts.publicUrl?.replace(/\/+$/, "") || undefined;
    this.open = opts.open ?? "web";
    this.now = opts.now ?? (() => Date.now());
    this.log = opts.log ?? ((msg) => console.warn(`[luka-ai-hub] ${msg}`));
    this.settings = this.loadSettings();
  }

  private loadSettings(): NotificationSettings {
    if (!this.settingsPath) return { ...DEFAULT_NOTIFICATION_SETTINGS, events: { ...DEFAULT_NOTIFICATION_SETTINGS.events }, quietHours: { ...DEFAULT_NOTIFICATION_SETTINGS.quietHours } };
    try {
      const raw = fs.readFileSync(this.settingsPath, "utf8");
      const parsed = JSON.parse(raw) as NotificationSettingsPatch;
      return mergeSettings(DEFAULT_NOTIFICATION_SETTINGS, parsed);
    } catch {
      return {
        ...DEFAULT_NOTIFICATION_SETTINGS,
        events: { ...DEFAULT_NOTIFICATION_SETTINGS.events },
        quietHours: { ...DEFAULT_NOTIFICATION_SETTINGS.quietHours }
      };
    }
  }

  getStatus(): { settings: NotificationSettings; configured: boolean; provider: string } {
    return {
      settings: this.settings,
      configured: Boolean(this.push),
      provider: this.push?.name ?? "unconfigured"
    };
  }

  async updateSettings(patch: NotificationSettingsPatch): Promise<NotificationSettings> {
    this.settings = mergeSettings(this.settings, patch);
    if (this.settingsPath) {
      await fsp.mkdir(path.dirname(this.settingsPath), { recursive: true });
      const tmp = `${this.settingsPath}.${randomUUID().slice(0, 8)}.tmp`;
      await fsp.writeFile(tmp, `${JSON.stringify(this.settings, null, 2)}\n`, "utf8");
      await fsp.rename(tmp, this.settingsPath);
    }
    return this.settings;
  }

  recordPresence(threadId: string | null, visible: boolean): void {
    this.activeThreadId = visible ? threadId : null;
    this.activeVisible = visible;
    this.activeAtMs = visible ? this.now() : 0;
  }

  private isViewingThread(threadId?: string | null): boolean {
    if (!threadId || !this.activeVisible) return false;
    if (this.activeThreadId !== threadId) return false;
    return this.now() - this.activeAtMs <= PRESENCE_TTL_MS;
  }

  private threadUrl(threadId?: string | null, extraQuery?: Record<string, string>): string | undefined {
    // The app's deep-link router opens the thread; the page has no separate switch action.
    if (this.open === "app") return hubLink(threadId ? { thread: threadId } : { home: true }, { open: "app" });
    if (!this.publicUrl || !threadId) return this.publicUrl;
    const params = new URLSearchParams();
    params.set("thread", threadId);
    if (extraQuery) {
      for (const [k, v] of Object.entries(extraQuery)) params.set(k, v);
    }
    return `${this.publicUrl}/?${params.toString()}`;
  }

  private async dispatch(opts: {
    eventKey: keyof NotificationEventsConfig;
    urgent: boolean;
    threadId?: string | null;
    suppressIfViewing?: boolean;
    message: PushMessage;
  }): Promise<boolean> {
    if (!this.push || !this.settings.enabled) return false;
    if (!this.settings.events[opts.eventKey]) return false;
    if (opts.suppressIfViewing && this.isViewingThread(opts.threadId)) return false;

    const current = new Date(this.now());
    if (isInQuietHours(current, this.settings.quietHours)) {
      if (!(opts.urgent && this.settings.quietHours.allowUrgent)) return false;
    }

    try {
      await this.push.send(opts.message);
      return true;
    } catch (err) {
      this.log(`Push notification failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  async notifyNeedsYou(input: {
    threadId: string;
    threadTitle?: string;
    workspaceName?: string;
    agentName: string;
    questionCount: number;
    firstQuestion?: string;
    /** "plan": a kickoff plan waits for approval, not a question (ADR 0048 A5). */
    wait?: "question" | "plan";
  }): Promise<boolean> {
    const url = this.threadUrl(input.threadId);
    const label = input.workspaceName ? `${input.workspaceName} · ${input.agentName}` : input.agentName;
    const summary = cleanNotificationSnippet(input.firstQuestion || "");
    const titlePrefix = input.threadTitle ? `${input.threadTitle} — ` : "";
    return this.dispatch({
      eventKey: "needsYou",
      urgent: true,
      threadId: input.threadId,
      suppressIfViewing: true,
      message: {
        title: `${label}: Needs you`,
        body: summary
          ? `${titlePrefix}${summary}`
          : input.wait === "plan"
            ? `${titlePrefix}A plan is waiting for your approval.`
            : `${titlePrefix}${input.questionCount} question${input.questionCount === 1 ? "" : "s"} waiting for your tap.`,
        clickUrl: url,
        actions: url ? [{ action: "view", label: "Open thread", url, clear: true }] : undefined,
        priority: 4,
        tags: ["raising_hand"]
      }
    });
  }

  async notifyRunDone(input: {
    threadId: string;
    threadTitle?: string;
    workspaceName?: string;
    agentName: string;
    text: string;
  }): Promise<boolean> {
    const url = this.threadUrl(input.threadId);
    const label = input.workspaceName ? `${input.workspaceName} · ${input.agentName}` : input.agentName;
    const snippet = cleanNotificationSnippet(input.text);
    const body = input.threadTitle
      ? `${input.threadTitle}${snippet ? ` — ${snippet}` : ""}`
      : snippet || "Session finished.";
    return this.dispatch({
      eventKey: "done",
      urgent: false,
      threadId: input.threadId,
      suppressIfViewing: true,
      message: {
        title: `${label}: Done`,
        body,
        clickUrl: url,
        actions: url ? [{ action: "view", label: "Open thread", url, clear: true }] : undefined,
        priority: 3,
        tags: ["white_check_mark"]
      }
    });
  }

  async notifyResearchReady(input: {
    threadId: string;
    title: string;
    claimsCount: number;
    claimsError?: string | null;
  }): Promise<boolean> {
    const url = this.threadUrl(input.threadId);
    const body = input.claimsError
      ? `${input.claimsError} — ready to review in the thread.`
      : `${input.claimsCount} claim${input.claimsCount === 1 ? "" : "s"} parsed — ready for Adopt / Park / Reject.`;
    return this.dispatch({
      eventKey: "done",
      urgent: false,
      threadId: input.threadId,
      suppressIfViewing: true,
      message: {
        title: `Report ready: ${input.title}`,
        body,
        clickUrl: url,
        actions: url ? [{ action: "view", label: "Open thread", url, clear: true }] : undefined,
        priority: 3,
        tags: ["memo"]
      }
    });
  }

  async notifyRunError(input: {
    threadId?: string | null;
    threadTitle?: string;
    workspaceName?: string;
    agentName: string;
    error: string;
  }): Promise<boolean> {
    const url = this.threadUrl(input.threadId);
    const label = input.workspaceName ? `${input.workspaceName} · ${input.agentName}` : input.agentName;
    const detail = cleanNotificationSnippet(input.error, 200) || "Run failed.";
    return this.dispatch({
      eventKey: "error",
      urgent: true,
      threadId: input.threadId,
      suppressIfViewing: false,
      message: {
        title: `${label}: Failed`,
        body: input.threadTitle ? `${input.threadTitle} — ${detail}` : detail,
        clickUrl: url,
        actions: url ? [{ action: "view", label: "Open thread", url, clear: true }] : undefined,
        priority: 4,
        tags: ["x"]
      }
    });
  }

  async notifyRunStalled(input: {
    runId: string;
    threadId: string;
    threadTitle?: string;
    workspaceName?: string;
    agentName: string;
    idleMinutes: number;
  }): Promise<boolean> {
    if (this.stalledRunIds.has(input.runId)) return false;
    this.stalledRunIds.add(input.runId);
    const url = this.threadUrl(input.threadId);
    const label = input.workspaceName ? `${input.workspaceName} · ${input.agentName}` : input.agentName;
    return this.dispatch({
      eventKey: "stalled",
      urgent: true,
      threadId: input.threadId,
      suppressIfViewing: false,
      message: {
        title: `${label}: Stalled (${input.idleMinutes}m)`,
        body: input.threadTitle
          ? `${input.threadTitle} — no activity for ${input.idleMinutes} minutes.`
          : `No activity for ${input.idleMinutes} minutes. Tap to inspect or unstick.`,
        clickUrl: url,
        actions: url ? [{ action: "view", label: "Open thread", url, clear: true }] : undefined,
        priority: 4,
        tags: ["hourglass"]
      }
    });
  }

  async notifyQuotaWall(input: {
    threadId?: string | null;
    threadTitle?: string;
    workspaceName?: string;
    agentName: string;
    hint?: string | null;
    suggestedHandoffTo?: string | null;
  }): Promise<boolean> {
    const url = this.threadUrl(input.threadId, { action: "switch" });
    const label = input.workspaceName ? `${input.workspaceName} · ${input.agentName}` : input.agentName;
    const hint = cleanNotificationSnippet(input.hint || "Rate limit or quota wall reached.");
    const nextHint = input.suggestedHandoffTo ? ` Switch to ${input.suggestedHandoffTo}.` : "";
    return this.dispatch({
      eventKey: "quota",
      urgent: true,
      threadId: input.threadId,
      suppressIfViewing: false,
      message: {
        title: `${label}: Quota limit`,
        body: `${input.threadTitle ? `${input.threadTitle} — ` : ""}${hint}${nextHint}`,
        clickUrl: url,
        actions: url ? [{ action: "view", label: "Open & switch", url, clear: true }] : undefined,
        priority: 4,
        tags: ["warning"]
      }
    });
  }

  /** A request Luka left waiting was sent, or could not be, at the reset (ADR 0057 decision 4). */
  async notifyResetWait(input: {
    threadId: string;
    threadTitle?: string;
    agentName: string;
    /** Null when it was sent; else the one sentence that says why not. */
    notSent: string | null;
  }): Promise<boolean> {
    const url = this.threadUrl(input.threadId);
    const title = input.threadTitle ? `${input.threadTitle}: ` : "";
    return this.dispatch({
      eventKey: "quota",
      urgent: false,
      threadId: input.threadId,
      suppressIfViewing: false,
      message: {
        title: input.notSent ? `${input.agentName}: waiting request not sent` : `${input.agentName}: limit reset`,
        body: cleanNotificationSnippet(input.notSent ? `${title}${input.notSent}` : `${title}the hub sent your waiting request.`),
        clickUrl: url,
        actions: url ? [{ action: "view", label: "Open thread", url, clear: true }] : undefined,
        priority: 3,
        tags: [input.notSent ? "warning" : "hourglass"]
      }
    });
  }

  async notifyPrReady(input: {
    workspaceId: string;
    workspaceName: string;
    threadId?: string | null;
    prNumber: number;
    prUrl: string;
    prTitle: string;
    checkStatus: string;
  }): Promise<boolean> {
    const actions: PushAction[] = [];
    if (this.publicUrl && input.checkStatus !== "failing") {
      actions.push({
        action: "http",
        label: "Merge PR",
        url: `${this.publicUrl}/api/git/pr/merge`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: input.workspaceId,
          ...(input.threadId ? { threadId: input.threadId } : {}),
          prNumber: input.prNumber
        }),
        clear: true
      });
    }
    actions.push({ action: "view", label: "Open PR", url: input.prUrl, clear: true });
    return this.dispatch({
      eventKey: "pr",
      urgent: false,
      threadId: input.threadId,
      suppressIfViewing: false,
      message: {
        title: `${input.workspaceName} · PR #${input.prNumber} ready`,
        body: `${input.prTitle} (checks: ${input.checkStatus})`,
        clickUrl: this.threadUrl(input.threadId) ?? input.prUrl,
        actions,
        priority: 3,
        tags: ["rocket"]
      }
    });
  }

  async notifyPrCiFailed(input: {
    workspaceName: string;
    threadId?: string | null;
    prNumber: number;
    prUrl: string;
    failingChecks: string[];
  }): Promise<boolean> {
    const threadUrl = this.threadUrl(input.threadId);
    const actions: PushAction[] = [];
    if (threadUrl) actions.push({ action: "view", label: "Open thread", url: threadUrl, clear: true });
    actions.push({ action: "view", label: "Open PR", url: input.prUrl, clear: true });
    return this.dispatch({
      eventKey: "pr",
      urgent: true,
      threadId: input.threadId,
      suppressIfViewing: false,
      message: {
        title: `${input.workspaceName} · PR #${input.prNumber} CI failed`,
        body: input.failingChecks.length > 0 ? `Failing: ${input.failingChecks.join(", ")}` : "One or more CI checks failed.",
        clickUrl: threadUrl ?? input.prUrl,
        actions,
        priority: 4,
        tags: ["rotating_light"]
      }
    });
  }

  async notifyPrMerged(input: {
    workspaceName: string;
    threadId?: string | null;
    prNumber: number;
    prTitle: string;
  }): Promise<boolean> {
    const threadUrl = this.threadUrl(input.threadId);
    return this.dispatch({
      eventKey: "pr",
      urgent: false,
      threadId: input.threadId,
      suppressIfViewing: false,
      message: {
        title: `${input.workspaceName} · PR #${input.prNumber} merged`,
        body: input.prTitle,
        clickUrl: threadUrl,
        actions: threadUrl ? [{ action: "view", label: "Open thread", url: threadUrl, clear: true }] : undefined,
        priority: 3,
        tags: ["tada"]
      }
    });
  }

  async sendTest(): Promise<void> {
    if (!this.push) {
      throw new Error("Push notifications are not configured on this hub (set HUB_PUSH_NTFY_URL and HUB_PUSH_NTFY_TOPIC).");
    }
    const url = this.publicUrl;
    await this.push.send({
      title: "Luka Hub · Test notification",
      body: "Instant iPhone notifications are connected and ready.",
      clickUrl: url,
      actions: url ? [{ action: "view", label: "Open hub", url, clear: true }] : undefined,
      priority: 3,
      tags: ["bell"]
    });
  }
}
