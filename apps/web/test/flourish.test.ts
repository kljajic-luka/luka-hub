import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeededRandom } from "../src/mascot/rig/life.ts";
import {
  askFlourish,
  FLOURISH_KEY,
  installMotionGovernor,
  markLastFlourish,
  noteScrolling,
  noteTyping,
  readFlourishBook,
  resetFlourishSignals,
  setPowerSaving,
  watchDecorationHold
} from "../src/motion/governor.ts";
import { calmStatus } from "../src/utils/calmStatus.ts";
import {
  ANNOYING_WINDOW_MS,
  BIG_MOMENT_GAP_MS,
  BIG_MOMENTS_PER_DAY,
  createFlourishBook,
  decideFlourish,
  FLOURISH_NAMES,
  FLOURISHES,
  markAnnoying,
  type FlourishBook,
  type FlourishContext,
  type FlourishHold,
  type FlourishRule
} from "../src/utils/companionPolicy.ts";
import { allowSound, resetSoundLimiter } from "../src/utils/sounds.ts";
import { allowHaptic, resetHapticLimiter } from "../src/utils/haptics.ts";

/** ADR 0066 slice 02: the limits every optional effect obeys, and the news they never touch. */

const MIN = 60_000;
const HOUR = 60 * MIN;
const calm = (now: number, over: Partial<FlourishContext> = {}): FlourishContext => ({
  now,
  companion: "on",
  reducedMotion: false,
  hidden: false,
  focused: true,
  powerSaving: false,
  lastTypedAt: null,
  lastScrolledAt: null,
  selecting: false,
  keyboard: false,
  ...over
});
const HOP = FLOURISHES["finish-hop"];
const NOD = FLOURISHES["finish-nod"];
const ASK = FLOURISHES["needs-you-sound"];

describe("one effect at a time", () => {
  it("holds decoration for every freeze, and says which", () => {
    const cases: Array<[Partial<FlourishContext>, FlourishHold]> = [
      [{ lastTypedAt: 98_600 }, "typing"],
      [{ lastScrolledAt: 97_100 }, "reading"],
      [{ selecting: true }, "selecting"],
      [{ hidden: true }, "hidden"],
      [{ focused: false }, "unfocused"],
      [{ powerSaving: true }, "power"],
      [{ keyboard: true }, "keyboard"],
      [{ reducedMotion: true }, "reduce-motion"],
      [{ companion: "quiet" }, "companion"],
      [{ companion: "off" }, "companion"]
    ];
    for (const [over, held] of cases) {
      expect(decideFlourish(createFlourishBook(), "finish-nod", NOD, calm(100_000, over), { event: "r" }).held, held).toBe(held);
      // The same moment never holds an alert.
      expect(decideFlourish(createFlourishBook(), "needs-you-sound", ASK, calm(100_000, over), { event: "q" }).granted, held).toBe(true);
    }
    // 1.5 s after a key and 3 s after a scroll it may move again.
    expect(decideFlourish(createFlourishBook(), "finish-nod", NOD, calm(100_000, { lastTypedAt: 98_500, lastScrolledAt: 97_000 }), { event: "r" }).granted).toBe(true);
  });

  it("an alert without a name is never taken for a repeat", () => {
    let book = createFlourishBook();
    for (let i = 0; i < 5; i += 1) {
      const v = decideFlourish(book, "failed-tap", FLOURISHES["failed-tap"], calm(i * 200, { lastTypedAt: i * 200 }));
      expect(v.granted).toBe(true);
      book = v.book;
    }
  });

  it("the done sound ignores the visual freezes and keeps its own cooldown", () => {
    const rule = FLOURISHES["done-sound"];
    const first = decideFlourish(createFlourishBook(), "done-sound", rule, calm(0, { focused: false, hidden: true, companion: "off" }), { event: "a" });
    expect(first.granted).toBe(true);
    expect(decideFlourish(first.book, "done-sound", rule, calm(4000), { event: "b" }).held).toBe("cooldown");
    expect(decideFlourish(first.book, "done-sound", rule, calm(10_000), { event: "b" }).granted).toBe(true);
  });

  it("a big moment needs a real event and plays once for it (no streaks, ledger D15)", () => {
    expect(decideFlourish(createFlourishBook(), "finish-hop", HOP, calm(0)).held).toBe("no-event");
    const first = decideFlourish(createFlourishBook(), "finish-hop", HOP, calm(0), { event: "run-1" });
    expect(first.granted).toBe(true);
    expect(decideFlourish(first.book, "finish-hop", HOP, calm(HOUR), { event: "run-1" }).held).toBe("repeat");
    // What is remembered: times and counts of effects. Nothing that counts days in a row.
    expect(Object.keys(first.book).sort()).toEqual(["big", "counts", "events", "last", "latest", "variant"]);
  });

  it("one finish, one celebration: the nod shares the hop's cooldown", () => {
    const hop = decideFlourish(createFlourishBook(), "finish-hop", HOP, calm(0), { event: "a" });
    expect(decideFlourish(hop.book, "finish-nod", NOD, calm(2000), { event: "b" }).held).toBe("cooldown");
    const nod = decideFlourish(createFlourishBook(), "finish-nod", NOD, calm(0), { event: "a" });
    expect(decideFlourish(nod.book, "finish-hop", HOP, calm(2000), { event: "b" }).held).toBe("cooldown");
  });

  it("the raised hand waves three times per question", () => {
    let book = createFlourishBook();
    const granted: boolean[] = [];
    for (let i = 0; i < 5; i += 1) {
      const v = decideFlourish(book, "needs-you-wave", FLOURISHES["needs-you-wave"], calm(i * 20_000), { event: "q1" });
      book = v.book;
      granted.push(v.granted);
    }
    expect(granted).toEqual([true, true, true, false, false]);
    expect(decideFlourish(book, "needs-you-wave", FLOURISHES["needs-you-wave"], calm(200_000), { event: "q2" }).granted).toBe(true);
  });

  it("a tap on Soot at rest is one small squash: not a big moment, not in Quiet, Off or Reduce Motion (F22)", () => {
    const BOOP = FLOURISHES["rest-boop"];
    expect(BOOP).toMatchObject({ channel: "visual", tier: "small" });
    let book = createFlourishBook();
    const taps = [0, 400, 1_600, 1_700, 3_200].map((at) => {
      const v = decideFlourish(book, "rest-boop", BOOP, calm(100_000 + at));
      book = v.book;
      return v.granted;
    });
    // A burst of taps is not a burst of squashes.
    expect(taps).toEqual([true, false, true, false, true]);
    expect(book.big).toEqual([]);
    for (const [over, held] of [[{ companion: "quiet" }, "companion"], [{ companion: "off" }, "companion"], [{ reducedMotion: true }, "reduce-motion"], [{ lastTypedAt: 99_000 }, "typing"]] as Array<[Partial<FlourishContext>, FlourishHold]>) {
      expect(decideFlourish(createFlourishBook(), "rest-boop", BOOP, calm(100_000, over)).held, held).toBe(held);
    }
  });

  it("a held effect costs nothing: it may still play later", () => {
    const held = decideFlourish(createFlourishBook(), "finish-hop", HOP, calm(0, { selecting: true }), { event: "a" });
    expect([held.book.big, held.book.events, held.book.latest]).toEqual([[], [], null]);
    expect(decideFlourish(held.book, "finish-hop", HOP, calm(1000), { event: "a" }).granted).toBe(true);
  });

  it("a clock set back an hour does not freeze Soot for an hour", () => {
    const nod = decideFlourish(createFlourishBook(), "finish-nod", NOD, calm(10 * HOUR), { event: "a" });
    const after = decideFlourish(nod.book, "finish-nod", NOD, calm(9 * HOUR, { lastTypedAt: 10 * HOUR }), { event: "b" });
    expect(after.held).toBe("cooldown");
    expect(decideFlourish(after.book, "finish-nod", NOD, calm(9 * HOUR + 30_000), { event: "c" }).granted).toBe(true);
  });
});

describe("the annoying mark", () => {
  it("counts the last effect once, and only a recent one", () => {
    const book = decideFlourish(createFlourishBook(), "finish-nod", NOD, calm(0), { event: "a" }).book;
    const one = markAnnoying(book, 1000);
    expect([one.effect, one.counted, one.book.counts["finish-nod"]]).toEqual(["finish-nod", true, { fired: 1, annoying: 1, held: {} }]);
    const two = markAnnoying(one.book, 2000);
    expect([two.counted, two.book.counts["finish-nod"]!.annoying]).toEqual([false, 1]);
    expect(markAnnoying(book, ANNOYING_WINDOW_MS + 1).effect).toBeNull();
    expect(markAnnoying(createFlourishBook(), 0).effect).toBeNull();
    // A mark is a count. It changes no limit (the D16 experiment stays rejected).
    expect({ ...one.book, counts: {}, latest: null }).toEqual({ ...book, counts: {}, latest: null });
  });

  it("every effect has a name to show", () => {
    expect(Object.keys(FLOURISH_NAMES).sort()).toEqual(Object.keys(FLOURISHES).sort());
  });
});

// ---- The synthetic day -------------------------------------------------------------------

/** Effects later slices add, at ADR 0066's numbers, so the shared limits are tried across surfaces. */
const PLANNED: Record<string, FlourishRule> = {
  "flag-plant": { channel: "visual", tier: "big", group: "finish", cooldownMs: 30_000 }
};
const RULES: Record<string, FlourishRule> = { ...FLOURISHES, ...PLANNED };

interface Ask {
  at: number;
  effect: string;
  event?: string;
}
interface Day {
  asks: Ask[];
  keys: number[];
  scrolls: number[];
  selecting: Array<[number, number]>;
  away: Array<[number, number]>;
  hidden: Array<[number, number]>;
  power: Array<[number, number]>;
  questions: string[];
  failures: string[];
}

const DAY_START = Date.UTC(2026, 11, 14, 8);

/** Eight hours: four agents finishing on top of each other, questions, failures and merges around typing, reading and breaks. */
function syntheticDay(seed: number): Day {
  const random = createSeededRandom(seed);
  const between = (lo: number, hi: number) => lo + random() * (hi - lo);
  const end = DAY_START + 8 * HOUR;
  const day: Day = { asks: [], keys: [], scrolls: [], selecting: [], away: [], hidden: [], power: [[DAY_START + 5 * HOUR, DAY_START + 5.75 * HOUR]], questions: [], failures: [] };

  // Luka's hands: a burst of typing, a read, a selection, sometimes a break.
  for (let t = DAY_START; t < end; ) {
    for (const stop = t + between(5000, 40_000); t < stop; t += between(90, 700)) day.keys.push(t);
    t += between(1000, 20_000);
    for (const stop = t + between(3000, 25_000); t < stop; t += between(50, 900)) day.scrolls.push(t);
    if (random() < 0.3) {
      const from = t;
      t += between(2000, 12_000);
      day.selecting.push([from, t]);
    }
    t += between(5000, 60_000);
    if (random() < 0.12) {
      const from = t;
      t += between(MIN, 25 * MIN);
      (random() < 0.5 ? day.away : day.hidden).push([from, t]);
    }
  }

  const finish = (at: number, id: string) => {
    for (const effect of ["finish-hop", "finish-nod", "finish-tap", "done-sound"]) day.asks.push({ at, effect, event: id });
  };
  for (let thread = 0; thread < 4; thread += 1) {
    for (let t = DAY_START + between(0, 3 * MIN), run = 0; t < end; run += 1) {
      const id = `t${thread}:r${run}`;
      day.asks.push({ at: t, effect: "sent-sound", event: id });
      t += between(8000, 9 * MIN);
      const roll = random();
      if (roll < 0.2) {
        day.questions.push(id);
        // The stream, the poll and a reconnect all deliver the same question.
        for (const late of [0, 40, 5000]) day.asks.push({ at: t + late, effect: "needs-you-sound", event: id });
        const answered = between(5000, 4 * MIN);
        for (let w = 0; w < answered; w += 20_000) day.asks.push({ at: t + w, effect: "needs-you-wave", event: id });
        t += answered;
      } else if (roll < 0.35) {
        day.failures.push(id);
        for (const late of [0, 1500]) day.asks.push({ at: t + late, effect: "failed-tap", event: id });
      } else {
        finish(t, id);
        if (random() < 0.3) finish(t + 900, id); // redelivered
      }
      t += between(2000, 2 * MIN);
    }
  }
  // Batches: four agents done in the same second, five merges in a minute.
  for (let h = 0.5; h < 8; h += 0.5) for (let i = 0; i < 4; i += 1) finish(DAY_START + h * HOUR + i * 220, `batch${h}:${i}`);
  for (let h = 1; h < 8; h += 1.5) for (let i = 0; i < 5; i += 1) day.asks.push({ at: DAY_START + h * HOUR + i * 12_000, effect: "flag-plant", event: `pr${h}:${i}` });
  for (const [, back] of [...day.away, ...day.hidden]) {
    // Back again: the card, and the nod when it is used up. The late ends of the runs land on top.
    for (const effect of ["return-card", "finish-nod"]) day.asks.push({ at: back + 200, effect, event: `back${back}` });
    for (let i = 0; i < 3; i += 1) finish(back + 250 + i * 40, `late${back}:${i}`);
  }
  for (let t = DAY_START; t < end; t += between(20_000, 70_000)) day.asks.push({ at: t, effect: "fidget" });
  day.asks = day.asks.filter((a) => a.at < end).sort((a, b) => a.at - b.at);
  return day;
}

const inside = (spans: Array<[number, number]>, t: number) => spans.some(([from, to]) => t >= from && t < to);
const lastBefore = (times: number[], t: number) => {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo ? times[lo - 1]! : null;
};

interface Played extends Ask {
  variant: string | null;
}

function replay(day: Day, seed: number) {
  const random = createSeededRandom(seed ^ 0xabcdef);
  let book: FlourishBook = createFlourishBook();
  const played: Played[] = [];
  const held: Array<Ask & { why: FlourishHold }> = [];
  for (const ask of day.asks) {
    const ctx = calm(ask.at, {
      focused: !inside(day.away, ask.at),
      hidden: inside(day.hidden, ask.at),
      powerSaving: inside(day.power, ask.at),
      selecting: inside(day.selecting, ask.at),
      lastTypedAt: lastBefore(day.keys, ask.at),
      lastScrolledAt: lastBefore(day.scrolls, ask.at)
    });
    const v = decideFlourish(book, ask.effect, RULES[ask.effect]!, ctx, { event: ask.event, random });
    // As a reload or a second tab would: through storage, between every two asks.
    book = JSON.parse(JSON.stringify(v.book)) as FlourishBook;
    if (v.granted) played.push({ ...ask, variant: v.variant });
    else held.push({ ...ask, why: v.held! });
  }
  return { played, held, book };
}

describe.each([1, 2, 3, 4, 5, 6, 7, 8])("an eight-hour day, seed %i", (seed) => {
  const day = syntheticDay(seed);
  const { played, held, book } = replay(day, seed);
  const of = (effect: string) => played.filter((p) => p.effect === effect);
  const big = played.filter((p) => RULES[p.effect]!.tier === "big");
  const visual = played.filter((p) => RULES[p.effect]!.channel === "visual");

  it("is a hard enough day to prove anything", () => {
    // Without limits: dozens of big moments, and effects landing under his hands.
    const bigAsks = day.asks.filter((a) => RULES[a.effect]!.tier === "big");
    expect(bigAsks.length).toBeGreaterThan(60);
    expect(day.keys.length).toBeGreaterThan(5000);
    expect(day.questions.length).toBeGreaterThan(8);
    expect(day.failures.length).toBeGreaterThan(5);
    const reasons = new Set(held.map((h) => h.why));
    for (const why of ["repeat", "typing", "reading", "selecting", "unfocused", "hidden", "power", "cooldown", "cap"] as const) expect([...reasons], why).toContain(why);
    // And it is not silence: every kind of effect played.
    for (const effect of ["finish-hop", "finish-nod", "needs-you-wave", "finish-tap", "sent-sound", "done-sound", "fidget"]) expect(of(effect).length, effect).toBeGreaterThan(0);
  });

  it("plays at most six big moments, at least 30 minutes apart, whatever the surface", () => {
    expect(big.length).toBeGreaterThan(0);
    expect(big.length).toBeLessThanOrEqual(BIG_MOMENTS_PER_DAY);
    for (let i = 1; i < big.length; i += 1) expect(big[i]!.at - big[i - 1]!.at).toBeGreaterThanOrEqual(BIG_MOMENT_GAP_MS);
  });

  it("never moves under his hands, out of sight or on low power", () => {
    for (const p of played.filter((q) => ["visual", "haptic"].includes(RULES[q.effect]!.channel) && RULES[q.effect]!.tier !== "alert")) {
      expect(day.keys.some((k) => k <= p.at && p.at - k < 1500), `${p.effect} while typing`).toBe(false);
      expect(day.scrolls.some((s) => s <= p.at && p.at - s < 3000), `${p.effect} while reading`).toBe(false);
      for (const spans of [day.selecting, day.away, day.hidden, day.power]) expect(inside(spans, p.at), p.effect).toBe(false);
    }
  });

  it("never repeats a variant back to back, and uses the whole pool", () => {
    const variants = of("fidget").map((p) => p.variant);
    for (let i = 1; i < variants.length; i += 1) expect(variants[i]).not.toBe(variants[i - 1]);
    expect(new Set(variants).size).toBe(8);
  });

  it("a batch of finishes or merges is one celebration", () => {
    const celebrations = visual.filter((p) => RULES[p.effect]!.group === "finish");
    for (let i = 1; i < celebrations.length; i += 1) expect(celebrations[i]!.at - celebrations[i - 1]!.at).toBeGreaterThanOrEqual(30_000);
    const done = of("done-sound");
    for (let i = 1; i < done.length; i += 1) expect(done[i]!.at - done[i - 1]!.at).toBeGreaterThanOrEqual(10_000);
  });

  it("loses no alert and rings none twice", () => {
    const first = (effect: string, id: string) => day.asks.find((a) => a.effect === effect && a.event === id)?.at;
    for (const [effect, ids] of [["needs-you-sound", day.questions], ["failed-tap", day.failures]] as const) {
      const due = ids.filter((id) => first(effect, id) !== undefined);
      // Each one once, at the moment it was first asked for: never late, whatever Luka was doing.
      expect(of(effect).map((p) => [p.event, p.at])).toEqual(due.map((id) => [id, first(effect, id)!] as const).sort((a, b) => a[1] - b[1]));
      expect(held.filter((h) => h.effect === effect).every((h) => h.why === "repeat")).toBe(true);
    }
  });

  it("counts every answer it gave", () => {
    for (const effect of Object.keys(RULES)) {
      const count = book.counts[effect];
      expect(count?.fired ?? 0, effect).toBe(of(effect).length);
      expect(Object.values(count?.held ?? {}).reduce((a, n) => a + n, 0), effect).toBe(held.filter((h) => h.effect === effect).length);
    }
  });
});

it("the status line never asks: the same words with every effect used up", () => {
  const base = { activity: [], hasError: false, errorRecoverable: false, pendingQuestions: 0, question: null, isPendingGrok: false, recentlyFinished: false, changedFiles: 2, offer: null };
  // `calmStatus` takes the run and nothing else, so no limit can reach it.
  expect(calmStatus({ ...base, streaming: false, recentlyFinished: true }).kind).toBe("done");
  expect(calmStatus({ ...base, streaming: false, hasError: true }).kind).toBe("failed");
  expect(calmStatus({ ...base, streaming: false, pendingQuestions: 1 }).kind).toBe("needs-you");
});

describe("alerts beside other effects", () => {
  it("a sound just before does not swallow needs you; a tap just before does not swallow a failure", () => {
    resetSoundLimiter();
    resetHapticLimiter();
    expect([allowSound(1000), allowSound(1040, true), allowSound(1080, true), allowSound(1080)]).toEqual([true, true, false, false]);
    expect([allowHaptic("light", 1000), allowHaptic("error", 1040), allowHaptic("warning", 1080), allowHaptic("success", 1100)]).toEqual([true, true, false, false]);
  });
});

// ---- The live half: signals, storage, the switch ------------------------------------------

describe("the governor in a page", () => {
  let store: Map<string, string>;
  let broken: "no" | "write" | "all";
  let focus: boolean;
  let hidden: boolean;
  let selection: { rangeCount: number; isCollapsed: boolean };
  let handlers: Map<string, Array<(e: unknown) => void>>;
  let uninstall: () => void;
  const fire = (type: string, e: Record<string, unknown> = {}) => handlers.get(type)?.forEach((fn) => fn({ isTrusted: true, type, target: null, ...e }));

  beforeEach(() => {
    vi.useFakeTimers({ now: DAY_START });
    store = new Map([["calmUi", "1"]]);
    broken = "no";
    focus = true;
    hidden = false;
    selection = { rangeCount: 0, isCollapsed: true };
    handlers = new Map();
    const listen = {
      addEventListener: (type: string, fn: (e: unknown) => void) => void handlers.set(type, [...(handlers.get(type) ?? []), fn]),
      removeEventListener: (type: string, fn: (e: unknown) => void) => void handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn))
    };
    const doc = { ...listen, documentElement: { dataset: {} }, activeElement: null, get visibilityState() { return hidden ? "hidden" : "visible"; }, hasFocus: () => focus, getAnimations: () => [] };
    const win = {
      ...listen,
      document: doc,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => undefined,
      getSelection: () => selection,
      localStorage: {
        getItem: (k: string) => {
          if (broken === "all" && k === FLOURISH_KEY) throw new Error("no storage");
          return store.get(k) ?? null;
        },
        setItem: (k: string, v: string) => {
          if (broken !== "no") throw new Error("no storage");
          store.set(k, v);
        }
      }
    };
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", doc);
    resetFlourishSignals();
    uninstall = installMotionGovernor(win as unknown as Window);
  });
  afterEach(() => {
    uninstall();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const pass = (ms: number) => vi.advanceTimersByTime(ms);

  it("with Calm UI off everything plays as before and nothing is written", () => {
    store.set("calmUi", "0");
    noteTyping();
    for (let i = 0; i < 20; i += 1) expect(askFlourish("finish-hop", { event: `r${i}` }).granted).toBe(true);
    expect(store.has(FLOURISH_KEY)).toBe(false);
  });

  it("keeps one cap across a reload and a second tab", () => {
    expect(askFlourish("finish-hop", { event: "a" }).granted).toBe(true);
    resetFlourishSignals();
    pass(20 * MIN);
    expect(askFlourish("finish-hop", { event: "b" }).held).toBe("cooldown");
    for (let i = 0; i < 5; i += 1) {
      pass(31 * MIN);
      expect(askFlourish("finish-hop", { event: `c${i}` }).granted).toBe(true);
    }
    pass(31 * MIN);
    expect(askFlourish("finish-hop", { event: "seventh" }).held).toBe("cap");
    expect(askFlourish("needs-you-sound", { event: "q" }).granted).toBe(true);
  });

  it("keeps the cap in memory when storage refuses", () => {
    broken = "write";
    expect(askFlourish("finish-hop", { event: "a" }).granted).toBe(true);
    pass(1000);
    expect(askFlourish("finish-hop", { event: "b" }).held).toBe("cooldown");
    broken = "all";
    expect(askFlourish("needs-you-sound", { event: "q" }).granted).toBe(true);
  });

  it("if the limits themselves break, alerts still sound and decoration stays still", () => {
    vi.stubGlobal("document", { get visibilityState(): string { throw new Error("gone"); } });
    expect(askFlourish("needs-you-sound", { event: "q" }).granted).toBe(true);
    expect(askFlourish("finish-hop", { event: "a" }).granted).toBe(false);
  });

  it("junk in storage is a fresh start, not a crash", () => {
    for (const junk of ["{", "7", "null", '{"big":"x","events":3}']) {
      store.set(FLOURISH_KEY, junk);
      expect(askFlourish("stroll").granted, junk).toBe(true);
    }
  });

  it("knows typing in a field from a shortcut, and paste or dictation as typing", () => {
    const field = { tagName: "TEXTAREA" };
    fire("keydown", { key: "a", target: field });
    expect(askFlourish("stroll").held).toBe("typing");
    pass(1500);
    expect(askFlourish("stroll").granted).toBe(true);
    fire("input", { target: field });
    expect(askFlourish("stroll").held).toBe("typing");
    pass(1500);
    fire("keydown", { key: "Shift", target: field });
    expect(askFlourish("stroll").granted).toBe(true);
  });

  it("freezes after a scroll by hand, not when the page follows a reply", () => {
    fire("scroll");
    expect(askFlourish("stroll").granted).toBe(true);
    for (const [type, e] of [["wheel", {}], ["touchmove", {}], ["keydown", { key: "PageDown", target: { tagName: "BODY" } }]] as const) {
      fire(type, e);
      expect(askFlourish("stroll").held, type).toMatch(/reading|keyboard/);
      pass(3000);
      expect(askFlourish("stroll").granted, type).toBe(true);
    }
    // A flick scrolls on after the finger lifts; a drag on the scrollbar holds the pointer down.
    fire("touchend");
    pass(2000);
    fire("scroll");
    expect(askFlourish("stroll").held).toBe("reading");
    pass(3000);
    fire("pointerdown");
    fire("scroll");
    expect(askFlourish("stroll").held).toBe("reading");
    fire("pointerup");
    pass(3000);
    fire("scroll");
    expect(askFlourish("stroll").granted).toBe(true);
  });

  it("reads focus, selection and power as they are at that moment", () => {
    focus = false;
    expect(askFlourish("stroll").held).toBe("unfocused");
    focus = true;
    selection = { rangeCount: 1, isCollapsed: false };
    expect(askFlourish("stroll").held).toBe("selecting");
    selection = { rangeCount: 1, isCollapsed: true };
    setPowerSaving(true);
    expect(askFlourish("stroll").held).toBe("power");
    setPowerSaving(false);
    expect(askFlourish("stroll").granted).toBe(true);
  });

  it("tells what moves by itself to stop and start on the same rules, with no polling", () => {
    const told: Array<FlourishHold | null> = [];
    const unwatch = watchDecorationHold((hold) => told.push(hold));
    const news = () => told.splice(0);
    expect(news()).toEqual([null]);
    expect(vi.getTimerCount()).toBe(0);

    focus = false;
    fire("blur");
    focus = true;
    fire("focus");
    hidden = true;
    fire("visibilitychange");
    hidden = false;
    fire("visibilitychange");
    expect(news()).toEqual(["unfocused", null, "hidden", null]);
    selection = { rangeCount: 1, isCollapsed: false };
    fire("selectionchange");
    selection = { rangeCount: 1, isCollapsed: true };
    fire("selectionchange");
    setPowerSaving(true);
    setPowerSaving(false);
    expect(news()).toEqual(["selecting", null, "power", null]);

    // Typing on: one hold from the first key until 1.5 s after the last.
    for (let i = 0; i < 20; i += 1) {
      noteTyping();
      pass(200);
    }
    expect(news()).toEqual(["typing"]);
    pass(1299);
    expect(news()).toEqual([]);
    pass(2);
    expect(news()).toEqual([null]);
    // A scroll during typing outlasts it.
    noteTyping();
    noteScrolling();
    pass(1501);
    expect(news()).toEqual(["typing", "reading"]);
    pass(1500);
    expect(news()).toEqual([null]);
    expect(vi.getTimerCount()).toBe(0);

    noteTyping();
    unwatch();
    expect(vi.getTimerCount()).toBe(0);
    setPowerSaving(true);
    expect(news()).toEqual(["typing"]);
  });

  it("marks the last effect by name, once, and keeps only the count", () => {
    expect(markLastFlourish()).toBe("No effect in the last 10 minutes");
    askFlourish("finish-nod", { event: "a" });
    expect(markLastFlourish()).toBe("Marked Soot's nod as annoying");
    expect(markLastFlourish()).toBe("Already marked Soot's nod");
    expect(readFlourishBook().counts["finish-nod"]).toEqual({ fired: 1, annoying: 1, held: {} });
  });
});
