import { describe, expect, it } from "vitest";
import { isIphoneApp, readLeftAt, reopenLimitMs, reopensOnHome, REOPEN_HOME_AFTER_MS, writeLeftAt } from "../src/utils/reopenRule.ts";

const MIN = 60_000;

describe("where the iPhone app opens (ADR 0048 F5)", () => {
  it("uses the exact Calm cutoff, defaults cold to Home and respects a link", () => {
    const home = (left: number | null, now: number, link: number | null = null) =>
      reopensOnHome(left, now, REOPEN_HOME_AFTER_MS, link, true);
    expect(home(null, 0)).toBe(true);
    expect(home(0, 599_000)).toBe(false);
    expect(home(0, 600_000)).toBe(true);
    expect(home(0, 600_000, 599_999)).toBe(false);
  });
  it("returns to the thread within ten minutes and to Home after", () => {
    const left = 1_000_000;
    expect(reopensOnHome(left, left + 2 * MIN)).toBe(false);
    expect(reopensOnHome(left, left + 10 * MIN)).toBe(false);
    expect(reopensOnHome(left, left + 10 * MIN + 1)).toBe(true);
    expect(reopensOnHome(left, left + 8 * 60 * MIN)).toBe(true);
  });

  it("changes nothing when it does not know when the app was left", () => {
    expect(reopensOnHome(null, 5_000_000)).toBe(false);
    expect(reopensOnHome(Number.NaN, 5_000_000)).toBe(false);
  });

  it("lets a notification's thread win, whichever arrives first", () => {
    const left = 0;
    const now = 60 * MIN;
    expect(reopensOnHome(left, now, REOPEN_HOME_AFTER_MS, now - 500)).toBe(false); // link just before
    expect(reopensOnHome(left, now, REOPEN_HOME_AFTER_MS, now + 500)).toBe(false); // clock skew
    expect(reopensOnHome(left, now, REOPEN_HOME_AFTER_MS, now - 30_000)).toBe(true); // an old link
  });

  it("applies in the iPhone app only", () => {
    expect(isIphoneApp({ webkit: { messageHandlers: { lukaApp: {} } } })).toBe(true);
    expect(isIphoneApp({ webkit: { messageHandlers: { lukaMac: {} } } })).toBe(false);
    expect(isIphoneApp({})).toBe(false);
    expect(isIphoneApp(undefined)).toBe(false);
  });

  it("takes a shorter limit only when a test sets one", () => {
    expect(reopenLimitMs({})).toBe(REOPEN_HOME_AFTER_MS);
    expect(reopenLimitMs({ __lukaReopenAfterMs: 3000 })).toBe(3000);
    expect(reopenLimitMs({ __lukaReopenAfterMs: 0 })).toBe(REOPEN_HOME_AFTER_MS);
  });

  it("remembers when the app was left, and forgets when it is back", () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k)
    };
    expect(readLeftAt(storage)).toBeNull();
    writeLeftAt(1234, storage);
    expect(readLeftAt(storage)).toBe(1234);
    writeLeftAt(null, storage);
    expect(readLeftAt(storage)).toBeNull();
  });
});
