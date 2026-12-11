import type { PreRoll } from "./audio.ts";

/**
 * A warm microphone for tap-to-talk (browser and Mac app path).
 *
 * Opening the mic on every tap costs 0.2-1 s, and with AirPods 1-2 s while the headset
 * switches to its call profile, so the first words were lost. The hub now opens the mic
 * when Luka reaches for the button (hover or press) and keeps it open for a minute after
 * each note. While it is open, the last PRE_ROLL_SECONDS of audio sit in a ring buffer, so
 * a tap also keeps what was said just before it.
 *
 * Cost: the system's microphone indicator stays on while the mic is warm, and AirPods stay
 * in their call profile (lower playback quality) for that minute.
 */

export const PRE_ROLL_SECONDS = 1.5;
export const WARM_IDLE_MS = 60_000;
export const MIC_CONSTRAINTS: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, channelCount: 1 };

/** Posts the input in 1024-frame (~20 ms) batches to the page, which keeps the ring buffer. */
const TAP_WORKLET = `
class HubPreRollTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("hub-preroll-tap", HubPreRollTap);
`;

/** A fixed-size ring of the most recent samples. */
export class SampleRing {
  private readonly buf: Float32Array;
  private write = 0;
  private filled = 0;

  constructor(readonly capacity: number) {
    this.buf = new Float32Array(Math.max(1, capacity));
  }

  push(samples: Float32Array): void {
    for (let i = 0; i < samples.length; i += 1) {
      this.buf[this.write] = samples[i];
      this.write = (this.write + 1) % this.buf.length;
    }
    this.filled = Math.min(this.buf.length, this.filled + samples.length);
  }

  /** The stored samples, oldest first. */
  snapshot(): Float32Array {
    const out = new Float32Array(this.filled);
    const start = (this.write - this.filled + this.buf.length) % this.buf.length;
    for (let i = 0; i < this.filled; i += 1) out[i] = this.buf[(start + i) % this.buf.length];
    return out;
  }

  clear(): void {
    this.write = 0;
    this.filled = 0;
  }
}

type AudioContextCtor = typeof AudioContext;

export interface WarmMicDeps {
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  audioContext?: AudioContextCtor;
  setTimeout: (fn: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  /** The browser's microphone permission, where it can tell. */
  permission?: () => Promise<PermissionState | "unknown">;
}

export class WarmMic {
  private stream: MediaStream | null = null;
  private opening: Promise<MediaStream> | null = null;
  private ctx: AudioContext | null = null;
  private ring: SampleRing | null = null;
  private idleTimer: number | null = null;
  private inUse = false;
  private allowed = false;

  constructor(private readonly deps: WarmMicDeps) {}

  /** True while a live stream is open. */
  get isWarm(): boolean {
    return Boolean(this.stream && this.stream.getAudioTracks().some((t) => t.readyState === "live"));
  }

  /** Opens the mic in the background (hover, press) and closes it after a quiet minute. */
  arm(): void {
    if (!this.inUse) this.scheduleIdle();
    void this.ctx?.resume().catch(() => undefined);
    void this.acquire().catch(() => undefined);
  }

  /**
   * Hover arming: only once the mic is allowed, so hovering never pops a permission
   * prompt. A press always arms (`arm`), because a press means Luka is about to talk.
   */
  async armIfAllowed(): Promise<void> {
    if (!this.allowed && this.deps.permission) {
      this.allowed = (await this.deps.permission().catch(() => "unknown")) === "granted";
    }
    if (this.allowed) this.arm();
  }

  /** The live stream, opened now if it isn't warm. Keeps it open until `release`. */
  async acquire(): Promise<MediaStream> {
    if (this.isWarm && this.stream) return this.stream;
    if (this.opening) return this.opening;
    this.opening = this.deps
      .getUserMedia({ audio: MIC_CONSTRAINTS })
      .then((stream) => {
        this.allowed = true;
        this.stream = stream;
        stream.getAudioTracks().forEach((t) => {
          t.addEventListener("ended", () => {
            if (this.stream === stream && !this.inUse) this.close();
          });
        });
        this.startRing(stream);
        return stream;
      })
      .finally(() => {
        this.opening = null;
      });
    return this.opening;
  }

  /** A recording starts: what the ring heard before now, and no idle close meanwhile. */
  hold(): PreRoll | null {
    this.inUse = true;
    this.clearIdle();
    const ctx = this.ctx;
    void ctx?.resume().catch(() => undefined);
    const samples = this.ring?.snapshot();
    if (!ctx || !samples || samples.length === 0) return null;
    return { samples, sampleRate: ctx.sampleRate };
  }

  /** A recording ended: stay warm for the next note, then close. */
  release(): void {
    this.inUse = false;
    if (this.isWarm) this.scheduleIdle();
    else this.close();
  }

  /** Closes the mic now (page hidden, device changed, unmount). Never during a recording. */
  close(force = false): void {
    if (this.inUse && !force) return;
    this.clearIdle();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.ring = null;
    if (force) this.inUse = false;
  }

  private startRing(stream: MediaStream): void {
    const Ctor = this.deps.audioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      const ring = new SampleRing(Math.round(ctx.sampleRate * PRE_ROLL_SECONDS));
      this.ctx = ctx;
      this.ring = ring;
      const url = URL.createObjectURL(new Blob([TAP_WORKLET], { type: "text/javascript" }));
      void ctx.audioWorklet
        .addModule(url)
        .then(() => {
          URL.revokeObjectURL(url);
          if (this.ctx !== ctx) return;
          const source = ctx.createMediaStreamSource(stream);
          const tap = new AudioWorkletNode(ctx, "hub-preroll-tap");
          tap.port.onmessage = (e: MessageEvent<Float32Array>) => ring.push(e.data);
          const mute = ctx.createGain();
          mute.gain.value = 0;
          source.connect(tap).connect(mute).connect(ctx.destination);
          void ctx.resume().catch(() => undefined);
        })
        .catch(() => {
          // No AudioWorklet: the mic is still warm, just without pre-roll.
          URL.revokeObjectURL(url);
        });
    } catch {
      this.ctx = null;
      this.ring = null;
    }
  }

  private scheduleIdle(): void {
    this.clearIdle();
    this.idleTimer = this.deps.setTimeout(() => this.close(), WARM_IDLE_MS);
  }

  private clearIdle(): void {
    if (this.idleTimer !== null) this.deps.clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}

let shared: WarmMic | null = null;

/** The page's warm mic (null where the browser can't record). */
export function warmMic(): WarmMic | null {
  if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) return null;
  if (!shared) {
    const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
    shared = new WarmMic({
      getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
      audioContext: w.AudioContext ?? w.webkitAudioContext,
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (id) => window.clearTimeout(id),
      permission: async () => {
        if (!navigator.permissions?.query) return "unknown";
        const res = await navigator.permissions.query({ name: "microphone" as PermissionName });
        return res.state;
      }
    });
    const mic = shared;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") mic.close();
    });
    navigator.mediaDevices.addEventListener?.("devicechange", () => mic.close());
  }
  return shared;
}
