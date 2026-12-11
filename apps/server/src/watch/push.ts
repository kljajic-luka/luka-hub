/**
 * Phone push for the morning brief (ADR 0024, Phase 1 decision: self-hosted ntfy).
 *
 * The hub POSTs to Luka's own ntfy server on the Mac mini (reached over Tailscale).
 * The ntfy iOS app subscribes to the topic; for instant iOS delivery the ntfy
 * server forwards only a poll request (message id, no text) to ntfy.sh's APNs relay.
 * Action buttons run on the phone: "Open brief" opens the hub, "Approve" POSTs the
 * verdict to the hub through `tailscale serve`, so Tailscale identity auth applies.
 */

export interface PushAction {
  action: "view" | "http";
  label: string;
  url: string;
  method?: "POST";
  headers?: Record<string, string>;
  body?: string;
  clear?: boolean;
}

export interface PushMessage {
  title: string;
  body: string;
  clickUrl?: string;
  actions?: PushAction[];
  /** ntfy priority 1 (min) to 5 (max); 3 is default. */
  priority?: 1 | 2 | 3 | 4 | 5;
  tags?: string[];
  /** An image the phone fetches itself (a screenshot on the hub's Tailscale URL). */
  attachUrl?: string;
}

/**
 * Where a push's Open link takes Luka: the hub page in the browser (`web`, needs
 * `HUB_PUBLIC_URL`) or the LukaHub iPhone app (`app`, its `lukahub://` scheme, which the app
 * hands to the page's deep-link router). `HUB_PUSH_OPEN=app` picks the app.
 */
export type PushOpen = "app" | "web";

export type HubRoute = { brief: string } | { thread: string } | { project: string } | { autoRuns: true } | { home: true };

/** The Open link for a route, or undefined when the browser link has no public URL. */
export function hubLink(route: HubRoute, o: { publicUrl?: string; open?: PushOpen }): string | undefined {
  if (o.open === "app") {
    if ("brief" in route) return `lukahub://brief/${route.brief}`;
    if ("thread" in route) return `lukahub://thread/${encodeURIComponent(route.thread)}`;
    if ("project" in route) return `lukahub://project/${encodeURIComponent(route.project)}`;
    if ("autoRuns" in route) return "lukahub://auto-runs";
    return "lukahub://home";
  }
  const base = o.publicUrl?.replace(/\/+$/, "");
  if (!base) return undefined;
  if ("brief" in route) return `${base}/?brief=${route.brief}`;
  if ("thread" in route) return `${base}/?${new URLSearchParams({ thread: route.thread }).toString()}`;
  if ("project" in route) return `${base}/?${new URLSearchParams({ project: route.project }).toString()}`;
  if ("autoRuns" in route) return `${base}/?autoRuns=1`;
  return base;
}

export interface PushSender {
  readonly name: string;
  send(message: PushMessage): Promise<void>;
}

type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

export interface NtfyOptions {
  /** Base URL of the ntfy server, e.g. http://127.0.0.1:2586. */
  url: string;
  topic: string;
  /** Access token when the ntfy server requires auth (HUB_PUSH_NTFY_TOKEN). */
  token?: string;
  fetch?: FetchFn;
  timeoutMs?: number;
}

export class NtfyPushSender implements PushSender {
  readonly name = "ntfy";
  private readonly fetchImpl: FetchFn;

  constructor(private readonly opts: NtfyOptions) {
    this.fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as FetchFn);
  }

  /** ntfy's JSON publish body (POST to the server root), so titles can hold any Unicode. */
  payload(message: PushMessage): Record<string, unknown> {
    return {
      topic: this.opts.topic,
      title: message.title,
      message: message.body,
      ...(message.priority ? { priority: message.priority } : {}),
      ...(message.tags?.length ? { tags: message.tags } : {}),
      ...(message.clickUrl ? { click: message.clickUrl } : {}),
      ...(message.attachUrl ? { attach: message.attachUrl } : {}),
      ...(message.actions?.length ? { actions: message.actions.slice(0, 3) } : {})
    };
  }

  async send(message: PushMessage): Promise<void> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.opts.token) headers.Authorization = `Bearer ${this.opts.token}`;
    const res = await this.fetchImpl(this.opts.url.replace(/\/+$/, "") + "/", {
      method: "POST",
      headers,
      body: JSON.stringify(this.payload(message)),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000)
    });
    if (res.status < 200 || res.status >= 300) {
      const text = await res.text().catch(() => "");
      throw new Error(`ntfy answered ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}`);
    }
  }
}

/**
 * The brief's push: headline, up to three waiting items, and Open / Approve buttons. With
 * project news it carries the screenshot and tapping it opens that project's card (ADR 0046).
 */
export function morningBriefPush(input: {
  date: string;
  headline: string;
  lines: string[];
  level: "ok" | "info" | "warn" | "fail";
  publicUrl?: string;
  open?: PushOpen;
  /** The project with news, and the hub path of its screenshot. */
  project?: { id: string; name: string; imagePath?: string };
}): PushMessage {
  const base = input.publicUrl?.replace(/\/+$/, "");
  const link = { publicUrl: input.publicUrl, open: input.open };
  const openUrl = hubLink({ brief: input.date }, link);
  const projectUrl = input.project ? hubLink({ project: input.project.id }, link) : undefined;
  const actions: PushAction[] = [];
  if (input.project && projectUrl) actions.push({ action: "view", label: input.project.name, url: projectUrl, clear: true });
  if (openUrl) actions.push({ action: "view", label: "Open brief", url: openUrl, clear: true });
  // Approve runs on the hub (an HTTP call through tailscale serve), so it always needs the public URL.
  if (base) {
    actions.push({
      action: "http",
      label: "Approve",
      url: `${base}/api/morning-brief/${input.date}/verdict`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verdict: "approved", via: "push" }),
      clear: true
    });
  }
  return {
    title: `Morning brief ${input.date}`,
    body: [input.headline, ...input.lines].join("\n").slice(0, 1000),
    clickUrl: projectUrl ?? openUrl,
    ...(base && input.project?.imagePath ? { attachUrl: `${base}${input.project.imagePath}` } : {}),
    actions,
    priority: input.level === "fail" ? 4 : 3,
    tags: [input.level === "fail" ? "rotating_light" : input.level === "warn" ? "warning" : "sunrise"]
  };
}
