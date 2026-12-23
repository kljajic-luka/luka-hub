import { describe, expect, it } from "vitest";
import {
  READY_TIMEOUT_MS,
  createNavBridge,
  hasNativeNav,
  navDirection,
  nextSource,
  phoneDestination,
  type NavWindow
} from "../src/utils/nativeNav.ts";
import { hasNativeSheet, calmPhoneSupported, type SheetWindow } from "../src/utils/nativeSheet.ts";

function harness(opts: { hidden?: boolean } = {}) {
  const posted: Record<string, unknown>[] = [];
  const frames: (() => void)[] = [];
  const timers: { cb: () => void; ms: number; live: boolean }[] = [];
  const log: string[] = [];
  const bridge = createNavBridge({
    post: (m) => posted.push(m),
    flush: (apply) => {
      log.push("flush");
      apply();
    },
    frame: (cb) => frames.push(cb),
    wait: (cb, ms) => {
      const t = { cb, ms, live: true };
      timers.push(t);
      return t;
    },
    cancel: (t) => {
      if (t) (t as { live: boolean }).live = false;
    },
    hidden: () => Boolean(opts.hidden)
  });
  const runFrames = () => {
    for (let i = 0; i < 4 && frames.length; i++) frames.splice(0).forEach((f) => f());
  };
  return { bridge, posted, timers, log, runFrames };
}

describe("native destinations (ADR 0073 NavA)", () => {
  it("are on only where the iPhone app said so, and then the phone layout survives a turn (F69)", () => {
    const bridgeOnly = { webkit: { messageHandlers: { lukaApp: { postMessage: () => undefined } } } };
    expect(hasNativeNav({ ...bridgeOnly, __lukaNativeNav: 1 } as unknown as NavWindow)).toBe(true);
    expect(hasNativeNav(bridgeOnly as unknown as NavWindow)).toBe(false); // an older app
    expect(hasNativeNav({ __lukaNativeNav: 1 } as unknown as NavWindow)).toBe(false); // no bridge
    // Landscape on an iPhone 17 is 874 pt wide: without the flag the page drew the Mac layout.
    const turned = (flag: boolean) =>
      ({
        ...bridgeOnly,
        __lukaNativeSheet: 1,
        __lukaCalmRoot: 1,
        __lukaNativeNav: flag ? 1 : undefined,
        innerWidth: 874,
        matchMedia: () => ({ matches: false })
      }) as unknown as SheetWindow;
    expect(hasNativeSheet(turned(false))).toBe(false);
    expect(hasNativeSheet(turned(true))).toBe(true);
    expect(calmPhoneSupported(turned(true))).toBe(true);
  });

  it("name one destination, with Projects over whatever it was opened from", () => {
    expect(phoneDestination({ threadId: null, projects: false })).toBe("home");
    expect(phoneDestination({ threadId: "t1", projects: false })).toBe("thread");
    expect(phoneDestination({ threadId: "t1", projects: true })).toBe("projects");
    expect(phoneDestination({ threadId: null, projects: true })).toBe("projects");
  });

  it("send Back to where the thread was opened from, Home when there was nowhere", () => {
    expect(nextSource("projects", "home")).toBe("projects");
    expect(nextSource("home", "projects")).toBe("home");
    // A thread opened from a thread (a link, a notification) keeps the first one's way back.
    expect(nextSource("thread", "projects")).toBe("projects");
    expect(nextSource("thread", "home")).toBe("home");
  });

  it("slide in the bar's order", () => {
    expect(navDirection("home", "thread")).toBe(1);
    expect(navDirection("projects", "thread")).toBe(-1);
    expect(navDirection("thread", "home")).toBe(-1);
    expect(navDirection("home", "projects")).toBe(1);
    expect(navDirection("thread", "thread")).toBe(0);
  });

  it("report each change once, in order", () => {
    const { bridge, posted } = harness();
    const r = { destination: "home", thread: false, back: "home", bar: true } as const;
    bridge.report(r);
    bridge.report(r);
    bridge.report({ ...r, destination: "thread", thread: true });
    expect(posted).toEqual([
      { cmd: "nav", revision: 1, ...r },
      { cmd: "nav", revision: 2, ...r, destination: "thread", thread: true }
    ]);
    bridge.reset();
    bridge.report({ ...r, destination: "thread", thread: true });
    expect(posted.at(-1)).toMatchObject({ revision: 3 });
  });

  it("say when a file lies over the thread, and close it when VoiceOver asks (ADR 0082)", () => {
    const { bridge, posted } = harness();
    const r = { destination: "thread", thread: true, back: "home", bar: true } as const;
    bridge.report(r);
    bridge.report({ ...r, file: false });
    bridge.report({ ...r, file: true });
    expect(posted).toEqual([{ cmd: "nav", revision: 1, ...r }, { cmd: "nav", revision: 2, ...r, file: true }]);
    const went: string[] = [];
    bridge.setHandler((to) => void went.push(to));
    bridge.receive({ type: "go", to: "file", id: 4 });
    expect(went).toEqual(["file"]);
  });

  it("change only after the app has its picture, then say when it is painted (F10)", () => {
    const { bridge, posted, log, runFrames } = harness();
    let screen = "projects";
    bridge.transition(() => {
      screen = "thread";
    });
    // Nothing moves until the app answers: Projects stays painted.
    expect(screen).toBe("projects");
    expect(posted).toEqual([{ cmd: "navWill", id: 1 }]);
    bridge.receive({ type: "ready", id: 1 });
    expect(screen).toBe("thread");
    expect(log).toEqual(["flush"]);
    runFrames();
    expect(posted.at(-1)).toEqual({ cmd: "navPainted", from: "page", id: 1 });
    // A late second answer does nothing.
    bridge.receive({ type: "ready", id: 1 });
    expect(log).toEqual(["flush"]);
  });

  it("never waits on an app that does not answer", () => {
    const { bridge, timers } = harness();
    let applied = 0;
    bridge.transition(() => applied++);
    expect(timers[0]?.ms).toBe(READY_TIMEOUT_MS);
    timers[0]?.cb();
    expect(applied).toBe(1);
    bridge.receive({ type: "ready", id: 1 });
    expect(applied).toBe(1);
  });

  it("change at once while hidden: a cold notification has nothing on screen to slide", () => {
    const { bridge, posted } = harness({ hidden: true });
    let applied = 0;
    bridge.transition(() => applied++);
    expect(applied).toBe(1);
    expect(posted).toEqual([]);
  });

  it("run a bar tap's change at once, including the changes it starts itself", () => {
    const { bridge, posted, runFrames } = harness();
    const seen: string[] = [];
    bridge.setHandler((to) => {
      seen.push(to);
      // Going to the thread opens it through the page's own path, which asks for a transition.
      bridge.transition(() => seen.push("opened"));
    });
    bridge.receive({ type: "go", to: "thread", id: 7 });
    expect(seen).toEqual(["thread", "opened"]);
    expect(posted.some((m) => m.cmd === "navWill")).toBe(false);
    runFrames();
    expect(posted.at(-1)).toEqual({ cmd: "navPainted", from: "app", id: 7 });
  });

  it("ignore a go it does not know and a go before the page listens", () => {
    const { bridge, posted } = harness();
    bridge.receive({ type: "go", to: "thread", id: 1 });
    bridge.setHandler(() => {
      throw new Error("not for an unknown destination");
    });
    bridge.receive({ type: "go", to: "settings" as never, id: 2 });
    expect(posted).toEqual([]);
  });
});
