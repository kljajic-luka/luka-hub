import type { SheetWindow } from "./nativeSheet.ts";

/**
 * Native destinations on the iPhone (ADR 0073 NavA, F09, F10; build order session 04).
 *
 * The app draws a bottom bar with Home, Thread and Projects and moves the page between them
 * with a horizontal slide. The page keeps every piece of state: which thread, which draft,
 * the Projects list and where Back goes. The app only holds pictures of the screens it left,
 * so a slide or an edge swipe can show them while the page itself stays on one destination.
 *
 * page → app   {cmd: "nav", revision, destination, thread, back, bar, file}   after each change
 *              {cmd: "navWill", id}            the page is about to change destination: take a picture
 *              {cmd: "navPainted", from, id}   the change is on screen (two frames later)
 * app → page   window.__lukaNav({type: "ready", id})        the picture is taken: change now
 *              window.__lukaNav({type: "go", to, id})       a bar tap or a finished edge swipe
 *
 * `__lukaNativeNav = 1` is set at document start by an app that has the bar, and only on a
 * phone. An older app never sets it: the page then keeps its own Projects button and Back, as
 * before. A page that never reports leaves a new app without the bar.
 */

export type NavDestination = "home" | "thread" | "projects";
/** `file`: VoiceOver's escape gesture, out of the file that lies over the thread. */
export type NavGo = NavDestination | "back" | "file";
const NAV_ORDER: readonly NavDestination[] = ["home", "thread", "projects"];

/** What the page reports after every change of destination. */
export interface NavReport {
  destination: NavDestination;
  /** The Thread tab has a conversation to show. */
  thread: boolean;
  /** Where Back from the thread goes. */
  back: "home" | "projects";
  /** False while the bar would cover something of the page's own (a dialog, a job page, booting). */
  bar: boolean;
  /** A file lies over the thread (ADR 0082): the edge swipe is the page's, out of the file first. */
  file?: boolean;
}

export type NavMessage = { type: "ready"; id: number } | { type: "go"; to: NavGo; id: number };

export interface NavWindow extends SheetWindow {
  __lukaNativeNav?: number;
  __lukaNav?: (message: NavMessage) => void;
}

/** How long the page waits for the app's picture before it changes anyway. */
export const READY_TIMEOUT_MS = 150;

const page = () => window as unknown as NavWindow;

/** True only in an iPhone app that draws the bar. Width plays no part: landscape keeps it (F69). */
export function hasNativeNav(win: NavWindow | undefined = typeof window === "undefined" ? undefined : page()): boolean {
  return Boolean(win?.__lukaNativeNav === 1 && typeof win.webkit?.messageHandlers?.lukaApp?.postMessage === "function");
}

/** The one destination the page shows. Projects lies over whatever is under it. */
export function phoneDestination(s: { threadId: string | null; projects: boolean }): NavDestination {
  if (s.projects) return "projects";
  return s.threadId ? "thread" : "home";
}

/**
 * Where a thread opened from `from` returns to. Opening one thread from another keeps the first
 * one's way back; with no source Home is the way back (ADR 0073 NavA, item 2).
 */
export function nextSource(from: NavDestination, previous: "home" | "projects"): "home" | "projects" {
  if (from === "projects") return "projects";
  if (from === "thread") return previous;
  return "home";
}

/** -1 slides the new screen in from the left, 1 from the right, 0 swaps in place. */
export function navDirection(from: NavDestination, to: NavDestination): -1 | 0 | 1 {
  const a = NAV_ORDER.indexOf(from);
  const b = NAV_ORDER.indexOf(to);
  return a === b ? 0 : b > a ? 1 : -1;
}

interface BridgeOptions {
  post: (message: Record<string, unknown>) => void;
  /** Runs a state change so that the DOM holds it when this returns (React's flushSync). */
  flush: (apply: () => void) => void;
  frame: (cb: () => void) => void;
  wait: (cb: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  hidden: () => boolean;
}

export function createNavBridge(o: BridgeOptions) {
  let revision = 0;
  let last = "";
  let nextId = 0;
  let inGo = false;
  let handler: ((to: NavGo) => void) | null = null;
  const pending = new Map<number, () => void>();

  const painted = (from: "page" | "app", id: number) =>
    o.frame(() => o.frame(() => o.post({ cmd: "navPainted", from, id })));

  return {
    report(r: NavReport): void {
      const key = `${r.destination}|${r.thread}|${r.back}|${r.bar}|${r.file ?? false}`;
      if (key === last) return;
      last = key;
      o.post({ cmd: "nav", revision: ++revision, ...r });
    },
    /**
     * Changes destination once the app has a picture of the current one, so it can slide that
     * picture away. Inside a bar tap the app already has it: the change runs at once. A hidden
     * page (a cold notification) changes at once too: there is nothing on screen to slide.
     */
    transition(apply: () => void): void {
      if (inGo || o.hidden()) {
        apply();
        return;
      }
      const id = ++nextId;
      let done = false;
      const run = () => {
        if (done) return;
        done = true;
        pending.delete(id);
        o.cancel(timer);
        o.flush(apply);
        painted("page", id);
      };
      pending.set(id, run);
      const timer = o.wait(run, READY_TIMEOUT_MS);
      o.post({ cmd: "navWill", id });
    },
    receive(message: NavMessage): void {
      if (message?.type === "ready") {
        pending.get(message.id)?.();
        return;
      }
      if (message?.type !== "go" || !handler || !["home", "thread", "projects", "back", "file"].includes(message.to)) return;
      const go = handler;
      inGo = true;
      try {
        o.flush(() => go(message.to));
      } finally {
        inGo = false;
      }
      painted("app", message.id);
    },
    setHandler(next: ((to: NavGo) => void) | null): void {
      handler = next;
    },
    /** A new report goes out even if it matches the last one (the app reloaded its state). */
    reset(): void {
      last = "";
    }
  };
}

export type NavBridge = ReturnType<typeof createNavBridge>;
