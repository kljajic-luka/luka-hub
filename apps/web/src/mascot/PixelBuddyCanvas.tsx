import { HomeSoot } from "./homeSoot.ts";
import { useContext, useEffect, useRef, useState, type Ref } from "react";
import { askFlourish, watchDecorationHold, watchInput } from "../motion/governor.ts";
import type { MascotState } from "../types.ts";
import { useCalmUi } from "../utils/calmUi.ts";
import {
  createRigDriver,
  rigDisplaySize,
  rigImageRendering,
  stepRigDriver,
  type RigDriver
} from "../utils/mascotRig.ts";
import { onA11yChange, reduceMotion } from "../utils/a11yFlags.ts";
import { cursorGaze } from "./rig/idle.ts";
import { IDLE_TIMING, type Fidget } from "./rig/idleSpec.ts";
import type { IdleBehaviour } from "./rig/life.ts";
import { RIG_ART } from "./rig/parts.ts";
import { loadRigAtlas, HOME_PAD, PixelBuddy, RIG_PAD, type BuddyMode, type PixelBuddyControls } from "./rig/renderer.ts";
import { rigClock } from "./rig/scheduler.ts";

/** Reduce Motion from the media query or the native shell (`data-reduce-motion`, ADR 0048 E2). */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => reduceMotion());
  useEffect(() => {
    setReduced(reduceMotion());
    return onA11yChange((flags) => setReduced(flags.reduceMotion));
  }, []);
  return reduced;
}

/** Tracks devicePixelRatio, including moves between screens and zoom. */
function useDevicePixelRatio(): number {
  const [dpr, setDpr] = useState(() => (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1));
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(`(resolution: ${dpr}dppx)`);
    const onChange = () => setDpr(window.devicePixelRatio || 1);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [dpr]);
  return dpr;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T) {
  if (!ref) return;
  if (typeof ref === "function") ref(value);
  else (ref as { current: T }).current = value;
}

interface PixelBuddyCanvasProps {
  state: MascotState;
  size: number;
  className?: string;
  /** Force reduced motion on or off (Lab); defaults to the system setting. */
  reducedMotion?: boolean;
  /** Skip the minimum hold between states (Lab buttons switch at once). */
  immediate?: boolean;
  /** Rendering mode: full living buddy, low-fps mini, or static still. */
  mode?: BuddyMode;
  /** Speed multiplier (e.g. 4 for Lab fast-forward). */
  speedMultiplier?: number;
  /** Disable pointerdown/key boop on the parent button (ADR 0018). */
  disableBoop?: boolean;
  controlsRef?: Ref<PixelBuddyControls | null>;
  onIdleBehaviour?: (behaviour: IdleBehaviour) => void;
  /** Called when the canvas or the atlas is unavailable, so the caller can fall back. */
  onUnavailable: () => void;
}

/**
 * The layered pixel buddy (TS renderer, Rive-ready). Same box as the other
 * sprite tiers; the canvas is a whole multiple of 32 px, centred, so the art
 * never lands between device pixels and the layout does not move.
 */
export function PixelBuddyCanvas({
  state,
  size,
  className = "",
  reducedMotion,
  immediate = false,
  mode = "full",
  speedMultiplier,
  disableBoop = false,
  controlsRef,
  onIdleBehaviour,
  onUnavailable
}: PixelBuddyCanvasProps) {
  const boxRef = useRef<HTMLSpanElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const buddyRef = useRef<PixelBuddy | null>(null);
  const driverRef = useRef<RigDriver | null>(null);
  const onScreenRef = useRef(true);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Calm UI draws every buddy on the page's one 8 fps clock (ADR 0066 slice 03).
  const calm = useCalmUi();
  const systemReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? systemReduced;
  const latest = useRef({ state, reduced, immediate, mode, speedMultiplier, onIdleBehaviour, onUnavailable });
  latest.current = { state, reduced, immediate, mode, speedMultiplier, onIdleBehaviour, onUnavailable };
  const { px, offset } = rigDisplaySize(size);
  // Room for the sway, the hops, the sleep Z and the summary card (slices 07 and 09). The box keeps its size.
  const home = useContext(HomeSoot) && mode === "full";
  const pad = home ? HOME_PAD : calm ? RIG_PAD : 0;
  const cells = RIG_ART.grid + 2 * pad;
  const dpr = useDevicePixelRatio();
  // One art pixel spans two rig cells. Rasterise Home directly at whole device pixels,
  // keeping the feet and centre anchored even at fractional browser zoom.
  const unit = home ? Math.max(1, Math.floor(dpr)) / 2 : 1;
  const extent = home ? cells * unit / dpr : (cells * px) / RIG_ART.grid;
  const imageRendering = home ? "pixelated" : rigImageRendering(px, dpr);

  // Create the renderer once the shared atlas has loaded.
  useEffect(() => {
    let cancelled = false;
    let unwatch: (() => void) | undefined;
    const canvas = canvasRef.current;
    // Painted on the CPU: for 64 x 64 pixels a few times a second, waking WebKit's GPU process
    // costs more than the drawing. Measured in the Mac app, it halves the energy of a draw.
    const ctx = canvas?.getContext("2d", { willReadFrequently: calm }) ?? null;
    if (!canvas || !ctx) {
      latest.current.onUnavailable();
      return;
    }
    loadRigAtlas()
      .then((atlas) => {
        if (cancelled) return;
        ctx.setTransform(unit, 0, 0, unit, 0, 0);
        const buddy = new PixelBuddy(ctx, atlas, {
          home,
          state: latest.current.state,
          reducedMotion: latest.current.reduced,
          mode: latest.current.mode,
          speedMultiplier: latest.current.speedMultiplier,
          clock: calm ? rigClock() : undefined,
          pad,
          // A fidget is an optional effect like any other: the flourish limits pick it (slice 02).
          pickFidget: () => {
            const answer = askFlourish("fidget");
            return answer.granted ? (answer.variant as Fidget | null) : null;
          },
          // Nothing is drawn until the watch below says whether it can be seen.
          hold: calm ? "unseen" : null,
          onIdleBehaviour: (b) => latest.current.onIdleBehaviour?.(b)
        });
        buddyRef.current = buddy;
        driverRef.current = createRigDriver(latest.current.state, performance.now());
        assignRef(controlsRef, buddy);
        buddy.setPageVisible(!document.hidden);
        buddy.setWindowFocused(document.hasFocus());
        buddy.setOnScreen(onScreenRef.current);
        if (calm) {
          const unhold = watchDecorationHold((hold) => buddy.setHold(hold === null ? null : hold === "hidden" ? "unseen" : "still"));
          // A key, a click, a tap or a scroll: the idle time starts over and a sleeping Soot wakes.
          const uninput = watchInput(() => buddy.noteInput());
          unwatch = () => {
            unhold();
            uninput();
          };
        }
      })
      .catch(() => {
        if (!cancelled) latest.current.onUnavailable();
      });
    return () => {
      cancelled = true;
      unwatch?.();
      if (retryRef.current !== null) clearTimeout(retryRef.current);
      buddyRef.current?.dispose();
      buddyRef.current = null;
      assignRef(controlsRef, null);
    };
  }, [calm, home, unit, pad]);

  // State changes go through the driver's minimum hold.
  useEffect(() => {
    const apply = () => {
      const buddy = buddyRef.current;
      const driver = driverRef.current;
      if (!buddy || !driver) return;
      if (retryRef.current !== null) clearTimeout(retryRef.current);
      retryRef.current = null;
      const step = stepRigDriver(
        driver,
        latest.current.state,
        performance.now(),
        latest.current.immediate ? 0 : undefined
      );
      driverRef.current = step.driver;
      if (step.apply) buddy.setState(step.apply, !latest.current.reduced);
      if (step.retryInMs !== null) retryRef.current = setTimeout(apply, step.retryInMs);
    };
    apply();
  }, [state]);

  useEffect(() => {
    buddyRef.current?.setReducedMotion(reduced);
  }, [reduced]);

  useEffect(() => {
    if (speedMultiplier !== undefined) {
      buddyRef.current?.setSpeedMultiplier(speedMultiplier);
    }
  }, [speedMultiplier]);

  // Pause while the tab is hidden or the buddy is scrolled out of view.
  useEffect(() => {
    const box = boxRef.current;
    const onVisibility = () => buddyRef.current?.setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    // Paused while the window is not key (ADR 0048 E5): a state change still redraws once.
    const onFocus = () => buddyRef.current?.setWindowFocused(true);
    const onBlur = () => buddyRef.current?.setWindowFocused(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    let observer: IntersectionObserver | null = null;
    if (box && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        onScreenRef.current = entry.isIntersecting;
        buddyRef.current?.setOnScreen(entry.isIntersecting);
      });
      observer.observe(box);
    }
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      observer?.disconnect();
    };
  }, []);

  // At rest its eyes follow a mouse within 120 px, read at most every 250 ms (ADR 0066 decision 4).
  useEffect(() => {
    if (!calm || mode !== "full") return;
    let at: { x: number; y: number } | null = null;
    let readAt = Number.NEGATIVE_INFINITY;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = () => {
      timer = null;
      const buddy = buddyRef.current;
      const canvas = canvasRef.current;
      if (!at || !buddy || !canvas || latest.current.state !== "idle") return;
      readAt = performance.now();
      // The mock's centre: the middle of the art, twelve art pixels above the feet.
      const box = canvas.getBoundingClientRect();
      const unit = box.width / cells;
      const x = box.left + (pad + RIG_ART.centreX) * unit;
      const y = box.top + (pad + RIG_ART.baselineY - 24) * unit;
      buddy.setCursor(cursorGaze(at.x - x, at.y - y));
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      at = { x: e.clientX, y: e.clientY };
      if (timer !== null) return;
      const wait = readAt + IDLE_TIMING.cursorEveryMs - performance.now();
      if (wait <= 0) read();
      else timer = setTimeout(read, wait);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (timer !== null) clearTimeout(timer);
      buddyRef.current?.setCursor(null);
    };
  }, [calm, mode, cells, pad]);

  // Boop when the button the buddy sits in is pressed (disabled for ADR 0018 LivingBuddy).
  useEffect(() => {
    if (disableBoop) return;
    const trigger = boxRef.current?.closest("button");
    if (!trigger) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 0) buddyRef.current?.boop();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.key === "Enter" || e.key === " ") && !e.repeat) buddyRef.current?.boop();
    };
    trigger.addEventListener("pointerdown", onPointerDown);
    trigger.addEventListener("keydown", onKeyDown);
    return () => {
      trigger.removeEventListener("pointerdown", onPointerDown);
      trigger.removeEventListener("keydown", onKeyDown);
    };
  }, [disableBoop]);

  return (
    <span
      ref={boxRef}
      className={`relative inline-block shrink-0 select-none ${className}`}
      style={{
        width: size,
        height: size,
        transition: "width var(--dur-buddy-size) var(--ease-out), height var(--dur-buddy-size) var(--ease-out)"
      }}
      aria-hidden
      data-mascot-renderer="pixel-rig"
      data-craft-allow-color="companion art"
    >
      <canvas
        ref={canvasRef}
        width={cells * unit}
        height={cells * unit}
        style={{
          position: "absolute",
          left: home ? (size - extent) / 2 : offset - (pad * px) / RIG_ART.grid,
          top: home ? size - (pad + RIG_ART.baselineY) * unit / dpr : offset - (pad * px) / RIG_ART.grid,
          width: extent,
          height: extent,
          imageRendering,
          pointerEvents: "none"
        }}
      />
    </span>
  );
}
