// craft-allow-file hex: Pocket Mode is a near-black OLED dim screen on purpose; its greys sit below every surface token.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Pocket mode (ADR 0021). iOS cuts a web app's microphone when the phone locks, so
 * instead of locking, the hub keeps the screen awake but black and swallows every
 * touch. Only holding the ring for HOLD_MS lets you back in, so pocket fabric and
 * thighs do not stop the recording. The dim timer drifts to avoid burn-in.
 */

const HOLD_MS = 1500;

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function PocketMode({
  elapsed,
  maxSeconds,
  wakeLockHeld,
  onExit
}: {
  elapsed: number;
  maxSeconds: number;
  wakeLockHeld: boolean;
  onExit: () => void;
}) {
  const [holdStart, setHoldStart] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const frameRef = useRef<number | null>(null);
  const [drift, setDrift] = useState({ x: 50, y: 38 });

  // Drift the dim timer every 20 s.
  useEffect(() => {
    const id = window.setInterval(() => {
      setDrift({ x: 30 + Math.random() * 40, y: 20 + Math.random() * 40 });
    }, 20_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (holdStart === null) {
      setProgress(0);
      return;
    }
    const tick = () => {
      const p = Math.min(1, (Date.now() - holdStart) / HOLD_MS);
      setProgress(p);
      if (p >= 1) {
        onExit();
        return;
      }
      frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    };
  }, [holdStart, onExit]);

  const endHold = () => setHoldStart(null);
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const remaining = Math.max(0, maxSeconds - elapsed);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pocket mode: recording. Hold the ring to come back."
      className="fixed inset-0 z-[1000] select-none bg-black"
      style={{ touchAction: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}
      onContextMenu={(e) => e.preventDefault()}
      onTouchMove={(e) => e.preventDefault()}
    >
      <div
        // craft-allow: burn-in drift on a black screen in a pocket, deliberately slow, not UI motion
        className="absolute -translate-x-1/2 -translate-y-1/2 text-center text-ui tabular-nums text-[#3a3a3a] transition-all duration-[2000ms]"
        data-motion="ambient"
        style={{ left: `${drift.x}%`, top: `${drift.y}%` }}
      >
        <div className="flex items-center justify-center gap-2">
          <span className="voice-dot h-1.5 w-1.5 rounded-full bg-[#5a1a1a]" aria-hidden />
          Recording {formatElapsed(elapsed)}
        </div>
        {remaining < 120 && <div className="mt-1 text-caption">Stops in {formatElapsed(remaining)}</div>}
        {!wakeLockHeld && (
          <div className="mt-1 max-w-[220px] text-caption leading-snug">
            Screen may auto-lock: set Settings → Display → Auto-Lock to Never while walking
          </div>
        )}
      </div>

      <div className="absolute bottom-[max(48px,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 text-center">
        <button
          type="button"
          aria-label="Hold to leave pocket mode"
          className="relative mx-auto block h-[84px] w-[84px] rounded-full"
          style={{ touchAction: "none" }}
          onPointerDown={(e) => {
            e.preventDefault();
            setHoldStart(Date.now());
          }}
          onPointerUp={endHold}
          onPointerLeave={endHold}
          onPointerCancel={endHold}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") onExit();
          }}
        >
          <svg viewBox="0 0 84 84" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden>
            <circle cx="42" cy="42" r={radius} fill="none" stroke="#1c1c1c" strokeWidth="3" />
            <circle
              cx="42"
              cy="42"
              r={radius}
              fill="none"
              stroke="#6b6b6b"
              strokeWidth="3"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - progress)}
              strokeLinecap="round"
            />
          </svg>
        </button>
        <div className="mt-2 text-caption text-[#3a3a3a]">Hold to come back</div>
      </div>
    </div>,
    document.body
  );
}
