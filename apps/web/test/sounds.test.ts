import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { HAPTIC_MIN_GAP_MS } from "../src/utils/haptics.ts";
import { allowSound, installSoundsBridge, resetSoundLimiter, runEndSound, setSoundsEnabled, SOUND_EVENTS, soundsEnabled } from "../src/utils/sounds.ts";

/** ADR 0048 E4: three optional sounds, off by default, on the haptics' moments and rate limit. */

type FakeWindow = Parameters<typeof soundsEnabled>[0] & { sent: unknown[] };

function fakeWindow(opts: { stored?: string | null; native?: boolean } = {}): NonNullable<FakeWindow> {
  const store = new Map<string, string>();
  if (opts.stored != null) store.set("luka_hub_sounds", opts.stored);
  const target = new EventTarget();
  const sent: unknown[] = [];
  const w = {
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    webkit: { messageHandlers: { lukaApp: { postMessage: (m: unknown) => void sent.push(m) } } },
    sent,
    ...(opts.native !== undefined ? { __lukaNativeSounds: opts.native } : {})
  };
  return w as unknown as NonNullable<FakeWindow>;
}

beforeEach(() => resetSoundLimiter());

describe("sounds switch", () => {
  it("is off until turned on", () => {
    expect(soundsEnabled(fakeWindow())).toBe(false);
    expect(soundsEnabled(fakeWindow({ stored: "0" }))).toBe(false);
    expect(soundsEnabled(fakeWindow({ stored: "1" }))).toBe(true);
    expect(soundsEnabled(undefined)).toBe(false);
  });

  it("the old companion-sounds setting, which defaulted to on, does not turn them on", () => {
    const w = fakeWindow();
    w.localStorage.setItem("luka_hub_sound_enabled", "1");
    expect(soundsEnabled(w)).toBe(false);
  });

  it("remembers the choice and tells listeners", () => {
    const w = fakeWindow();
    const seen: boolean[] = [];
    const off = installSoundsBridge((on) => seen.push(on), w);
    setSoundsEnabled(true, w);
    expect(soundsEnabled(w)).toBe(true);
    setSoundsEnabled(false, w);
    expect(soundsEnabled(w)).toBe(false);
    expect(seen).toEqual([true, false]);
    off();
  });

  it("inside the iPhone app the Settings switch decides, and the page's switch reports back", () => {
    const w = fakeWindow({ stored: "1", native: false });
    expect(soundsEnabled(w)).toBe(false);
    const seen: boolean[] = [];
    const off = installSoundsBridge((on) => seen.push(on), w);
    (w as unknown as { __lukaSetNativeSounds: (on: boolean) => void }).__lukaSetNativeSounds(true);
    expect(soundsEnabled(w)).toBe(true);
    setSoundsEnabled(false, w);
    expect(soundsEnabled(w)).toBe(false);
    expect(w.sent).toEqual([{ cmd: "sounds", enabled: false }]);
    expect(seen).toEqual([true, false]);
    off();
  });

  it("a browser tells no app", () => {
    const w = fakeWindow();
    setSoundsEnabled(true, w);
    expect(w.sent).toEqual([]);
  });
});

describe("when a sound is earned", () => {
  it("plays at most one per 100 ms, like the haptics", () => {
    expect(allowSound(1000)).toBe(true);
    expect(allowSound(1000 + HAPTIC_MIN_GAP_MS - 1)).toBe(false);
    expect(allowSound(1000 + HAPTIC_MIN_GAP_MS)).toBe(true);
  });

  it("done only in the foreground after more than about 5 s", () => {
    expect(runEndSound({ outcome: "done", runMs: 6000, foreground: true })).toBe("done");
    expect(runEndSound({ outcome: "done", runMs: 4000, foreground: true })).toBeNull();
    expect(runEndSound({ outcome: "done", runMs: 60_000, foreground: false })).toBeNull();
  });

  it("needs you in the foreground whatever the run took; a failure has no sound", () => {
    expect(runEndSound({ outcome: "needs-you", runMs: 500, foreground: true })).toBe("needs-you");
    expect(runEndSound({ outcome: "needs-you", runMs: 500, foreground: false })).toBeNull();
    expect(runEndSound({ outcome: "failed", runMs: 60_000, foreground: true })).toBeNull();
  });
});

describe("sound files", () => {
  it("ships exactly the three sounds, each a small 16-bit mono WAV", () => {
    const dir = path.resolve(import.meta.dirname, "../public/sounds");
    expect(fs.readdirSync(dir).sort()).toEqual(SOUND_EVENTS.map((e) => `${e}.wav`).sort());
    for (const event of SOUND_EVENTS) {
      const wav = fs.readFileSync(path.join(dir, `${event}.wav`));
      expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(wav.readUInt16LE(22), `${event} channels`).toBe(1);
      expect(wav.readUInt16LE(34), `${event} bits`).toBe(16);
      expect(wav.length, `${event} size`).toBeLessThan(100_000);
    }
  });
});
