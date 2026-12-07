import { describe, expect, it } from "vitest";
import { downmix, encodeWav, joinTranscripts, peakLevel, resample, splitAtQuietPoints } from "../src/utils/audio.ts";

describe("voice audio helpers", () => {
  it("encodes a 16 kHz mono 16-bit WAV header and clamps samples", async () => {
    const wav = encodeWav(new Float32Array([0, 0.5, -1, 2]));
    const view = new DataView(await wav.arrayBuffer());
    const text = (o: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(o + i)));
    expect(text(0)).toBe("RIFF");
    expect(text(8)).toBe("WAVE");
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.getInt16(48, true)).toBe(-32768);
    expect(view.getInt16(50, true)).toBe(32767);
  });

  it("resamples 48 kHz to 16 kHz and downmixes stereo", () => {
    expect(resample(new Float32Array(48000), 48000, 16000).length).toBe(16000);
    const stereo = {
      numberOfChannels: 2,
      length: 2,
      getChannelData: (ch: number) => new Float32Array(ch === 0 ? [1, 0] : [0, 1])
    };
    expect(Array.from(downmix(stereo))).toEqual([0.5, 0.5]);
    expect(peakLevel(new Float32Array([0.1, -0.7, 0.2]))).toBeCloseTo(0.7);
  });
});

describe("long recordings (ADR 0021)", () => {
  const rate = 100; // small rate keeps the arrays tiny; the logic is rate-agnostic

  it("keeps a short recording in one piece", () => {
    const samples = new Float32Array(rate * 10).fill(0.5);
    expect(splitAtQuietPoints(samples, rate, 30, 5)).toHaveLength(1);
  });

  it("cuts long recordings at the quietest moment near each limit, losing nothing", () => {
    const samples = new Float32Array(rate * 70).fill(0.5);
    // Silence at 27 s: inside the search window (25-30 s) of the first 30 s piece.
    samples.fill(0, rate * 27, rate * 27 + rate / 2);
    const pieces = splitAtQuietPoints(samples, rate, 30, 5);
    expect(pieces.length).toBeGreaterThanOrEqual(3);
    expect(pieces.reduce((n, p) => n + p.length, 0)).toBe(samples.length);
    expect(pieces[0].length / rate).toBeGreaterThan(26.9);
    expect(pieces[0].length / rate).toBeLessThan(27.6);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(rate * 30);
  });

  it("joins piece transcripts with single spaces", () => {
    expect(joinTranscripts([" first part. ", "", "second\n part "])).toBe("first part. second part");
  });

  it("reuses mono data instead of copying it", () => {
    const data = new Float32Array([0.1, 0.2]);
    const out = downmix({ numberOfChannels: 1, length: 2, getChannelData: () => data });
    expect(out).toBe(data);
  });
});
