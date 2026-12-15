// Soot's life at rest on the shared clock (ADR 0066 decision 4, slice 07): the schedule of the
// approved mock's Idle C, as an alarm. Pure: the renderer asks what to draw at a time and when
// to look again, so nothing runs between two changes.
//
// Times are milliseconds on the buddy's own clock, which only runs while it may move. `idle` is
// the time since Luka's last input (or since Soot came to rest), as in the mock.
import {
  BREATH_B,
  FIDGETS,
  IDLE_TICK_MS,
  IDLE_TIMING,
  REST_POSE,
  SLEEP_POSE,
  baseKey,
  blinkEyes,
  fidgetPose,
  sleepZ,
  zPlace,
  type Fidget,
  type IdlePose
} from "./idleSpec.ts";
import { RIG_ART, type RigArt } from "./parts.ts";
import type { DrawOp } from "./pose.ts";

const T = IDLE_TIMING;
const NEVER = Number.NEGATIVE_INFINITY;

export interface IdleLife {
  /** When the idle time last started from zero. */
  idleStart: number;
  /** In idle time: when the next one is due. */
  nextBlink: number;
  nextGlance: number;
  nextFidget: number;
  blinkAt: number;
  glanceAt: number;
  fidgetAt: number;
  fidget: Fidget | null;
  /** The last fidget played, so the built-in picker moves on. */
  lastFidget: Fidget | null;
  /** When it fell asleep, or null while awake. */
  asleepAt: number | null;
  /** Where the eyes look for the pointer, or null when it is out of reach. */
  cursor: { dx: number; dy: number } | null;
}

export function createIdleLife(now: number): IdleLife {
  return {
    idleStart: now,
    nextBlink: T.firstBlinkMs,
    nextGlance: T.firstGlanceMs,
    nextFidget: T.firstFidgetMs,
    blinkAt: NEVER,
    glanceAt: NEVER,
    fidgetAt: NEVER,
    fidget: null,
    lastFidget: null,
    asleepAt: null,
    cursor: null
  };
}

/** Luka did something: the idle time starts over and Soot is awake. */
export function resetIdleLife(life: IdleLife, now: number): IdleLife {
  return { ...createIdleLife(now), lastFidget: life.lastFidget, cursor: life.cursor };
}

/** Held still: whatever was playing is dropped, not saved up for later. Sleep and the idle time stay. */
export function settleIdleLife(life: IdleLife): IdleLife {
  return { ...life, blinkAt: NEVER, glanceAt: NEVER, fidgetAt: NEVER, fidget: null };
}

/** 23:00 to 06:00 local time. */
export function isNight(at: Date): boolean {
  const hour = at.getHours();
  return hour >= T.nightFromHour || hour < T.nightToHour;
}

/** Milliseconds until the sleep clock next changes (23:00 or 06:00 local time). */
export function msToNightChange(at: Date): number {
  const next = new Date(at);
  const hour = at.getHours();
  const target = hour >= T.nightFromHour || hour < T.nightToHour ? T.nightToHour : T.nightFromHour;
  next.setHours(target, 0, 0, 0);
  if (next.getTime() <= at.getTime()) next.setDate(next.getDate() + 1);
  return next.getTime() - at.getTime();
}

export const sleepAfterMs = (night: boolean): number => (night ? T.sleepAfterNightMs : T.sleepAfterMs);

/** The mock's own order: each fidget in turn. The app asks the flourish limits instead. */
export function nextFidgetInTurn(last: Fidget | null): Fidget {
  return FIDGETS[(last === null ? 0 : FIDGETS.indexOf(last) + 1) % FIDGETS.length]!;
}

export interface IdleEnv {
  random: () => number;
  night: boolean;
  /** Which fidget plays now, or null when it must not (the flourish limits said no). */
  pickFidget: (last: Fidget | null) => Fidget | null;
}

const between = (range: readonly [number, number] | readonly number[], r: number): number => range[0]! + r * (range[1]! - range[0]!);

/** Starts what is due at `now`: a blink, a glance, a fidget, sleep. Asleep, nothing is due. */
export function advanceIdleLife(life: IdleLife, now: number, env: IdleEnv): IdleLife {
  if (life.asleepAt !== null) return life;
  const idle = now - life.idleStart;
  let next = life;
  if (idle >= next.nextBlink) next = { ...next, blinkAt: now, nextBlink: idle + between(T.blinkGapMs, env.random()) };
  if (idle >= next.nextGlance) next = { ...next, glanceAt: now, nextGlance: idle + between(T.glanceGapMs, env.random()) };
  if (idle >= next.nextFidget) {
    next = { ...next, nextFidget: idle + between(T.fidgetGapMs, env.random()) };
    // Sleep wins the tick it starts on, so a fidget that could not show is not asked for.
    const fidget = idle >= sleepAfterMs(env.night) ? null : env.pickFidget(next.lastFidget);
    if (fidget) next = { ...next, fidget, fidgetAt: now, lastFidget: fidget };
  }
  if (idle >= sleepAfterMs(env.night)) next = { ...next, asleepAt: now };
  return next;
}

const ticksSince = (now: number, at: number): number => Math.floor((now - at) / IDLE_TICK_MS);

/** What Soot looks like at `now`. */
export function idlePoseAt(life: IdleLife, now: number): IdlePose {
  if (life.asleepAt !== null) {
    return { ...SLEEP_POSE, z: sleepZ(ticksSince(now, life.asleepAt) % T.sleepCycleTicks) };
  }
  const g = ticksSince(now, life.fidgetAt);
  if (life.fidget && g >= 0 && g < T.fidgetTicks) return fidgetPose(life.fidget, g);
  let eyeDx = now - life.glanceAt < T.glanceMs ? -2 : 0;
  let eyeDy = 0;
  if (life.cursor) ({ dx: eyeDx, dy: eyeDy } = life.cursor);
  const b = ticksSince(now, life.blinkAt);
  return {
    ...REST_POSE,
    eyeDx,
    eyeDy,
    eyes: b >= 0 ? blinkEyes(b) : "open",
    b: now % T.breathEveryMs < T.breathMs ? BREATH_B : REST_POSE.b
  };
}

/**
 * Held still (typing, reading, another window): where it stands, eyes open and both hands
 * down, or asleep without the Z. The eyes stay on the pointer so the hold itself moves nothing.
 */
export function idleStillPose(life: IdleLife): IdlePose {
  if (life.asleepAt !== null) return SLEEP_POSE;
  return life.cursor ? { ...REST_POSE, eyeDx: life.cursor.dx, eyeDy: life.cursor.dy } : REST_POSE;
}

const upToTick = (ms: number): number => Math.ceil(ms / IDLE_TICK_MS) * IDLE_TICK_MS;

/**
 * The next time after `now` when the pose can change or something falls due.
 * `nightChangeIn` is how long until the sleep clock changes (23:00 or 06:00).
 */
export function nextIdleChange(life: IdleLife, now: number, nightChangeIn: number): number {
  if (life.asleepAt !== null) {
    const t = ticksSince(now, life.asleepAt);
    const z = sleepZ(t % T.sleepCycleTicks);
    for (let ahead = 1; ahead <= T.sleepCycleTicks; ahead += 1) {
      if (sleepZ((t + ahead) % T.sleepCycleTicks) !== z) return life.asleepAt + (t + ahead) * IDLE_TICK_MS;
    }
    return Number.POSITIVE_INFINITY;
  }
  const candidates = [
    life.idleStart + upToTick(life.nextBlink),
    life.idleStart + upToTick(life.nextGlance),
    life.idleStart + upToTick(life.nextFidget),
    life.idleStart + T.sleepAfterNightMs,
    life.idleStart + T.sleepAfterMs,
    now + upToTick(nightChangeIn),
    // The breath: in at the top of every 6 s, out 750 ms later.
    now - (now % T.breathEveryMs) + (now % T.breathEveryMs < T.breathMs ? T.breathMs : T.breathEveryMs),
    life.glanceAt + T.glanceMs
  ];
  if (ticksSince(now, life.blinkAt) < T.blinkTicks) candidates.push(now + IDLE_TICK_MS);
  if (life.fidget && ticksSince(now, life.fidgetAt) < T.fidgetTicks) candidates.push(now + IDLE_TICK_MS);
  let next = Number.POSITIVE_INFINITY;
  for (const at of candidates) if (at > now && at < next) next = at;
  return next;
}

/** Where the eyes go for a pointer `x`, `y` CSS pixels from Soot's middle, or null out of reach. */
export function cursorGaze(x: number, y: number): { dx: number; dy: number } | null {
  if (Math.hypot(x, y) >= T.cursorRadiusPx) return null;
  return { dx: Math.abs(x) < T.cursorDeadPx ? 0 : Math.sign(x) * 2, dy: Math.abs(y) < T.cursorDeadPx ? 0 : Math.sign(y) };
}

/** The pose as parts on the 64 grid: body, hands, eyes, and the Z. One art pixel is two. */
export function idleOps(pose: IdlePose, art: RigArt = RIG_ART): DrawOp[] {
  const base = art.idle.bases[baseKey(pose)];
  const eyes = art.idle.eyes[pose.eyes];
  if (!base || !eyes) return [];
  const x = pose.x * 2;
  const y = -pose.y * 2;
  const ops: DrawOp[] = base.ops.map((op) => ({ part: op.part, x: op.x + x, y: op.y + y }));
  ops.push({ part: eyes.part, x: eyes.x + pose.eyeDx * 2 + x, y: eyes.y + (base.eyeY + pose.eyeDy) * 2 + y });
  if (pose.z !== null) {
    const at = zPlace(pose.z);
    const z = art.parts[art.idle.z]!;
    ops.push({ part: art.idle.z, x: z.x + (at.x - zPlace(0).x) * 2, y: z.y + (at.y - zPlace(0).y) * 2 });
  }
  if (pose.card) {
    const card = art.parts[art.idle.card]!;
    ops.push({ part: art.idle.card, x: card.x + x, y: card.y + y });
  }
  return ops;
}
