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
import atlasUrl from "./atlas.png";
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
  FRAME_MS,
  type Gaze,
  type MomentKind,
  type RigState
} from "./motion.ts";
import { RIG_ART } from "./parts.ts";
import { canBlink, drawOps, nextChange, type RigTimeline } from "./pose.ts";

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

export interface PixelBuddyControls {
  boop(): void;
  blink(double?: boolean): void;
  slowBlink(): void;
  triggerMoment(kind: MomentKind): void;
  setCalm(calm: boolean): void;
  setSpeedMultiplier(speed: number): void;
  /** Look somewhere, or null to let the idle life director wander on its own. */
  setGaze(gaze: Gaze | null): void;
  /** Draw calls since mount, for the Lab's idle-cost readout. */
  readonly draws: number;
  /** Most recent behaviour picked by the idle shuffle bag. */
  readonly lastIdleBehaviour: IdleBehaviour | null;
}

export interface PixelBuddyOptions {
  state: RigState;
  reducedMotion: boolean;
  mode?: BuddyMode;
  speedMultiplier?: number;
  random?: () => number;
  now?: () => number;
  onIdleBehaviour?: (behaviour: IdleBehaviour) => void;
}

export class PixelBuddy implements PixelBuddyControls {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly atlas: CanvasImageSource;
  private readonly random: () => number;
  private readonly now: () => number;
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
    this.ctx = ctx;
    this.atlas = atlas;
    this.random = opts.random ?? Math.random;
    this.now = opts.now ?? (() => performance.now());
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
      reducedMotion: effectiveReduced
    };
    this.life = createLifeDirector(opts.state, {
      frame: 0,
      reducedMotion: effectiveReduced,
      enabled: this.mode === "full",
      random: this.random
    });
    ctx.imageSmoothingEnabled = false;
    this.runningSince = this.now();
    this.render();
  }

  get draws(): number {
    return this.drawCount;
  }

  get lastIdleBehaviour(): IdleBehaviour | null {
    return this.life.lastBehaviour;
  }

  /** Change state; `animate` plays the enter clip (the stateChanged trigger). */
  setState(state: RigState, animate: boolean): void {
    if (state === this.t.state) return;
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
      calmPose: false
    };
    this.life = resetLifeForState(this.life, state, frame, this.random);
    this.render();
  }

  setReducedMotion(reduced: boolean): void {
    const effectiveReduced = reduced || this.mode === "still";
    if (effectiveReduced === this.t.reducedMotion) return;
    const frame = this.frame();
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

  boop(): void {
    if (this.t.reducedMotion || this.disposed) return;
    const frame = this.frame();
    this.t = { ...this.t, frame, boopStart: frame, blink: null };
    this.render();
  }

  blink(double = false): void {
    if (this.t.reducedMotion || !canBlink(this.t.state)) return;
    const frame = this.frame();
    const clip = BLINK_CLIPS[double ? 1 : 0];
    this.t = { ...this.t, frame, blink: { start: frame, eyes: clip.eyes, duration: clip.duration } };
    this.render();
  }

  slowBlink(): void {
    if (this.t.reducedMotion || !canBlink(this.t.state)) return;
    const frame = this.frame();
    this.t = {
      ...this.t,
      frame,
      blink: { start: frame, eyes: BLINK_SLOW_CLIP.eyes, duration: BLINK_SLOW_CLIP.duration }
    };
    this.render();
  }

  triggerMoment(kind: MomentKind): void {
    if (this.t.reducedMotion || this.disposed) return;
    const frame = this.frame();
    this.t = { ...this.t, frame, calmPose: false, moment: { kind, start: frame } };
    this.render();
  }

  setGaze(gaze: Gaze | null): void {
    this.hostGaze = gaze;
    this.render();
  }

  setOnScreen(onScreen: boolean): void {
    this.onScreen = onScreen;
    this.updateRunning();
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

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }

  // --- clock -------------------------------------------------------------------

  private commitElapsed(): void {
    if (this.runningSince === null) return;
    const now = this.now();
    const dt = Math.max(0, now - this.runningSince);
    this.elapsedFrames += (dt * this.speed) / FRAME_MS;
    this.runningSince = now;
  }

  private frame(): number {
    const dt = this.runningSince === null ? 0 : Math.max(0, this.now() - this.runningSince);
    return Math.floor(this.elapsedFrames + (dt * this.speed) / FRAME_MS);
  }

  private updateRunning(): void {
    const shouldRun = this.onScreen && this.pageVisible && this.windowFocused && !this.disposed;
    if (shouldRun && this.runningSince === null) {
      this.runningSince = this.now();
      this.render();
    } else if (!shouldRun && this.runningSince !== null) {
      this.commitElapsed();
      this.runningSince = null;
      this.clearTimer();
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  // --- events, draw, schedule ------------------------------------------------------

  private runEvents(frame: number): void {
    if (this.t.reducedMotion || this.t.calmPose) return;
    const { director, event } = stepLifeDirector(this.life, frame, this.random);
    this.life = director;
    if (!event) return;

    if (event.blink && canBlink(this.t.state) && this.t.boopStart === null) {
      if (event.blink === "slow") {
        this.t = {
          ...this.t,
          blink: { start: frame, eyes: BLINK_SLOW_CLIP.eyes, duration: BLINK_SLOW_CLIP.duration }
        };
      } else {
        const clip = BLINK_CLIPS[event.blink === "double" ? 1 : 0];
        this.t = { ...this.t, blink: { start: frame, eyes: clip.eyes, duration: clip.duration } };
      }
    }
    if (event.moment) {
      this.t = { ...this.t, moment: { kind: event.moment, start: frame } };
    }
    if (event.behaviour) {
      this.onIdleBehaviour?.(event.behaviour);
    }
  }

  private render(): void {
    if (this.disposed) return;
    this.clearTimer();
    const frame = this.frame();
    this.runEvents(frame);
    const gaze = this.hostGaze ?? this.life.activeGaze;
    this.t = { ...this.t, frame, gaze };
    this.draw();
    if (this.runningSince === null) return;
    const nextPose = nextChange(this.t);
    const nextLife = this.t.calmPose ? null : nextLifeEventFrame(this.life);
    const next = Math.min(nextPose ?? Infinity, nextLife ?? Infinity);
    if (!Number.isFinite(next)) return;
    const framesAway = Math.max(
      0,
      next - (this.elapsedFrames + ((this.now() - this.runningSince) * this.speed) / FRAME_MS)
    );
    const delayMs = (framesAway * FRAME_MS) / this.speed;
    this.timer = setTimeout(() => this.render(), delayMs + 1);
  }

  private draw(): void {
    const ops = drawOps(this.t);
    const signature = ops.map((o) => `${o.part}:${o.x}:${o.y}:${o.row ?? ""}`).join("|");
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;
    const { ctx } = this;
    ctx.clearRect(0, 0, RIG_ART.grid, RIG_ART.grid);
    for (const op of ops) {
      const p = RIG_ART.parts[op.part];
      if (!p) continue;
      const row = op.row ?? 0;
      const rows = op.rows ?? p.h;
      ctx.drawImage(this.atlas, p.sx, p.sy + row, p.w, rows, op.x, op.y, p.w, rows);
    }
    this.drawCount++;
  }
}
