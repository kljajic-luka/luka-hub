// One clock for every buddy on the page (ADR 0066 slice 03): 8 frames a second, on a grid of
// 125 ms, so two buddies that change together draw in one wake-up.
//
// It is an alarm, not a loop. Each buddy names the tick where its pose changes next; the clock
// keeps one timer for the earliest of them. With nothing asked there is no timer at all.
//
// A work scene may ask for one short smooth burst (ADR 0078). All bursts share one animation
// frame, none draws faster than 60 a second, and the clock itself ends one after five seconds.
import { TICK_MS } from "./motion.ts";

export const BURST_MAX_MS = 5000;
const FRAME_GAP_MS = 12;

export interface RigClock {
  /** The start of the current tick. */
  now(): number;
  /** Runs `fn` once at tick `at`; a new call by the same member replaces its last one. */
  wake(member: object, at: number, fn: () => void): void;
  /** Draws every frame until cancelled: `fn` gets the ms since it began. `end` runs at the ceiling. */
  burst(member: object, fn: (elapsed: number) => void, end: () => void): void;
  cancel(member: object): void;
  /** Members waiting for a tick. 0 means no timer is set. */
  readonly waiting: number;
}

export function createRigClock(time: () => number = () => performance.now()): RigClock {
  const alarms = new Map<object, { at: number; fn: () => void }>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timerAt = Number.POSITIVE_INFINITY;
  let ringing = false;
  const bursts = new Map<object, { start: number; fn: (elapsed: number) => void; end: () => void }>();
  let raf: number | null = null;
  let drawnAt = Number.NEGATIVE_INFINITY;
  const now = () => Math.floor(time() / TICK_MS) * TICK_MS;

  const arm = () => {
    if (ringing) return;
    let next = Number.POSITIVE_INFINITY;
    for (const alarm of alarms.values()) next = Math.min(next, alarm.at);
    if (next === timerAt) return;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    timerAt = next;
    // 1 ms late, so a timer that fires a hair early still lands inside its tick.
    if (Number.isFinite(next)) timer = setTimeout(ring, Math.max(0, next - time()) + 1);
  };
  const ring = () => {
    timer = null;
    timerAt = Number.POSITIVE_INFINITY;
    ringing = true;
    const tick = now();
    try {
      for (const [member, alarm] of [...alarms]) {
        // Read again: one buddy's draw may have cancelled another's.
        if (alarm.at > tick || alarms.get(member) !== alarm) continue;
        alarms.delete(member);
        alarm.fn();
      }
    } finally {
      ringing = false;
      arm();
    }
  };

  const frame = () => {
    raf = null;
    const at = time();
    if (at - drawnAt >= FRAME_GAP_MS) {
      drawnAt = at;
      for (const [member, burst] of [...bursts]) {
        if (bursts.get(member) !== burst) continue;
        if (at - burst.start < BURST_MAX_MS) burst.fn(at - burst.start);
        else {
          bursts.delete(member);
          burst.end();
        }
      }
    }
    if (bursts.size) raf ??= requestAnimationFrame(frame);
  };

  return {
    now,
    burst(member, fn, end) {
      bursts.set(member, { start: time(), fn, end });
      raf ??= requestAnimationFrame(frame);
    },
    wake(member, at, fn) {
      alarms.set(member, { at, fn });
      arm();
    },
    cancel(member) {
      if (bursts.delete(member) && !bursts.size && raf !== null) {
        cancelAnimationFrame(raf);
        raf = null;
      }
      if (alarms.delete(member)) arm();
    },
    get waiting() {
      return alarms.size;
    }
  };
}

let shared: RigClock | null = null;
/** The page's clock. The Mac's sidebar pane is drawn by the same page, so it shares it too. */
export function rigClock(): RigClock {
  return (shared ??= createRigClock());
}
