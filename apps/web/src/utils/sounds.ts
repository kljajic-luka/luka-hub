/**
 * The hub's three optional sounds (ADR 0048 E4): sent, needs you, done. Off by default.
 *
 * They follow the haptics (report 4.8): the same moments, the same rule for a finished run
 * (only when Luka was waiting in the foreground and it took over ~5 s) and the same rate
 * limit (one per 100 ms). With Calm UI each one also asks the flourish limits (ADR 0066
 * slice 02): Needs you is an alert, so only a repeat of the same question is held, and finishes
 * that overlap share one Done. The files in `public/sounds/` are synthesized by
 * `design/sounds/build.mjs` (set B "Felt", picked by Luka on 2026-12-11).
 *
 * Where the switch lives: the speaker button and the command palette on the web and the Mac
 * (View menu), Settings → Sounds in the iPhone app. On iPhone the app's setting is the one
 * that counts; it reaches the page as `window.__lukaNativeSounds`.
 */
import { askFlourish } from "../motion/governor.ts";
import type { FlourishId } from "./companionPolicy.ts";
import { HAPTIC_MIN_GAP_MS, RUN_DONE_MIN_MS } from "./haptics.ts";

export type SoundEvent = "sent" | "needs-you" | "done";

export const SOUND_EVENTS: SoundEvent[] = ["sent", "needs-you", "done"];

const FLOURISH_OF: Record<SoundEvent, FlourishId> = { sent: "sent-sound", "needs-you": "needs-you-sound", done: "done-sound" };

const SOUNDS_KEY = "luka_hub_sounds";
export const SOUNDS_CHANGE_EVENT = "luka:sounds";
/** Quiet by design: these sit under speech and music. */
const VOLUME = 0.5;

type SoundsWindow = Window & {
  __lukaNativeSounds?: boolean;
  __lukaSetNativeSounds?: (on: boolean) => void;
  webkit?: { messageHandlers?: Record<string, { postMessage: (m: unknown) => unknown } | undefined> };
  webkitAudioContext?: typeof AudioContext;
};

const win = (): SoundsWindow | undefined => (typeof window === "undefined" ? undefined : (window as SoundsWindow));

/** Off unless Luka turned them on. Inside the iPhone app its Settings switch decides. */
export function soundsEnabled(w: SoundsWindow | undefined = win()): boolean {
  if (!w) return false;
  if (typeof w.__lukaNativeSounds === "boolean") return w.__lukaNativeSounds;
  try {
    return w.localStorage.getItem(SOUNDS_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSoundsEnabled(on: boolean, w: SoundsWindow | undefined = win()): void {
  if (!w) return;
  try {
    w.localStorage.setItem(SOUNDS_KEY, on ? "1" : "0");
  } catch {
    // Storage can be unavailable; the switch still works for this page.
  }
  if (typeof w.__lukaNativeSounds === "boolean") {
    w.__lukaNativeSounds = on;
    try {
      void w.webkit?.messageHandlers?.lukaApp?.postMessage({ cmd: "sounds", enabled: on });
    } catch {
      // An old app build without the command.
    }
  }
  w.dispatchEvent(new CustomEvent(SOUNDS_CHANGE_EVENT, { detail: on }));
  if (on) void preloadSounds();
}

/** Keeps the page in step with the iPhone app's Settings switch. Returns the uninstall. */
export function installSoundsBridge(onChange: (on: boolean) => void, w: SoundsWindow | undefined = win()): () => void {
  if (!w) return () => undefined;
  w.__lukaSetNativeSounds = (on: boolean) => {
    w.__lukaNativeSounds = on;
    w.dispatchEvent(new CustomEvent(SOUNDS_CHANGE_EVENT, { detail: on }));
    if (on) void preloadSounds();
  };
  const handler = (e: Event) => onChange((e as CustomEvent<boolean>).detail);
  w.addEventListener(SOUNDS_CHANGE_EVENT, handler);
  // Decode the files at the first touch or key press (a browser won't start audio before
  // one), so the first sound is not late. Nothing is fetched while Sounds is off.
  const warm = () => {
    w.removeEventListener("pointerdown", warm, true);
    w.removeEventListener("keydown", warm, true);
    if (soundsEnabled(w)) void preloadSounds();
  };
  w.addEventListener("pointerdown", warm, true);
  w.addEventListener("keydown", warm, true);
  return () => {
    w.removeEventListener("pointerdown", warm, true);
    w.removeEventListener("keydown", warm, true);
    w.removeEventListener(SOUNDS_CHANGE_EVENT, handler);
    delete w.__lukaSetNativeSounds;
  };
}

// ---- when a sound is earned -------------------------------------------------------

let lastSoundAt = Number.NEGATIVE_INFINITY;
let lastAlertAt = Number.NEGATIVE_INFINITY;
const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Tests: forget the last sound. */
export function resetSoundLimiter(): void {
  lastSoundAt = Number.NEGATIVE_INFINITY;
  lastAlertAt = Number.NEGATIVE_INFINITY;
}

/**
 * At most one sound per 100 ms, as for haptics. An alert only gives way to another alert: a
 * "sent" a moment earlier must not swallow "needs you".
 */
export function allowSound(at: number = clock(), alert = false): boolean {
  if (at - (alert ? lastAlertAt : lastSoundAt) < HAPTIC_MIN_GAP_MS) return false;
  lastSoundAt = at;
  if (alert) lastAlertAt = at;
  return true;
}

/**
 * The sound for a run that ended, or null. The same rule as the haptic: nothing in the
 * background (the notification speaks there), "done" only after more than ~5 s, and a failure
 * has no sound of its own (three sounds, each with one meaning).
 */
export function runEndSound(input: { outcome: "done" | "failed" | "needs-you"; runMs: number; foreground: boolean }): SoundEvent | null {
  if (!input.foreground) return null;
  if (input.outcome === "needs-you") return "needs-you";
  if (input.outcome === "done") return input.runMs > RUN_DONE_MIN_MS ? "done" : null;
  return null;
}

// ---- playing ---------------------------------------------------------------------

let ctx: AudioContext | null = null;
const buffers = new Map<SoundEvent, AudioBuffer>();
const loading = new Map<SoundEvent, Promise<AudioBuffer | null>>();

function audioContext(): AudioContext | null {
  const w = win();
  if (!w) return null;
  const Ctor = (w as unknown as { AudioContext?: typeof AudioContext }).AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  const audio = ctx ?? (ctx = new Ctor());
  // Browsers start a context suspended until a gesture; "sent" is one, and wakes it for the rest.
  if (audio.state === "suspended") void audio.resume().catch(() => undefined);
  return audio;
}

function load(event: SoundEvent): Promise<AudioBuffer | null> {
  const ready = buffers.get(event);
  if (ready) return Promise.resolve(ready);
  let pending = loading.get(event);
  if (!pending) {
    pending = (async () => {
      const audio = audioContext();
      if (!audio) return null;
      try {
        const res = await fetch(`/sounds/${event}.wav`);
        if (!res.ok) return null;
        const buffer = await audio.decodeAudioData(await res.arrayBuffer());
        buffers.set(event, buffer);
        return buffer;
      } catch {
        return null;
      } finally {
        loading.delete(event);
      }
    })();
    loading.set(event, pending);
  }
  return pending;
}

/** Fetches and decodes the three files (176 KB) so the first one plays without a delay. */
export function preloadSounds(): Promise<void> {
  return Promise.all(SOUND_EVENTS.map(load)).then(() => undefined);
}

/**
 * Plays a sound if Sounds is on (or `force`, for the preview next to the switch). Never
 * throws and never waits: a sound that isn't decoded yet is skipped, not played late.
 * `about` names what it is about (a run, a question), so one event never rings twice.
 */
export function playSound(event: SoundEvent, opts: { force?: boolean; at?: number; about?: string } = {}): boolean {
  if (!opts.force && !soundsEnabled()) return false;
  if (!allowSound(opts.at, event === "needs-you")) return false;
  if (!opts.force && !askFlourish(FLOURISH_OF[event], { event: opts.about }).granted) return false;
  try {
    const audio = audioContext();
    const buffer = buffers.get(event);
    if (!audio) return false;
    if (!buffer) {
      // First use: load it now and play only if that is still "now" (a preview click).
      const asked = clock();
      void load(event).then((b) => {
        if (b && clock() - asked < 400) start(audio, b);
      });
      return true;
    }
    start(audio, buffer);
    return true;
  } catch {
    return false;
  }
}

function start(audio: AudioContext, buffer: AudioBuffer): void {
  const source = audio.createBufferSource();
  const gain = audio.createGain();
  gain.gain.value = VOLUME;
  source.buffer = buffer;
  source.connect(gain);
  gain.connect(audio.destination);
  source.start();
}
