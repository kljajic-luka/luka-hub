// craft-allow-file hex: the favicon is drawn on a canvas, which cannot read CSS tokens.
import type { RunSnapshot } from "../types.ts";

export type TabPresenceKind = "needs_you" | "error" | "working" | "done" | "idle";

export interface TabPresenceState {
  kind: TabPresenceKind;
  title: string;
  dotColor: string | null;
}

const DEFAULT_TITLE = "Luka AI Hub";

/**
 * Computes browser tab title & favicon badge state using ADR 0018 priority order:
 * needs_you > error > working > done > idle.
 */
export function deriveTabPresence(opts: {
  activeRuns: RunSnapshot[];
  needsYouThreadIds?: ReadonlySet<string>;
  errorThreadIds?: ReadonlySet<string>;
  unreadDoneThreadIds?: ReadonlySet<string>;
  threadTitles?: ReadonlyMap<string, string>;
}): TabPresenceState {
  const titleFor = (tid?: string | null): string => {
    if (!tid) return "Thread";
    return opts.threadTitles?.get(tid) ?? "Thread";
  };

  if (opts.needsYouThreadIds && opts.needsYouThreadIds.size > 0) {
    const firstTid = opts.needsYouThreadIds.values().next().value as string;
    return {
      kind: "needs_you",
      title: `? Needs you · ${titleFor(firstTid)}`,
      dotColor: "#f59e0b"
    };
  }

  if (opts.errorThreadIds && opts.errorThreadIds.size > 0) {
    const firstTid = opts.errorThreadIds.values().next().value as string;
    return {
      kind: "error",
      title: `! Needs attention · ${titleFor(firstTid)}`,
      dotColor: "#ef4444"
    };
  }

  const running = opts.activeRuns.find((r) => r.status === "running");
  if (running) {
    return {
      kind: "working",
      title: `● Working · ${titleFor(running.threadId)}`,
      dotColor: "#7c5cff"
    };
  }

  if (opts.unreadDoneThreadIds && opts.unreadDoneThreadIds.size > 0) {
    const firstTid = opts.unreadDoneThreadIds.values().next().value as string;
    return {
      kind: "done",
      title: `✓ Done · ${titleFor(firstTid)}`,
      dotColor: "#22c55e"
    };
  }

  return {
    kind: "idle",
    title: DEFAULT_TITLE,
    dotColor: null
  };
}

let cachedKind: TabPresenceKind | null = null;
let cachedHref: string | null = null;
const iconDataCache = new Map<string, string>();
let baseIconPromise: Promise<HTMLImageElement | null> | null = null;

function loadBaseIcon(): Promise<HTMLImageElement | null> {
  if (typeof window === "undefined" || typeof Image === "undefined") return Promise.resolve(null);
  if (!baseIconPromise) {
    baseIconPromise = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = "/icon.svg";
    });
  }
  return baseIconPromise;
}

function setFaviconHref(href: string): void {
  if (typeof document === "undefined") return;
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  if (cachedHref !== href) {
    link.href = href;
    cachedHref = href;
  }
}

/**
 * The document's title. A browser tab and the Mac window show the alert for any thread (ADR 0018).
 * The iPhone app has neither: VoiceOver reads the title as the page's name, so there it names the
 * place on screen and never another thread (audit 23, F53).
 */
export function pageTitle(presence: TabPresenceState, opts: { native: boolean; place: string | null }): string {
  if (!opts.native) return presence.title;
  return opts.place?.trim() || DEFAULT_TITLE;
}

/**
 * What is on screen, as the page's name in the iPhone app: a route over the thread (Projects keeps
 * the thread chosen behind it), else the thread, else Home.
 */
export function placeName(opts: { route: { view: string } | null; threadTitle: string | null }): string | null {
  if (opts.route) return opts.route.view === "projects" ? "Projects" : opts.route.view === "inbox" ? "Inbox" : null;
  return opts.threadTitle ?? "Home";
}

/** Updates document.title and draws a 64x64 canvas favicon badge when status changes. */
export function applyTabPresence(presence: TabPresenceState, title: string = presence.title): void {
  if (typeof document === "undefined") return;
  if (document.title !== title) {
    document.title = title;
  }
  if (cachedKind === presence.kind) return;
  cachedKind = presence.kind;

  if (!presence.dotColor) {
    setFaviconHref("/icon.svg");
    return;
  }

  const color = presence.dotColor;
  const cached = iconDataCache.get(presence.kind);
  if (cached) {
    setFaviconHref(cached);
    return;
  }

  void loadBaseIcon().then((img) => {
    if (!img || typeof document === "undefined") return;
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, 64, 64);

    // Outer contrast ring + status dot bottom-right.
    ctx.beginPath();
    ctx.arc(50, 50, 13, 0, Math.PI * 2);
    ctx.fillStyle = "#111216";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(50, 50, 10, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    const dataUrl = canvas.toDataURL("image/png");
    iconDataCache.set(presence.kind, dataUrl);
    if (cachedKind === presence.kind) {
      setFaviconHref(dataUrl);
    }
  });
}
