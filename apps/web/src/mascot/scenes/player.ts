import { sceneMoves, type SootScene } from "../../utils/sootScene.ts";
import type { BuddyHold } from "../rig/renderer.ts";
import { BURST_MAX_MS, type RigClock } from "../rig/scheduler.ts";

/** How long each scene moves for one event. Every one ends well inside the five-second ceiling. */
export function sceneMs(scene: SootScene): number {
  switch (scene.kind) {
    case "read": return 2000;
    case "edit": return 3590;
    case "build": return 3440;
    case "terminal": return 1580;
    case "ci": return 750;
    case "background": return scene.update ? 2400 : 4070;
    case "needs": return 500;
    case "success": return 1250;
    default: return 0;
  }
}

export interface SceneFrame {
  scene: SootScene;
  /** Seconds into the movement, or null for the still pose it ends in. */
  at: number | null;
  /** The scene before this one, for a step along the CI checkpoints. */
  from: SootScene | null;
  /** Movements of this subject so far, so the runner comes back from the side he ran to. */
  laps: number;
}

/** The pause after a movement, and the longest it grows to while news keeps coming. */
const REST_MS = 1500;
const REST_MAX_MS = 24_000;
/** Quiet for this long after a movement: the next one gets the short pause again. */
const CALM_MS = 10_000;
const SEEN_MAX = 300;

/**
 * Plays one movement for each new event of a scene and then stands still (ADR 0077).
 *
 * - An event moves Soot once: the first scene it is given, a repeat, a late one and a redraw are
 *   shown still. News that comes during a movement waits; however much comes, it is one movement.
 * - Between two movements there is a pause with nothing drawn. It doubles while news of the same
 *   work keeps coming, so a command that prints all day is not a loop; other work starts over.
 * - A hold (typing, reading, another window, low power) ends a movement on its last pose for good.
 */
export class ScenePlayer {
  private shown: SootScene | null = null;
  private from: SootScene | null = null;
  private next: SootScene | null = null;
  private laps = 0;
  private playing = false;
  /** When the drawing began, across a scene that was cut off for another. */
  private since = 0;
  private again = false;
  private endedAt = Number.NEGATIVE_INFINITY;
  private rest = REST_MS;
  private dirty = false;
  private readonly seen = new Set<string>();

  constructor(
    private readonly clock: RigClock,
    private readonly draw: (frame: SceneFrame) => void,
    private hold: BuddyHold,
    private readonly time: () => number = () => performance.now()
  ) {}

  get moving(): boolean {
    return this.playing;
  }

  /** `still`: what is already there when the slot opens, or a page that must not move at all. */
  show(scene: SootScene, still = false): void {
    const previous = this.next ?? this.shown;
    const fresh = !this.seen.has(scene.event);
    if (fresh) {
      this.seen.add(scene.event);
      if (this.seen.size > SEEN_MAX) this.seen.delete(this.seen.values().next().value!);
    }
    const moves = fresh && !still && this.hold === null && sceneMoves(previous, scene);
    // A short thought must not cut a movement off: the plain pose follows when it ends.
    if (this.playing && (scene.kind === "working" || scene.kind === this.shown!.kind)) {
      this.again = moves || (this.again && scene.kind === this.shown!.kind);
      this.next = scene;
      return;
    }
    if (!fresh && scene.event === this.shown?.event && scene.ci === this.shown.ci) return;
    // Other work took over: it moves at once when both fit under the ceiling.
    const fits = this.playing && this.time() - this.since + sceneMs(scene) <= BURST_MAX_MS;
    this.stop();
    this.put(scene);
    if (!moves) return this.still();
    if (fits) return this.play(this.since);
    if (this.time() < this.endedAt + this.rest) {
      this.still();
      this.queue();
    } else this.play();
  }

  setHold(hold: BuddyHold): void {
    if (hold === this.hold) return;
    this.hold = hold;
    if (hold !== null) {
      const cut = this.playing;
      this.again = false;
      this.stop();
      if (cut) this.settle();
    } else if (this.dirty) this.still();
  }

  /** The size, the theme or the art changed: the same picture again. */
  redraw(): void {
    if (this.shown && !this.playing) this.still();
  }

  dispose(): void {
    this.clock.cancel(this);
    this.playing = false;
  }

  private put(scene: SootScene): void {
    if (scene.subject !== this.shown?.subject) {
      this.laps = 0;
      this.rest = REST_MS;
    }
    this.from = this.shown;
    this.shown = scene;
    this.next = null;
  }

  private play(since = this.time()): void {
    const scene = this.shown!;
    const total = sceneMs(scene);
    this.playing = true;
    this.since = since;
    this.again = false;
    this.laps += 1;
    const doubled = Math.min(REST_MAX_MS, this.rest * 2);
    this.rest = this.laps === 1 || this.time() - this.endedAt - this.rest > CALM_MS ? REST_MS : doubled;
    this.clock.burst(this, (elapsed) => {
      if (elapsed >= total) this.finish();
      else this.draw({ scene: this.shown!, at: elapsed / 1000, from: this.from, laps: this.laps });
    }, () => this.finish());
  }

  private finish(): void {
    const again = this.again;
    this.stop();
    this.settle();
    if (again) this.queue();
  }

  /** One movement is owed. It starts after the pause, if its scene is still the one shown. */
  private queue(): void {
    const subject = this.shown!.subject;
    this.clock.wake(this, this.endedAt + this.rest, () => {
      if (this.hold === null && this.shown?.subject === subject && !this.playing) this.play();
    });
  }

  private stop(): void {
    this.clock.cancel(this);
    if (!this.playing) return;
    this.playing = false;
    this.endedAt = this.time();
  }

  private settle(): void {
    if (this.next) this.put(this.next);
    this.still();
  }

  private still(): void {
    this.dirty = this.hold === "unseen";
    if (!this.dirty && this.shown) this.draw({ scene: this.shown, at: null, from: null, laps: this.laps });
  }
}
