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

/** First container the browser can record: Chrome → webm/opus, Safari → mp4. */
export function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((t) => MediaRecorder.isTypeSupported?.(t));
}
