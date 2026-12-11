import { describe, expect, it, vi } from "vitest";
import { prependPreRoll } from "../src/utils/audio.ts";
import { SampleRing, WARM_IDLE_MS, WarmMic } from "../src/utils/warmMic.ts";

function fakeStream() {
  const track = { readyState: "live", stop: vi.fn(() => (track.readyState = "ended")), addEventListener: vi.fn() };
  return {
    track,
    stream: { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream
  };
}

function fakeTimers() {
  let next = 1;
  const pending = new Map<number, () => void>();
  return {
    pending,
    setTimeout: (fn: () => void) => {
      const id = next++;
      pending.set(id, fn);
      return id;
    },
    clearTimeout: (id: number) => void pending.delete(id),
    fire: () => {
      const fns = [...pending.values()];
      pending.clear();
      fns.forEach((fn) => fn());
    }
  };
}

describe("pre-roll", () => {
  it("keeps only the most recent samples, oldest first", () => {
    const ring = new SampleRing(4);
    ring.push(new Float32Array([1, 2, 3]));
    expect([...ring.snapshot()]).toEqual([1, 2, 3]);
    ring.push(new Float32Array([4, 5, 6]));
    expect([...ring.snapshot()]).toEqual([3, 4, 5, 6]);
    ring.clear();
    expect(ring.snapshot().length).toBe(0);
  });

  it("puts the pre-roll in front of the recording at 16 kHz", () => {
    const main = new Float32Array([0.5, 0.5]);
    const out = prependPreRoll(main, { samples: new Float32Array(48000).fill(0.25), sampleRate: 48000 });
    expect(out.length).toBe(16000 + 2);
    expect(out[0]).toBeCloseTo(0.25);
    expect(out[16001]).toBe(0.5);
    expect(prependPreRoll(main, null)).toBe(main);
  });
});

describe("warm mic", () => {
  it("opens the mic once, reuses it for the next note and closes after a quiet minute", async () => {
    const { stream, track } = fakeStream();
    const getUserMedia = vi.fn(async () => stream);
    const timers = fakeTimers();
    const mic = new WarmMic({ getUserMedia, ...timers });

    mic.arm();
    expect(await mic.acquire()).toBe(stream);
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    mic.hold(); // recording: no idle close
    expect(timers.pending.size).toBe(0);
    mic.release();
    expect(mic.isWarm).toBe(true);
    expect(timers.pending.size).toBe(1);

    expect(await mic.acquire()).toBe(stream);
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    timers.fire();
    expect(track.stop).toHaveBeenCalled();
    expect(mic.isWarm).toBe(false);
    expect(WARM_IDLE_MS).toBe(60_000);
  });

  it("never closes the mic during a recording unless forced", async () => {
    const { stream, track } = fakeStream();
    const mic = new WarmMic({ getUserMedia: async () => stream, ...fakeTimers() });
    await mic.acquire();
    mic.hold();
    mic.close();
    expect(track.stop).not.toHaveBeenCalled();
    mic.close(true);
    expect(track.stop).toHaveBeenCalled();
  });

  it("arms on hover only once the mic is allowed, so hovering never prompts", async () => {
    const { stream } = fakeStream();
    const getUserMedia = vi.fn(async () => stream);
    let state: PermissionState | "unknown" = "prompt";
    const mic = new WarmMic({ getUserMedia, permission: async () => state, ...fakeTimers() });
    await mic.armIfAllowed();
    expect(getUserMedia).not.toHaveBeenCalled();
    state = "granted";
    await mic.armIfAllowed();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("treats a successful open as permission even where the browser can't say", async () => {
    const { stream } = fakeStream();
    const getUserMedia = vi.fn(async () => stream);
    const mic = new WarmMic({ getUserMedia, permission: async () => "unknown", ...fakeTimers() });
    await mic.armIfAllowed();
    expect(getUserMedia).not.toHaveBeenCalled();
    await mic.acquire();
    mic.close();
    await mic.armIfAllowed();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it("has no pre-roll before the ring has heard anything", async () => {
    const { stream } = fakeStream();
    const mic = new WarmMic({ getUserMedia: async () => stream, ...fakeTimers() });
    await mic.acquire();
    expect(mic.hold()).toBeNull();
  });
});
