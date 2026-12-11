import { useEffect, useRef, useState, type Ref } from "react";
import type { MascotState } from "../types.ts";
import {
  createRigDriver,
  rigDisplaySize,
  rigImageRendering,
  stepRigDriver,
  type RigDriver
} from "../utils/mascotRig.ts";
import type { IdleBehaviour } from "./rig/life.ts";
import { RIG_ART } from "./rig/parts.ts";
import { loadRigAtlas, PixelBuddy, type BuddyMode, type PixelBuddyControls } from "./rig/renderer.ts";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(REDUCED_MOTION_QUERY).matches
      : false
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(REDUCED_MOTION_QUERY);
    const onChange = () => setReduced(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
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
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const systemReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? systemReduced;
  const latest = useRef({ state, reduced, immediate, mode, speedMultiplier, onIdleBehaviour, onUnavailable });
  latest.current = { state, reduced, immediate, mode, speedMultiplier, onIdleBehaviour, onUnavailable };
  const { px, offset } = rigDisplaySize(size);
  const imageRendering = rigImageRendering(px, useDevicePixelRatio());

  // Create the renderer once the shared atlas has loaded.
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d") ?? null;
    if (!canvas || !ctx) {
      latest.current.onUnavailable();
      return;
    }
    loadRigAtlas()
      .then((atlas) => {
        if (cancelled) return;
        const buddy = new PixelBuddy(ctx, atlas, {
          state: latest.current.state,
          reducedMotion: latest.current.reduced,
          mode: latest.current.mode,
          speedMultiplier: latest.current.speedMultiplier,
          onIdleBehaviour: (b) => latest.current.onIdleBehaviour?.(b)
        });
        buddyRef.current = buddy;
        driverRef.current = createRigDriver(latest.current.state, performance.now());
        assignRef(controlsRef, buddy);
        buddy.setPageVisible(!document.hidden);
        buddy.setWindowFocused(document.hasFocus());
      })
      .catch(() => {
        if (!cancelled) latest.current.onUnavailable();
      });
    return () => {
      cancelled = true;
      if (retryRef.current !== null) clearTimeout(retryRef.current);
      buddyRef.current?.dispose();
      buddyRef.current = null;
      assignRef(controlsRef, null);
    };
    // Mount once; controlsRef is a stable ref object from the caller.
  }, []);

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
        if (entry) buddyRef.current?.setOnScreen(entry.isIntersecting);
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
        width={RIG_ART.grid}
        height={RIG_ART.grid}
        style={{
          position: "absolute",
          left: offset,
          top: offset,
          width: px,
          height: px,
          imageRendering,
          pointerEvents: "none"
        }}
      />
    </span>
  );
}
