/**
 * Turns a MediaRecorder recording (webm/opus in Chrome, mp4/aac in Safari and iOS)
 * into 16 kHz mono 16-bit WAV, the format whisper.cpp wants. Done in the browser so
 * the hub needs no ffmpeg and uploads stay small (~32 KB per second).
 */

export const TARGET_SAMPLE_RATE = 16_000;

type OfflineCtor = typeof OfflineAudioContext;

function offlineCtor(): OfflineCtor | undefined {
  const w = window as unknown as { OfflineAudioContext?: OfflineCtor; webkitOfflineAudioContext?: OfflineCtor };
  return w.OfflineAudioContext ?? w.webkitOfflineAudioContext;
}

async function decode(data: ArrayBuffer): Promise<AudioBuffer> {
  const Ctor = offlineCtor();
  if (!Ctor) throw new Error("This browser cannot decode audio");
  // decodeAudioData resamples to the context's rate. Some Safari versions refuse
  // rates below 22.05 kHz, so fall back to 48 kHz and resample ourselves.
  for (const rate of [TARGET_SAMPLE_RATE, 48_000]) {
    try {
      const ctx = new Ctor(1, 1, rate);
      return await ctx.decodeAudioData(data.slice(0));
    } catch {
      // try the next rate
    }
  }
  throw new Error("Could not decode the recording");
}

/** Averages all channels into one. */
export function downmix(buffer: Pick<AudioBuffer, "numberOfChannels" | "length" | "getChannelData">): Float32Array {
  // Mono: reuse the decoded data instead of copying (30 min at 16 kHz is ~115 MB).
  if (buffer.numberOfChannels === 1) return buffer.getChannelData(0);
  const out = new Float32Array(buffer.length);
  for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i += 1) out[i] += data[i] / buffer.numberOfChannels;
  }
  return out;
}

/** Linear-interpolation resampler; good enough for speech. */
export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[idx] ?? 0;
    const b = input[idx + 1] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Encodes mono float samples as a 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array, sampleRate = TARGET_SAMPLE_RATE): Blob {
  const bytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const view = new DataView(buf);
  const ascii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, bytes, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buf], { type: "audio/wav" });
}

/** Peak level, used to skip uploads of silent recordings. */
export function peakLevel(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.abs(samples[i]);
    if (v > peak) peak = v;
  }
  return peak;
}

export async function recordingToWav(recording: Blob): Promise<{ wav: Blob; seconds: number; peak: number }> {
  const decoded = await decode(await recording.arrayBuffer());
  const mono = resample(downmix(decoded), decoded.sampleRate, TARGET_SAMPLE_RATE);
  return {
    wav: encodeWav(mono),
    seconds: mono.length / TARGET_SAMPLE_RATE,
    peak: peakLevel(mono)
  };
}

/** Longest piece sent to /api/transcribe: 4 min of 16 kHz WAV is ~7.7 MB (server limit 12 MB). */
export const SEGMENT_SECONDS = 240;

/**
 * Splits a long recording into pieces of at most `maxSeconds`, cutting each piece in
 * the quietest 0.25 s of its last `searchSeconds` so a cut rarely lands mid-word.
 * Returns views into `samples` (no copies).
 */
export function splitAtQuietPoints(
  samples: Float32Array,
  sampleRate = TARGET_SAMPLE_RATE,
  maxSeconds = SEGMENT_SECONDS,
  searchSeconds = 20
): Float32Array[] {
  const maxLen = Math.floor(maxSeconds * sampleRate);
  if (samples.length <= maxLen) return [samples];
  const frame = Math.max(1, Math.floor(sampleRate / 4));
  const searchLen = Math.min(Math.floor(searchSeconds * sampleRate), maxLen - frame);
  const pieces: Float32Array[] = [];
  let start = 0;
  while (samples.length - start > maxLen) {
    const windowEnd = start + maxLen;
    let bestCut = windowEnd;
    let bestEnergy = Number.POSITIVE_INFINITY;
    for (let f = windowEnd - frame; f >= windowEnd - searchLen; f -= frame) {
      let energy = 0;
      for (let i = f; i < f + frame; i += 1) energy += samples[i] * samples[i];
      if (energy < bestEnergy) {
        bestEnergy = energy;
        bestCut = f + Math.floor(frame / 2);
      }
    }
    pieces.push(samples.subarray(start, bestCut));
    start = bestCut;
  }
  pieces.push(samples.subarray(start));
  return pieces;
}

/** Audio the warm mic heard just before the tap (`warmMic.ts`), at its own sample rate. */
export interface PreRoll {
  samples: Float32Array;
  sampleRate: number;
}

/** `pre` (resampled to `rate`) followed by `main`. */
export function prependPreRoll(main: Float32Array, pre: PreRoll | null | undefined, rate = TARGET_SAMPLE_RATE): Float32Array {
  if (!pre || pre.samples.length === 0) return main;
  const head = resample(pre.samples, pre.sampleRate, rate);
  const out = new Float32Array(head.length + main.length);
  out.set(head, 0);
  out.set(main, head.length);
  return out;
}

/** A recording as WAV pieces ready for /api/transcribe, in order (pre-roll first, when there is one). */
export async function recordingToWavSegments(
  recording: Blob,
  preRoll?: PreRoll | null
): Promise<{ segments: Blob[]; seconds: number; peak: number }> {
  const decoded = await decode(await recording.arrayBuffer());
  const mono = prependPreRoll(resample(downmix(decoded), decoded.sampleRate, TARGET_SAMPLE_RATE), preRoll);
  return {
    segments: splitAtQuietPoints(mono).map((piece) => encodeWav(piece)),
    seconds: mono.length / TARGET_SAMPLE_RATE,
    peak: peakLevel(mono)
  };
}

/** Joins per-piece transcripts with single spaces, dropping empty pieces. */
export function joinTranscripts(parts: string[]): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** First container the browser can record: Chrome → webm/opus, Safari → mp4. */
export function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((t) => MediaRecorder.isTypeSupported?.(t));
}
