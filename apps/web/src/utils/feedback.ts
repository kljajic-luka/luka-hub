const SOUND_KEY = "luka_hub_sound_enabled";

let sharedAudioCtx: AudioContext | null = null;

export function isSoundEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SOUND_KEY);
    if (raw === "0" || raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => undefined);
  }
  return sharedAudioCtx;
}

function playTone(
  ctx: AudioContext,
  opts: { freq: number; endFreq?: number; duration: number; delay?: number; gain: number; type?: OscillatorType }
) {
  const start = ctx.currentTime + (opts.delay ?? 0);
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(opts.freq, start);
  if (opts.endFreq) {
    osc.frequency.exponentialRampToValueAtTime(opts.endFreq, start + opts.duration);
  }
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(opts.gain, start + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + opts.duration);

  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + opts.duration + 0.02);
}

export type SoundKind = "tick" | "pop" | "success" | "error" | "attention";

/** Plays a soft lo-fi studio sound via Web Audio (respects user mute toggle). */
export function playSound(kind: SoundKind, force = false): void {
  if (!force && !isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (kind === "tick") {
      playTone(ctx, { freq: 540, endFreq: 420, duration: 0.045, gain: 0.03, type: "triangle" });
    } else if (kind === "pop") {
      playTone(ctx, { freq: 440, endFreq: 660, duration: 0.075, gain: 0.045, type: "sine" });
    } else if (kind === "attention") {
      playTone(ctx, { freq: 520, duration: 0.09, gain: 0.045, type: "sine" });
      playTone(ctx, { freq: 660, duration: 0.13, delay: 0.08, gain: 0.045, type: "sine" });
    } else if (kind === "success") {
      playTone(ctx, { freq: 523.25, duration: 0.11, gain: 0.05, type: "sine" });
      playTone(ctx, { freq: 659.25, duration: 0.12, delay: 0.07, gain: 0.05, type: "sine" });
      playTone(ctx, { freq: 783.99, duration: 0.18, delay: 0.14, gain: 0.055, type: "sine" });
    } else if (kind === "error") {
      playTone(ctx, { freq: 310, endFreq: 210, duration: 0.16, gain: 0.05, type: "triangle" });
    }
  } catch {
    // AudioContext may be blocked before first gesture or unavailable
  }
}

export type HapticKind = "light" | "medium" | "success" | "error";

/** Triggers subtle vibration haptics on devices that support navigator.vibrate. */
export function triggerHaptic(kind: HapticKind): void {
  try {
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
    if (kind === "light") navigator.vibrate(10);
    else if (kind === "medium") navigator.vibrate(20);
    else if (kind === "success") navigator.vibrate([12, 40, 18]);
    else if (kind === "error") navigator.vibrate([24, 35, 24]);
  } catch {
    // Ignore unsupported environments
  }
}
