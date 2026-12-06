// Canvas renderer for the pixel buddy. Not Rive: a small layered renderer that
// plays the same rig and motion spec the Rive project (design/mascot/rive)
// is generated from, with the same inputs: state, stateChanged, reducedMotion,
// boop and gaze.
//
// It draws into a 64 x 64 canvas, one art pixel per canvas pixel, at whole
// pixel positions only; CSS scales the canvas by a whole number with
// image-rendering: pixelated. Nothing runs between key frames: after each
// draw it sets one timer for the next frame where the pose changes, so an
// idle buddy redraws a few times a second at most and not at all while
// hidden or off-screen.
import atlasUrl from "./atlas.png";
import {
  BLINK_CLIPS,
  BLINK_WAITS,
  FRAME_MS,
  GAZE_WANDER,
  GAZE_WANDER_STATES,
  pickWeighted,
  type Gaze,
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

export interface PixelBuddyControls {
  boop(): void;
  blink(double?: boolean): void;
  /** Look somewhere, or null to let the eyes wander on their own. */
  setGaze(gaze: Gaze | null): void;
  /** Draw calls since mount, for the Lab's idle-cost readout. */
  readonly draws: number;
}

export interface PixelBuddyOptions {
  state: RigState;
  reducedMotion: boolean;
  random?: () => number;
  now?: () => number;
}

export class PixelBuddy implements PixelBuddyControls {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly atlas: CanvasImageSource;
  private readonly random: () => number;
  private readonly now: () => number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private elapsedMs = 0;
  private runningSince: number | null = null;
  private onScreen = true;
  private pageVisible = true;
  private disposed = false;
  private hostGaze: Gaze | null = null;
  private wanderGaze: Gaze = "centre";
  private wanderAt = 0;
  private blinkAt = 0;
  private drawCount = 0;
  private lastSignature = "";
  private t: RigTimeline;

  constructor(ctx: CanvasRenderingContext2D, atlas: CanvasImageSource, opts: PixelBuddyOptions) {
    this.ctx = ctx;
    this.atlas = atlas;
    this.random = opts.random ?? Math.random;
    this.now = opts.now ?? (() => performance.now());
    this.t = {
      state: opts.state,
      frame: 0,
      stateStart: 0,
      entered: false,
      blink: null,
      boopStart: null,
      gaze: "centre",
      reducedMotion: opts.reducedMotion
    };
    this.blinkAt = this.waitFrames();
    this.wanderAt = this.between(GAZE_WANDER.centre);
    ctx.imageSmoothingEnabled = false;
    this.runningSince = this.now();
    this.render();
  }

  get draws(): number {
    return this.drawCount;
  }

  /** Change state; `animate` plays the enter clip (the stateChanged trigger). */
  setState(state: RigState, animate: boolean): void {
    if (state === this.t.state) return;
    const frame = this.frame();
    this.t = { ...this.t, state, frame, stateStart: frame, entered: animate, boopStart: null, blink: null };
    this.wanderGaze = "centre";
    this.wanderAt = frame + this.between(GAZE_WANDER.centre);
    this.render();
  }

  setReducedMotion(reduced: boolean): void {
    if (reduced === this.t.reducedMotion) return;
    const frame = this.frame();
    this.t = { ...this.t, reducedMotion: reduced, frame, stateStart: frame, entered: false, boopStart: null, blink: null };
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
    this.blinkAt = frame + clip.duration + this.waitFrames();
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

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }

  // --- clock -------------------------------------------------------------------

  private frame(): number {
    const ms = this.elapsedMs + (this.runningSince === null ? 0 : this.now() - this.runningSince);
    return Math.floor(ms / FRAME_MS);
  }

  private updateRunning(): void {
    const shouldRun = this.onScreen && this.pageVisible && !this.disposed;
    if (shouldRun && this.runningSince === null) {
      this.runningSince = this.now();
      this.render();
    } else if (!shouldRun && this.runningSince !== null) {
      this.elapsedMs += this.now() - this.runningSince;
      this.runningSince = null;
      this.clearTimer();
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private between([lo, hi]: readonly [number, number]): number {
    return Math.round(lo + this.random() * (hi - lo));
  }

  private waitFrames(): number {
    return pickWeighted(BLINK_WAITS, this.random());
  }

  // --- events, draw, schedule ------------------------------------------------------

  private runEvents(frame: number): void {
    if (this.t.reducedMotion) return;
    if (frame >= this.blinkAt) {
      if (canBlink(this.t.state) && this.t.boopStart === null) {
        const clip = pickWeighted(
          BLINK_CLIPS.map((c) => [c, c.weight] as const),
          this.random()
        );
        this.t = { ...this.t, blink: { start: frame, eyes: clip.eyes, duration: clip.duration } };
        this.blinkAt = frame + clip.duration + this.waitFrames();
      } else {
        this.blinkAt = frame + this.waitFrames();
      }
    }
    if (frame >= this.wanderAt) {
      if (this.wanderGaze === "centre" && GAZE_WANDER_STATES.includes(this.t.state)) {
        const targets = GAZE_WANDER.targets;
        this.wanderGaze = targets[Math.floor(this.random() * targets.length)] ?? "centre";
        this.wanderAt = frame + this.between(GAZE_WANDER.look);
      } else {
        this.wanderGaze = "centre";
        this.wanderAt = frame + this.between(GAZE_WANDER.centre);
      }
    }
  }

  private render(): void {
    if (this.disposed) return;
    this.clearTimer();
    const frame = this.frame();
    this.runEvents(frame);
    const gaze = this.hostGaze ?? (GAZE_WANDER_STATES.includes(this.t.state) ? this.wanderGaze : "centre");
    this.t = { ...this.t, frame, gaze };
    this.draw();
    if (this.runningSince === null) return;
    const nextPose = nextChange(this.t);
    const events = this.t.reducedMotion ? [] : [this.blinkAt, this.hostGaze ? Infinity : this.wanderAt];
    const next = Math.min(nextPose ?? Infinity, ...events);
    if (!Number.isFinite(next)) return;
    const delay = Math.max(0, next * FRAME_MS - (this.elapsedMs + this.now() - this.runningSince));
    this.timer = setTimeout(() => this.render(), delay + 1);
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
