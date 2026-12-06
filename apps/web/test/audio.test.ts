import { describe, expect, it } from "vitest";
import { downmix, encodeWav, peakLevel, resample } from "../src/utils/audio.ts";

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
