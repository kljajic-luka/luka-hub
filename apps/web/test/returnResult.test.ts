import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadStatusView } from "../src/api.ts";
import { askFlourish, installMotionGovernor, resetFlourishSignals } from "../src/motion/governor.ts";
import { CALM_HOP_MIN_RUN_MS, HOP_MIN_RUN_MS, calmHopsForRun, hopsForRun } from "../src/motion/tokens.ts";
import { calmStatus, type CalmStatus } from "../src/utils/calmStatus.ts";
import { COMPANION_TIMING } from "../src/utils/companionPolicy.ts";
import { runEndHaptic } from "../src/utils/haptics.ts";
import { NOTIFY_DONE_AFTER_MS, shouldFireDesktopNotification } from "../src/utils/notifications.ts";
import { RETURN_ANIMATES_MS, collectReturn, composeReturn, returnAnimates, stillTrue, type ReturnItem, type ReturnOutcome, type ReturnResult } from "../src/utils/returnResult.ts";
import { AWAY_KEY, watchReturn, writeAway, type ReturnActivity } from "../src/utils/useReturnResult.ts";

/** ADR 0066 slice 09: a finish from 20 s, and one result for everything that ended while away. */

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 15, 9);
const iso = (ms: number) => new Date(ms).toISOString();
const status = (threadId: string, kind: ThreadStatusView["status"], at: number): ThreadStatusView => ({ threadId, status: kind, reason: null, since: iso(at) });
const item = (threadId: string, outcome: ReturnOutcome, at = T0): ReturnItem => ({ threadId, outcome, at });
const NONE: ReadonlySet<string> = new Set();

const idle: CalmStatus = { kind: "idle", text: "", announce: "" };
const base = { streaming: false, activity: [], hasError: false, errorRecoverable: false, pendingQuestions: 0, question: null, isPendingGrok: false, recentlyFinished: false, changedFiles: 0, offer: null };
const own = {
  idle,
  working: calmStatus({ ...base, streaming: true }),
  asks: calmStatus({ ...base, pendingQuestions: 1, question: "Which port?" }),
  failed: calmStatus({ ...base, hasError: true }),
  done: calmStatus({ ...base, recentlyFinished: true, changedFiles: 3 })
};
const TITLES: Record<string, string> = { a: "Fix login", b: "Write docs", c: "Ship it", me: "This one" };
const line = (self: CalmStatus, items: ReturnItem[], changedFiles = 0) => composeReturn(self, items, { threadId: "me", changedFiles, titleOf: (id) => TITLES[id] ?? null });

describe("the 20 second rule", () => {
  it("hops from 20 s on, not at 19.9 s; without Calm UI still only after a minute", () => {
    expect([0, 19_900, 19_999, 20_000, 20_001, 61_000, Number.NaN].map(calmHopsForRun)).toEqual([false, false, false, true, true, true, false]);
    expect([20_000, 60_000, 60_001].map(hopsForRun)).toEqual([false, false, true]);
    expect([CALM_HOP_MIN_RUN_MS, HOP_MIN_RUN_MS]).toEqual([20_000, 60_000]);
  });

  it("leaves the notification, the haptic and the sit where ADR 0048 §14 put them", () => {
    expect(NOTIFY_DONE_AFTER_MS).toBe(60_000);
    const fire = (runMs: number, moment: "done" | "error" | "needs_you" = "done") => shouldFireDesktopNotification({ permission: "granted", enabled: true, lookingAtThread: false, moment, runMs });
    expect([fire(20_000), fire(60_000), fire(60_001)]).toEqual([false, false, true]);
    expect([fire(1000, "error"), fire(1000, "needs_you")]).toEqual([true, true]);
    expect([5000, 5001].map((runMs) => runEndHaptic({ outcome: "done", runMs, foreground: true }) !== null)).toEqual([false, true]);
    expect(COMPANION_TIMING.sitAfterMs).toBeGreaterThan(0);
  });
});

describe("what counts as ended while away", () => {
  const away = { leftAt: T0, seenUntil: 0 };

  it("takes one result per thread, after he left and not told yet", () => {
    const statuses = [status("a", "done-unreviewed", T0 + 1), status("b", "error", T0 + 5), status("c", "needs-you", T0 + 3), status("d", "done-unreviewed", T0 - 1), status("e", "working", T0 + 9), status("f", "idle", T0 + 9)];
    expect(collectReturn(away, statuses, [], NONE).map((i) => [i.threadId, i.outcome])).toEqual([["a", "done"], ["c", "needs-you"], ["b", "failed"]]);
    expect(collectReturn({ leftAt: T0, seenUntil: T0 + 4 }, statuses, [], NONE).map((i) => i.threadId)).toEqual(["b"]);
    expect(collectReturn({ leftAt: null, seenUntil: 0 }, statuses, [], NONE)).toEqual([]);
  });

  it("keeps a run that ended on this page though the hub calls it reviewed, and lets the hub correct it", () => {
    const noted = [item("a", "done", T0 + 10)];
    expect(collectReturn(away, [], noted, NONE)).toEqual([{ ...noted[0], noted: true }]);
    // The hub knows better: it failed, or it waits. Never a success then.
    expect(collectReturn(away, [status("a", "error", T0 + 11)], noted, NONE).map((i) => i.outcome)).toEqual(["failed"]);
    expect(collectReturn(away, [status("a", "needs-you", T0 + 11)], noted, NONE).map((i) => i.outcome)).toEqual(["needs-you"]);
    expect(collectReturn(away, [status("a", "needs-you", T0 - 5)], noted, NONE)).toEqual([]);
    // It works again: no result yet.
    expect(collectReturn(away, [status("a", "working", T0 + 20)], noted, new Set(["a"]))).toEqual([]);
  });

  it("drops a wait that was answered and a failure that was seen elsewhere", () => {
    const items = [item("a", "needs-you"), item("b", "failed"), item("c", "done"), { ...item("d", "failed"), noted: true }];
    const left = (entries: ThreadStatusView[], running: ReadonlyMap<string, number> = new Map()) => stillTrue(items, new Map(entries.map((e) => [e.threadId, e])), running).map((i) => i.threadId);
    expect(left([status("a", "needs-you", T0), status("b", "error", T0)])).toEqual(["a", "b", "c", "d"]);
    expect(left([])).toEqual(["c", "d"]);
    expect(left([status("a", "needs-you", T0)], new Map([["a", T0 + 1], ["d", T0 + 1]]))).toEqual(["c"]);
    // The page still lists the run that gave the result: it stays.
    expect(left([], new Map([["c", T0 - 5000]]))).toEqual(["c", "d"]);
  });
});

describe("one line for all of it", () => {
  it("is the thread's own status when nothing else ended", () => {
    for (const self of Object.values(own)) expect(line(self, [])).toEqual({ status: self, open: null, announce: "" });
    expect(line(idle, [item("me", "done")], 3)).toEqual({ status: own.done, open: null, announce: "Done. 3 files changed" });
    expect(line(own.done, [item("me", "done")], 3)).toEqual({ status: own.done, open: null, announce: "" });
  });

  it("names a single result and counts several, the worst first", () => {
    expect(line(idle, [item("a", "done")])).toMatchObject({ status: { kind: "done", text: "Done · Fix login" }, open: "a", announce: "Done. Fix login" });
    expect(line(idle, [item("a", "failed")])).toMatchObject({ status: { kind: "failed", text: "Failed · Fix login" }, open: "a" });
    expect(line(idle, [item("a", "needs-you")])).toMatchObject({ status: { kind: "needs-you", text: "Needs you · Fix login" }, open: "a" });
    expect(line(idle, [item("a", "done"), item("b", "done")])).toMatchObject({ status: { kind: "done", text: "2 done while you were away" }, open: "b" });
    expect(line(idle, [item("me", "done"), item("b", "done")]).status.text).toBe("2 done while you were away");
    // His own run ended in view a moment ago: that one was not while he was away.
    expect(line(own.done, [item("a", "done")]).status.text).toBe("2 done");
    expect(line(idle, [item("a", "done"), item("b", "failed"), item("c", "needs-you")])).toMatchObject({ status: { kind: "needs-you", text: "1 needs you · 1 failed · 1 done" }, open: "c", announce: "1 needs you, 1 failed, 1 done" });
    expect(line(idle, [item("a", "needs-you"), item("b", "needs-you")])).toMatchObject({ status: { text: "2 need you" }, open: "a" });
  });

  it("never buries the thread's own question, and keeps the step of a run in view", () => {
    for (const others of [[item("a", "done")], [item("a", "failed"), item("b", "done")], [item("a", "needs-you")]]) {
      const { status: s, open } = line(own.asks, others);
      expect([s.kind, s.text.startsWith("Needs you · Which port? · "), open]).toEqual(["needs-you", true, null]);
      const working = line(own.working, others);
      expect([working.status.kind, working.status.text]).toEqual(["working", "Working"]);
      expect(working.status.extra).toBeTruthy();
      expect(working.open).not.toBeNull();
    }
    expect(line(own.asks, [item("a", "needs-you"), item("b", "done")]).status.text).toBe("Needs you · Which port? · 1 more needs you · 1 done");
    expect(line(own.working, [item("a", "needs-you"), item("b", "done")]).status.extra).toBe("1 needs you · 1 done");
  });

  it("puts a wait elsewhere before a failure here, and a failure here before a success elsewhere", () => {
    expect(line(own.failed, [item("a", "needs-you")])).toMatchObject({ status: { kind: "needs-you", text: "1 needs you · 1 failed" }, open: "a" });
    expect(line(own.failed, [item("a", "done")])).toMatchObject({ status: { kind: "failed", text: "Failed · Run stopped · 1 done" }, open: null });
    expect(line(own.failed, [item("a", "failed")]).status.text).toBe("Failed · Run stopped · 1 more failed");
  });

  it("never reads as a success, and never animates, when anything failed or waits", () => {
    const outcomes: ReturnOutcome[] = ["needs-you", "failed", "done"];
    let mixed = 0;
    for (const self of Object.values(own)) {
      for (const a of outcomes) for (const b of [...outcomes, null]) {
        const items = [item("a", a), ...(b ? [item("b", b)] : [])];
        const { status: s } = line(self, items);
        const clean = items.every((i) => i.outcome === "done") && (self.kind === "idle" || self.kind === "done");
        expect(s.kind === "done", `${self.kind} + ${a} + ${b}`).toBe(clean);
        expect(returnAnimates({ id: "r", awayMs: MIN, items }, s.kind)).toBe(clean);
        // A wait is always in the line.
        if (items.some((i) => i.outcome === "needs-you")) expect(`${s.text} ${s.extra ?? ""}`).toMatch(/needs? you/i);
        if (!clean) mixed += 1;
      }
    }
    expect(mixed).toBeGreaterThan(40);
  });

  it("reads out only what is new, though the line has all of it", () => {
    const { status: s, announce } = line(idle, [{ ...item("a", "failed"), told: true }, item("b", "done")]);
    expect([s.text, announce]).toEqual(["1 failed · 1 done", "Done. Write docs"]);
  });

  it("says nothing about a thread he cannot open", () => {
    expect(line(idle, [item("gone", "done")])).toEqual({ status: idle, open: null, announce: "" });
  });

  it("animates a return within two hours, and only says a later one", () => {
    const back = (awayMs: number): ReturnResult => ({ id: "r", awayMs, items: [item("a", "done")] });
    expect([MIN, RETURN_ANIMATES_MS, RETURN_ANIMATES_MS + 1, 30 * HOUR].map((ms) => returnAnimates(back(ms), "done"))).toEqual([true, true, false, false]);
    expect(line(idle, back(30 * HOUR).items).status.text).toBe("Done · Fix login");
  });
});

describe("leaving and coming back", () => {
  let store: Map<string, string>;
  let storage: boolean;
  let focus: boolean;
  let hidden: boolean;
  let handlers: Map<string, Set<(e: unknown) => void>>;
  let hub: ThreadStatusView[];
  let offline: number;
  let told: ReturnResult[];
  let uninstall: () => void;
  let stops: Array<() => void>;
  const fire = (type: string) => [...(handlers.get(type) ?? [])].forEach((fn) => fn({ isTrusted: true, type, target: null }));
  const look = (on: boolean) => {
    focus = on;
    fire(on ? "focus" : "blur");
  };
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const open = () => {
    const watch = watchReturn(
      async (): Promise<ReturnActivity> => {
        if (offline > 0) {
          offline -= 1;
          throw new Error("offline");
        }
        return { statuses: hub, running: new Set(hub.filter((s) => s.status === "working").map((s) => s.threadId)) };
      },
      (r) => told.push(r)
    );
    stops.push(watch.stop);
    return watch;
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: T0 });
    store = new Map([["calmUi", "1"]]);
    storage = true;
    focus = true;
    hidden = false;
    handlers = new Map();
    hub = [];
    offline = 0;
    told = [];
    stops = [];
    const listen = {
      addEventListener: (type: string, fn: (e: unknown) => void) => void handlers.set(type, (handlers.get(type) ?? new Set()).add(fn)),
      removeEventListener: (type: string, fn: (e: unknown) => void) => void handlers.get(type)?.delete(fn)
    };
    const doc = { ...listen, documentElement: { dataset: {} }, activeElement: null, get visibilityState() { return hidden ? "hidden" : "visible"; }, get hidden() { return hidden; }, hasFocus: () => focus, getAnimations: () => [] };
    const win = {
      ...listen,
      document: doc,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => undefined,
      getSelection: () => ({ rangeCount: 0, isCollapsed: true }),
      localStorage: {
        getItem: (k: string) => {
          if (!storage && k === AWAY_KEY) throw new Error("no storage");
          return store.get(k) ?? null;
        },
        setItem: (k: string, v: string) => {
          if (!storage) throw new Error("no storage");
          store.set(k, v);
        }
      }
    };
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", doc);
    writeAway({ leftAt: null, seenUntil: 0 });
    resetFlourishSignals();
    uninstall = installMotionGovernor(win as unknown as Window);
  });
  afterEach(() => {
    for (const stop of stops) stop();
    uninstall();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("tells three completions as one result, once, however often he comes and goes", async () => {
    open();
    await pass(1000);
    look(false);
    await pass(10 * MIN);
    hub = [status("a", "done-unreviewed", T0 + 2 * MIN), status("b", "done-unreviewed", T0 + 3 * MIN), status("c", "error", T0 + 4 * MIN)];
    look(true);
    await pass(10);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ id: `return:${T0 + 1000}`, awayMs: 10 * MIN });
    expect(told[0]!.items.map((i) => i.outcome)).toEqual(["done", "done", "failed"]);
    for (let i = 0; i < 5; i += 1) {
      look(false);
      await pass(5000);
      look(true);
      await pass(5000);
    }
    expect(told, "the same results are not news twice").toHaveLength(1);
  });

  it("is told once across a reload and a second window", async () => {
    const first = open();
    look(false);
    await pass(5 * MIN);
    hub = [status("a", "done-unreviewed", T0 + MIN)];
    open();
    look(true);
    await pass(10);
    expect(told, "two windows, one return").toHaveLength(1);
    // A reload: the page goes, the next one opens in front.
    fire("pagehide");
    first.stop();
    open();
    await pass(10_000);
    expect(told).toHaveLength(1);
  });

  it("counts a closed window as being away: opening it again is the return", async () => {
    open();
    await pass(1000);
    fire("pagehide");
    // The page is gone without another word; the next one reads the record.
    const record = store.get(AWAY_KEY)!;
    for (const stop of stops.splice(0)) stop();
    store.set(AWAY_KEY, record);
    await pass(3 * HOUR);
    hub = [status("a", "done-unreviewed", T0 + HOUR)];
    open();
    await pass(10);
    expect(told).toHaveLength(1);
    expect(returnAnimates(told[0]!, "done"), "beyond two hours the line alone says it").toBe(false);
  });

  it("says nothing about what ended in view, and nothing at all without news", async () => {
    const watch = open();
    hub = [status("a", "done-unreviewed", T0)];
    watch.note("a", "done");
    await pass(5000);
    look(false);
    await pass(MIN);
    look(true);
    await pass(10);
    expect(told).toEqual([]);
  });

  it("remembers a run that ended in an unfocused window, whatever the hub calls it by then", async () => {
    const watch = open();
    look(false);
    await pass(30_000);
    watch.note("a", "done");
    await pass(30_000);
    look(true);
    await pass(10);
    expect(told[0]?.items).toEqual([{ threadId: "a", outcome: "done", at: T0 + 30_000, noted: true }]);
  });

  it("asks again when the hub is not up yet, and keeps the result when he leaves before it answers", async () => {
    open();
    look(false);
    await pass(MIN);
    hub = [status("a", "done-unreviewed", T0 + 1000)];
    offline = 2;
    look(true);
    await pass(500);
    expect(told).toEqual([]);
    look(false);
    await pass(MIN);
    offline = 1;
    look(true);
    await pass(1100);
    expect(told).toHaveLength(1);
    expect(told[0]!.id, "away since he first left").toBe(`return:${T0}`);
  });

  it("tells it once without storage too", async () => {
    storage = false;
    open();
    look(false);
    await pass(MIN);
    hub = [status("a", "done-unreviewed", T0 + 1000)];
    look(true);
    await pass(10);
    look(false);
    await pass(1000);
    look(true);
    await pass(10);
    expect(told).toHaveLength(1);
  });

  it("a burst of twelve completions on a return is one clip, and six returns a day at most", async () => {
    let clips = 0;
    let cards = 0;
    for (let back = 0; back < 40; back += 1) {
      const before = clips;
      const ask = (effect: "return-card" | "finish-hop" | "finish-nod", event: string) => {
        const { granted } = askFlourish(effect, { event });
        if (granted) clips += 1;
        if (granted && effect !== "finish-nod") cards += 1;
        return granted;
      };
      if (!ask("return-card", `return:${back}`)) ask("finish-nod", `return:${back}`);
      for (let run = 0; run < 12; run += 1) {
        await pass(80);
        if (!ask("finish-hop", `${back}:${run}`)) ask("finish-nod", `${back}:${run}`);
      }
      expect(clips - before, `return ${back}`).toBe(1);
      await pass(31 * MIN);
    }
    // 40 returns in about 20 hours: six big moments, the rest are nods.
    expect([cards, clips]).toEqual([6, 40]);
  });

  it("plays the card once per return, and holds it like any big moment", async () => {
    expect(askFlourish("return-card", { event: "return:1" }).granted).toBe(true);
    expect(askFlourish("return-card", { event: "return:1" }).held).toBe("repeat");
    await pass(MIN);
    expect(askFlourish("return-card", { event: "return:2" }).held).toBe("cooldown");
    // The nod is what is left, and the hop shares the same limits.
    expect(askFlourish("finish-nod", { event: "return:2" }).granted).toBe(true);
    await pass(MIN);
    expect(askFlourish("finish-hop", { event: "run" }).held).toBe("cooldown");
  });
});
