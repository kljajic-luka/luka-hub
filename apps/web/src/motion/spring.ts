/**
 * Script springs (ADR 0048 E1). One place starts them, so every one of them
 *   - takes its duration and bounce from the tokens (`{ type: "spring", visualDuration, bounce }`),
 *   - is instant when a key press caused it (principle P7) and under Reduce Motion,
 *   - can be caught mid-flight and keeps its velocity (principle P8): the value is a Motion
 *     `MotionValue`, so a new target or a grab starts from where it is and how fast it moves.
 */
import { animate, motionValue, type MotionValue } from "motion";
import { keyboardTriggered, prefersReducedMotion } from "./governor.ts";
import { springToken, type SpringName } from "./tokens.ts";

/** Springs running right now. The craft gate reads it after key presses: it must be 0. */
let running = 0;

declare global {
  interface Window {
    __lukaMotion?: { running: () => number };
  }
}
if (typeof window !== "undefined") window.__lukaMotion = { running: () => running };

export function runningSprings(): number {
  return running;
}

export interface SpringValue {
  value: MotionValue<number>;
  /** Springs to `target`; resolves true when it arrived, false when something interrupted it. */
  to: (target: number, opts?: { spring?: SpringName; velocity?: number; instant?: boolean }) => Promise<boolean>;
  /** Stops where it is (a finger took over) and returns the position. */
  grab: () => number;
  /** Moves without animating (dragging). */
  set: (v: number) => void;
  /** px per second right now. */
  velocity: () => number;
  destroy: () => void;
}

/**
 * A number that springs. `onChange` writes it to the DOM (a width, a translate); it runs in
 * Motion's frame loop, so several values change in one layout pass.
 */
export function springValue(initial: number, onChange: (v: number) => void, defaultSpring: SpringName = "slide"): SpringValue {
  const value = motionValue(initial);
  const off = value.on("change", onChange);
  let stop: (() => void) | null = null;
  let token = 0;

  const halt = () => {
    if (stop) {
      stop();
      stop = null;
      running = Math.max(0, running - 1);
    }
  };

  return {
    value,
    to(target, opts = {}) {
      halt();
      const mine = (token += 1);
      const reduced = prefersReducedMotion();
      if (opts.instant || reduced || keyboardTriggered()) {
        value.jump(target);
        onChange(target);
        return Promise.resolve(true);
      }
      return new Promise<boolean>((resolve) => {
        running += 1;
        const controls = animate(value, target, {
          ...springToken(opts.spring ?? defaultSpring),
          // Pixels: done within half a pixel, so the tail does not run on unseen.
          restDelta: 0.5,
          restSpeed: 10,
          // Without an explicit velocity Motion carries the value's own, so a retarget is seamless.
          ...(opts.velocity !== undefined ? { velocity: opts.velocity } : {}),
          onComplete: () => {
            if (mine !== token) return;
            stop = null;
            running = Math.max(0, running - 1);
            resolve(true);
          }
        });
        stop = () => {
          controls.stop();
          resolve(false);
        };
      });
    },
    grab() {
      halt();
      token += 1;
      return value.get();
    },
    set(v) {
      halt();
      token += 1;
      value.set(v);
    },
    velocity: () => value.getVelocity(),
    destroy() {
      halt();
      off();
      value.destroy();
    }
  };
}
