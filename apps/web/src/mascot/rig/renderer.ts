// Canvas renderer for the pixel buddy. Not Rive: a small layered renderer that
// plays the same rig and motion spec the Rive project (design/mascot/rive)
// is generated from, with the same inputs: state, stateChanged, reducedMotion,
// boop and gaze, plus the seeded idle-life shuffle bag and mood moments.
//
// It draws into a 64 x 64 canvas, one art pixel per canvas pixel, at whole
// pixel positions only; CSS scales the canvas by a whole number with
// image-rendering: pixelated. Nothing runs between key frames: after each
// draw it sets one timer for the next frame where the pose changes, so an
// idle buddy redraws a few times a second at most and not at all while
// hidden, off-screen or in a window that is not focused.
//
// With Calm UI on (ADR 0066 slice 03) it takes a `clock`: every buddy then shares one 8 fps
// timer (scheduler.ts), rests completely when no agent is at work, and stands still for as long
// as the page's one decision says so (`watchDecorationHold` in motion/governor.ts).
//
// At rest on that clock the full-size buddy lives (ADR 0066 slice 07, idle.ts): it blinks,
// breathes, glances, fidgets, follows the pointer and falls asleep, exactly as the approved mock.
// A finish is one clip on the same clock (slice 09, `playFinish`), then Soot stands still, pleased.
import atlasUrl from "./atlas.png";
import {
  advanceIdleLife,
  createIdleLife,
  idleOps,
  idlePoseAt,
  idleStillPose,
  isNight,
  msToNightChange,
  nextFidgetInTurn,
  nextIdleChange,
  resetIdleLife,
  settleIdleLife,
  type IdleLife
} from "./idle.ts";
import { PLEASED_POSE, finishPose, finishTicks, type Fidget, type FinishClip, type IdlePose } from "./idleSpec.ts";
import {
  createLifeDirector,
  nextLifeEventFrame,
  resetLifeForState,
  stepLifeDirector,
  type IdleBehaviour,
  type LifeDirectorState
} from "./life.ts";
import {
  BLINK_CLIPS,
  BLINK_SLOW_CLIP,
  FPS,
  FRAME_MS,
  TICK_BLINKS,
  TICK_FRAMES,
  TICK_MS,
  WORKING_STATES,
  type BlinkClip,
  type Gaze,
  type MomentKind,
  type RigState
} from "./motion.ts";
import { HOME_ART, RIG_ART, type RigArt } from "./parts.ts";
import { canBlink, drawOps, nextChange, type DrawOp, type RigTimeline } from "./pose.ts";
import type { RigClock } from "./scheduler.ts";

let atlasPromise: Promise<HTMLImageElement> | null = null;

/** Loads atlas.png once for every buddy on the page. */
export function loadRigAtlas(): Promise<HTMLImageElement> {
  if (!atlasPromise) {
    atlasPromise = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("mascot atlas failed to load"));
      img.src = atlasUrl;
    }).catch((err: unknown) => {
      atlasPromise = null;
      throw err;
    });
  }
  return atlasPromise;
}

export type BuddyMode = "full" | "mini" | "still";

/**
 * With Calm UI on the canvas is this many rig pixels larger than the 64 grid on every side: the
 * mock's sway reaches one art pixel past the left edge, a finish's hop six past the top and the
 * summary card eight past the right.
 */
export const RIG_PAD = 16;
// Fuller's higher tufts need two more art rows at the peak of the finish hop.
export const HOME_PAD = 20;

/** A finish asked for a moment before its state arrives waits this long for it, then is dropped. */
const FINISH_WAIT_MS = 500;

/**
 * Why a buddy on the shared clock holds still. `still`: it can be seen, so news (a question,
 * the end of a run) draws its still pose once. `unseen`: nothing is drawn until it can be seen again.
 */
export type BuddyHold = "still" | "unseen" | null;

type BlinkKind = "single" | "double" | "slow";
const FRAME_BLINKS: Record<BlinkKind, BlinkClip> = { single: BLINK_CLIPS[0], double: BLINK_CLIPS[1], slow: BLINK_SLOW_CLIP };

export interface PixelBuddyControls {
  boop(): void;
  blink(double?: boolean): void;
  slowBlink(): void;
  triggerMoment(kind: MomentKind): void;
  setCalm(calm: boolean): void;
  /** On the shared clock: his work scene under the reply is on screen, so this Soot stands still. */
  setYielding(yielding: boolean): void;
  setSpeedMultiplier(speed: number): void;
  /** Look somewhere, or null to let the idle life director wander on its own. */
  setGaze(gaze: Gaze | null): void;
  /** At rest on the shared clock: play one fidget now (the mock's "Try a fidget"). */
  playFidget(fidget: Fidget): void;
  /** At rest on the shared clock: fall asleep now (the mock's "Sleep now"). */
  sleepNow(): void;
  /**
   * On the shared clock: play a finish once (slice 09). It shows on the celebrating or the idle
   * pose only, so a question or a failure can never wear it. False when nothing may move.
   */
  playFinish(clip: FinishClip): boolean;
  /** The finish that is playing now, or null. */
  readonly finishing: FinishClip | null;
  /** The pose of its life at rest as last drawn, or null when something else is showing. */
  readonly idlePose: IdlePose | null;
  /** Draw calls since mount, for the Lab's idle-cost readout. */
  readonly draws: number;
  /** Most recent behaviour picked by the idle shuffle bag. */
  readonly lastIdleBehaviour: IdleBehaviour | null;
}

export interface PixelBuddyOptions {
  home?: boolean;
  state: RigState;
  reducedMotion: boolean;
  mode?: BuddyMode;
  speedMultiplier?: number;
  random?: () => number;
  now?: () => number;
  /** The page's shared 8 fps clock. Without it the buddy keeps its own timer, as before Calm UI. */
  clock?: RigClock;
  hold?: BuddyHold;
  /** Transparent rig pixels around the 64 grid, so a sway, a hop and the sleep Z are not cut off. */
  pad?: number;
  /** Local time, for the sleep clock (23:00 to 06:00 sleeps sooner). */
  wallNow?: () => Date;
  /** Which fidget may play now, or null for none. Default: each in turn, as the mock. */
  pickFidget?: (last: Fidget | null) => Fidget | null;
  onIdleBehaviour?: (behaviour: IdleBehaviour) => void;
}

export class PixelBuddy implements PixelBuddyControls {
  private readonly art: RigArt;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly atlas: CanvasImageSource;
  private readonly random: () => number;
  private readonly now: () => number;
  private readonly clock: RigClock | null;
  private hold: BuddyHold;
  private yielding = false;
  private readonly pad: number;
  private readonly wallNow: () => Date;
  private readonly pickFidget: (last: Fidget | null) => Fidget | null;
  /** Its life at rest, while the state is idle on the shared clock. */
  private idle: IdleLife | null = null;
  private cursor: IdleLife["cursor"] = null;
  private shownIdlePose: IdlePose | null = null;
  /** The finish that is playing, from its first frame. */
  private finish: { clip: FinishClip; start: number } | null = null;
  /** A finish whose state has not arrived yet. */
  private queued: { clip: FinishClip; until: number } | null = null;
  private readonly onIdleBehaviour?: (behaviour: IdleBehaviour) => void;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private elapsedFrames = 0;
  private runningSince: number | null = null;
  private speed: number;
  private mode: BuddyMode;
  private onScreen = true;
  private pageVisible = true;
  private windowFocused = true;
  private disposed = false;
  private hostGaze: Gaze | null = null;
  private drawCount = 0;
  private lastSignature = "";
  private t: RigTimeline;
  private life: LifeDirectorState;

  constructor(ctx: CanvasRenderingContext2D, atlas: CanvasImageSource, opts: PixelBuddyOptions) {
    this.art = opts.home ? HOME_ART : RIG_ART;
    this.ctx = ctx;
    this.atlas = atlas;
    this.random = opts.random ?? Math.random;
    const clock = opts.clock ?? null;
    this.clock = clock;
    this.hold = opts.hold ?? null;
    this.pad = opts.pad ?? 0;
    this.wallNow = opts.wallNow ?? (() => new Date());
    this.pickFidget = opts.pickFidget ?? nextFidgetInTurn;
    this.now = clock ? () => clock.now() : (opts.now ?? (() => performance.now()));
    this.onIdleBehaviour = opts.onIdleBehaviour;
    this.mode = opts.mode ?? "full";
    const defaultSpeed = this.mode === "mini" ? 0.5 : 1;
    this.speed = Math.max(0.1, opts.speedMultiplier ?? defaultSpeed);
    const effectiveReduced = opts.reducedMotion || this.mode === "still";
    this.t = {
      state: opts.state,
      frame: 0,
      stateStart: 0,
      entered: false,
      blink: null,
      boopStart: null,
      moment: null,
      calmPose: false,
      gaze: "centre",
      reducedMotion: effectiveReduced,
      ticks: clock !== null
    };
    this.life = createLifeDirector(opts.state, {
      frame: 0,
      reducedMotion: effectiveReduced,
      enabled: this.mode === "full",
      calm: clock !== null,
      random: this.random
    });
    ctx.imageSmoothingEnabled = false;
    this.runningSince = this.shouldRun() ? this.now() : null;
    this.render();
  }

  get draws(): number {
    return this.drawCount;
  }

  get lastIdleBehaviour(): IdleBehaviour | null {
    return this.life.lastBehaviour;
  }

  get idlePose(): IdlePose | null {
    return this.shownIdlePose;
  }

  /** Change state; `animate` plays the enter clip (the stateChanged trigger). */
  setState(state: RigState, animate: boolean): void {
    if (state === this.t.state) return;
    // Held still, only news is worth a draw: a question, the end, the start. Another kind of
    // work is not; the status line has the step, and his pose catches up when he may move.
    const news = !(WORKING_STATES.includes(state) && WORKING_STATES.includes(this.t.state));
    const frame = this.frame();
    this.t = {
      ...this.t,
      state,
      frame,
      stateStart: frame,
      entered: animate,
      boopStart: null,
      blink: null,
      moment: null,
      calmPose: false,
      still: this.resting()
    };
    const queued = this.queued;
    this.queued = null;
    if (!this.takesFinish()) this.finish = null;
    else if (queued && this.now() <= queued.until && !this.resting()) this.finish = { clip: queued.clip, start: frame };
    this.life = resetLifeForState(this.life, state, frame, this.random);
    if (news || !this.resting()) this.render();
  }

  setReducedMotion(reduced: boolean): void {
    const effectiveReduced = reduced || this.mode === "still";
    if (effectiveReduced === this.t.reducedMotion) return;
    const frame = this.frame();
    this.finish = null;
    this.queued = null;
    this.t = {
      ...this.t,
      reducedMotion: effectiveReduced,
      frame,
      stateStart: frame,
      entered: false,
      boopStart: null,
      blink: null,
      moment: null
    };
    this.life = {
      ...this.life,
      reducedMotion: effectiveReduced,
      activeGaze: "centre",
      gazeUntilFrame: null
    };
    this.render();
  }

  setCalm(calm: boolean): void {
    if (calm === Boolean(this.t.calmPose)) return;
    const frame = this.frame();
    this.t = { ...this.t, frame, calmPose: calm, moment: null, blink: null };
    this.render();
  }

  setSpeedMultiplier(speed: number): void {
    const clamped = Math.max(0.1, speed);
    if (clamped === this.speed) return;
    this.commitElapsed();
    this.speed = clamped;
    this.render();
  }

  playFinish(clip: FinishClip): boolean {
    if (!this.clock || this.mode !== "full" || this.disposed || this.t.reducedMotion || this.resting() || this.unseen()) return false;
    if (!this.takesFinish()) {
      this.queued = { clip, until: this.now() + FINISH_WAIT_MS };
      return true;
    }
    this.finish = { clip, start: this.frame() };
    this.render();
    return true;
  }

  get finishing(): FinishClip | null {
    return this.finish?.clip ?? null;
  }

  private takesFinish(): boolean {
    return this.t.state === "celebrating" || this.t.state === "idle";
  }

  boop(): void {
    if (this.t.reducedMotion || this.disposed || this.resting()) return;
    if (this.pleased()) {
      if (!this.finish) this.playFinish("nod");
      return;
    }
    const frame = this.frame();
    this.t = { ...this.t, frame, boopStart: frame, blink: null };
    this.render();
  }

  blink(double = false): void {
    this.playBlink(double ? "double" : "single");
  }

  slowBlink(): void {
    this.playBlink("slow");
  }

  private playBlink(kind: BlinkKind): void {
    if (this.t.reducedMotion || !canBlink(this.t.state, this.art) || this.resting()) return;
    const frame = this.frame();
    if (this.livesAtRest() && this.idle) {
      // At rest there is one blink: the mock's.
      if (this.idle.asleepAt === null) this.idle = { ...this.idle, blinkAt: this.msAt(frame) };
      this.render();
      return;
    }
    this.t = { ...this.t, frame, blink: { start: frame, ...this.blinkClip(kind) } };
    this.render();
  }

  private blinkClip(kind: BlinkKind): BlinkClip {
    return (this.clock ? TICK_BLINKS : FRAME_BLINKS)[kind];
  }

  triggerMoment(kind: MomentKind): void {
    if (this.t.reducedMotion || this.disposed || this.resting()) return;
    const frame = this.frame();
    this.t = { ...this.t, frame, calmPose: false, moment: { kind, start: frame } };
    this.render();
  }

  setGaze(gaze: Gaze | null): void {
    this.hostGaze = gaze;
    this.render();
  }

  playFidget(fidget: Fidget): void {
    if (!this.idle || this.resting()) return;
    const now = this.msAt(this.frame());
    this.idle = { ...resetIdleLife(this.idle, now), fidget, fidgetAt: now, lastFidget: fidget };
    this.render();
  }

  sleepNow(): void {
    if (!this.idle || this.resting()) return;
    const now = this.msAt(this.frame());
    this.idle = { ...resetIdleLife(this.idle, now), asleepAt: now };
    this.render();
  }

  /**
   * Luka typed, clicked or scrolled: the idle time starts over and a sleeping Soot wakes.
   * Held still (he is typing), nothing is drawn for it: Soot is awake when the hold ends.
   */
  noteInput(): void {
    if (!this.idle) return;
    this.idle = resetIdleLife(this.idle, this.msAt(this.frame()));
    if (!this.resting()) this.render();
  }

  /**
   * Where the eyes look for the pointer (`cursorGaze` in idle.ts), or null when it is out of
   * reach. The host reads the pointer at most every 250 ms; the eyes move on the next tick.
   */
  setCursor(cursor: IdleLife["cursor"]): void {
    if (cursor?.dx === this.cursor?.dx && cursor?.dy === this.cursor?.dy) return;
    this.cursor = cursor;
    if (!this.clock || !this.idle || this.resting() || this.unseen()) return;
    this.clock.wake(this, this.now() + TICK_MS, () => this.render());
  }

  setOnScreen(onScreen: boolean): void {
    const wasUnseen = this.unseen();
    this.onScreen = onScreen;
    this.updateRunning();
    this.catchUp(wasUnseen);
  }

  setPageVisible(visible: boolean): void {
    this.pageVisible = visible;
    this.updateRunning();
  }

  /** The window is no longer key (or the app is in the background): hold the pose. */
  setWindowFocused(focused: boolean): void {
    this.windowFocused = focused;
    this.updateRunning();
  }

  /** On the shared clock: the page's one decision on whether decoration may move. */
  setHold(hold: BuddyHold): void {
    if (hold === this.hold) return;
    const wasUnseen = this.unseen();
    this.hold = hold;
    this.updateRunning();
    this.catchUp(wasUnseen);
  }

  setYielding(yielding: boolean): void {
    if (yielding === this.yielding) return;
    this.yielding = yielding;
    this.updateRunning();
  }

  /** It came into view while still held: show what changed meanwhile. */
  private catchUp(wasUnseen: boolean): void {
    if (wasUnseen && !this.unseen() && this.resting()) this.render();
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }

  // --- clock -------------------------------------------------------------------

  /** Held still on the shared clock. The old timer keeps its own rules. */
  private resting(): boolean {
    return this.clock !== null && this.runningSince === null;
  }

  private unseen(): boolean {
    return this.clock !== null && (!this.onScreen || this.hold === "unseen");
  }

  private shouldRun(): boolean {
    if (this.disposed || !this.onScreen) return false;
    return this.clock ? this.hold === null && !this.yielding : this.pageVisible && this.windowFocused;
  }

  private framesIn(ms: number): number {
    const frames = this.clock ? Math.round(ms / TICK_MS) * TICK_FRAMES : ms / FRAME_MS;
    return Math.max(0, frames) * this.speed;
  }

  private commitElapsed(): void {
    if (this.runningSince === null) return;
    const now = this.now();
    this.elapsedFrames += this.framesIn(now - this.runningSince);
    this.runningSince = now;
  }

  private exactFrame(): number {
    return this.elapsedFrames + (this.runningSince === null ? 0 : this.framesIn(this.now() - this.runningSince));
  }

  private frame(): number {
    return this.clock ? this.exactFrame() : Math.floor(this.exactFrame());
  }

  private updateRunning(): void {
    const shouldRun = this.shouldRun();
    if (shouldRun && this.runningSince === null) {
      this.runningSince = this.now();
      this.t = { ...this.t, still: false };
      this.render();
    } else if (!shouldRun && this.runningSince !== null) {
      this.commitElapsed();
      this.runningSince = null;
      this.clearTimer();
      if (!this.clock || this.disposed) return;
      // It stops where it stands, but never with its eyes shut or a hand half raised.
      this.t = { ...this.t, blink: null, moment: null, boopStart: null };
      this.finish = null;
      this.queued = null;
      if (this.idle) this.idle = settleIdleLife(this.idle);
      this.render();
    }
  }

  private clearTimer(): void {
    this.clock?.cancel(this);
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  // --- events, draw, schedule ------------------------------------------------------

  private runEvents(frame: number): void {
    if (this.t.reducedMotion || this.t.calmPose) return;
    const { director, event } = stepLifeDirector(this.life, frame, this.random);
    this.life = director;
    if (!event) return;

    if (event.blink && canBlink(this.t.state, this.art) && this.t.boopStart === null) {
      this.t = { ...this.t, blink: { start: frame, ...this.blinkClip(event.blink) } };
    }
    if (event.moment) {
      this.t = { ...this.t, moment: { kind: event.moment, start: frame } };
    }
    if (event.behaviour) {
      this.onIdleBehaviour?.(event.behaviour);
    }
  }

  /** Idle on the shared clock at full size: Soot lives (idle.ts) instead of only resting. */
  private livesAtRest(): boolean {
    return this.clock !== null && this.mode === "full" && this.t.state === "idle" && !this.t.reducedMotion && !this.t.calmPose && this.hostGaze === null;
  }

  /** A finish on the shared clock at full size: the mock's poses, not the old loop. */
  private pleased(): boolean {
    return this.clock !== null && this.mode === "full" && this.t.state === "celebrating" && !this.t.reducedMotion && !this.t.calmPose;
  }

  /** A frame as milliseconds of the buddy's own clock. */
  private msAt(frame: number): number {
    return Math.round((frame * 1000) / FPS);
  }

  private render(): void {
    if (this.disposed) return;
    this.clearTimer();
    // Nobody can see it: the next look at it draws what is true then.
    if (this.unseen()) return;
    const frame = this.frame();
    const resting = this.resting();
    const step = this.finish ? Math.floor((frame - this.finish.start) / TICK_FRAMES + 1e-6) : 0;
    if (this.finish && step >= finishTicks(this.finish.clip)) this.finish = null;
    if (this.finish || this.pleased()) {
      this.idle = null;
      this.shownIdlePose = null;
      this.t = { ...this.t, frame };
      this.draw(idleOps(this.finish ? finishPose(this.finish.clip, step) : PLEASED_POSE, this.art));
      if (this.finish) this.wakeAt(this.finish.start + (step + 1) * TICK_FRAMES);
      return;
    }
    const lives = this.livesAtRest();
    if (!lives) this.idle = null;
    else if (!this.idle) this.idle = createIdleLife(this.msAt(frame));
    if (!resting && !lives) this.runEvents(frame);
    const gaze = this.hostGaze ?? this.life.activeGaze;
    this.t = { ...this.t, frame, gaze };
    const nextPose = nextChange(this.t, this.art);
    let next = nextPose ?? Infinity;
    // An enter clip, a boop or a wave plays first; then its life at rest goes on.
    if (this.idle && nextPose === null) {
      const now = this.msAt(frame);
      this.idle = { ...this.idle, cursor: this.cursor };
      if (resting) {
        this.shownIdlePose = idleStillPose(this.idle);
      } else {
        const wall = this.wallNow();
        this.idle = advanceIdleLife(this.idle, now, { random: this.random, night: isNight(wall), pickFidget: this.pickFidget });
        this.shownIdlePose = idlePoseAt(this.idle, now);
        next = (nextIdleChange(this.idle, now, msToNightChange(wall) * this.speed) * FPS) / 1000;
      }
      this.draw(idleOps(this.shownIdlePose, this.art));
    } else {
      this.shownIdlePose = null;
      this.draw(drawOps(this.t, this.art));
      if (!this.idle) {
        const nextLife = this.t.calmPose ? null : nextLifeEventFrame(this.life);
        next = Math.min(next, nextLife ?? Infinity);
      }
    }
    this.wakeAt(next);
  }

  /** Draw again at this frame, unless it is held still or nothing is due. */
  private wakeAt(next: number): void {
    if (this.runningSince === null) return;
    if (!Number.isFinite(next)) return;
    const framesAway = Math.max(0, next - this.exactFrame());
    if (this.clock) {
      const ticks = Math.max(1, Math.ceil(framesAway / (TICK_FRAMES * this.speed) - 1e-6));
      this.clock.wake(this, this.now() + ticks * TICK_MS, () => this.render());
      return;
    }
    const delayMs = (framesAway * FRAME_MS) / this.speed;
    this.timer = setTimeout(() => this.render(), delayMs + 1);
  }

  private draw(ops: DrawOp[]): void {
    const signature = ops.map((o) => `${o.part}:${o.x}:${o.y}:${o.row ?? ""}`).join("|");
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;
    const { ctx, pad } = this;
    ctx.clearRect(0, 0, this.art.grid + 2 * pad, this.art.grid + 2 * pad);
    for (const op of ops) {
      const p = this.art.parts[op.part];
      if (!p) continue;
      const row = op.row ?? 0;
      const rows = op.rows ?? p.h;
      ctx.drawImage(this.atlas, p.sx, p.sy + row, p.w, rows, op.x + pad, op.y + pad, p.w, rows);
    }
    this.drawCount++;
  }
}
