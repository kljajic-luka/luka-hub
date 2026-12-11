import { describe, expect, it } from "vitest";
import { applyA11yFlags, combineA11y, installA11yFlags, type NativeA11y } from "../src/utils/a11yFlags.ts";
import { clearanceScroll, probePoints } from "../src/utils/focusUnobscured.ts";

const off = { reduceMotion: false, reduceTransparency: false, increaseContrast: false };

function fakeRoot() {
  const attrs = new Map<string, string>();
  return {
    attrs,
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    removeAttribute: (k: string) => void attrs.delete(k),
    hasAttribute: (k: string) => attrs.has(k)
  };
}

function fakeWindow(matches: Record<string, boolean>) {
  const mqListeners = new Map<string, () => void>();
  const events: string[] = [];
  const root = fakeRoot();
  const win = {
    document: { documentElement: root },
    matchMedia: (q: string) => ({
      get matches() {
        return matches[q] === true;
      },
      addEventListener: (_: string, fn: () => void) => mqListeners.set(q, fn),
      removeEventListener: () => mqListeners.delete(q)
    }),
    addEventListener: () => undefined,
    dispatchEvent: (e: Event) => (events.push(e.type), true)
  } as unknown as Parameters<typeof installA11yFlags>[0] & { __lukaNativeA11y?: NativeA11y; __lukaSetNativeA11y?: (f: NativeA11y) => void };
  return { win, root, events, fire: (q: string) => mqListeners.get(q)?.() };
}

describe("accessibility flags (ADR 0048 E2)", () => {
  it("turns a flag on when either the media query or the native shell says so", () => {
    expect(combineA11y(off, undefined)).toEqual({ ...off, crossFade: false });
    expect(combineA11y({ ...off, increaseContrast: true }, {}).increaseContrast).toBe(true);
    expect(combineA11y(off, { reduceTransparency: true }).reduceTransparency).toBe(true);
    // Reduce Motion implies cross-fade navigation; the iPhone can ask for cross-fade alone.
    expect(combineA11y({ ...off, reduceMotion: true }, {}).crossFade).toBe(true);
    expect(combineA11y(off, { crossFade: true })).toEqual({ ...off, crossFade: true });
  });

  it("writes present-or-absent attributes and says when something changed", () => {
    const root = fakeRoot();
    expect(applyA11yFlags(root, { ...off, crossFade: false, reduceMotion: true })).toBe(true);
    expect([...root.attrs]).toEqual([["data-reduce-motion", "true"]]);
    expect(applyA11yFlags(root, { ...off, crossFade: false, reduceMotion: true })).toBe(false);
    applyA11yFlags(root, { ...off, crossFade: false });
    expect(root.attrs.size).toBe(0);
  });

  it("follows media query changes and native updates without a reload", () => {
    const matches: Record<string, boolean> = {};
    const { win, root, events, fire } = fakeWindow(matches);
    win.__lukaNativeA11y = { increaseContrast: true };
    const stop = installA11yFlags(win);
    expect(root.attrs.get("data-increase-contrast")).toBe("true");
    matches["(prefers-reduced-motion: reduce)"] = true;
    fire("(prefers-reduced-motion: reduce)");
    expect(root.hasAttribute("data-reduce-motion")).toBe(true);
    expect(root.hasAttribute("data-cross-fade")).toBe(true);
    win.__lukaSetNativeA11y!({ reduceTransparency: true });
    expect(root.hasAttribute("data-reduce-transparency")).toBe(true);
    win.__lukaSetNativeA11y!({ reduceTransparency: false, increaseContrast: false });
    expect(root.hasAttribute("data-reduce-transparency")).toBe(false);
    expect(root.hasAttribute("data-increase-contrast")).toBe(false);
    expect(events.filter((e) => e === "luka:a11y").length).toBe(4);
    stop();
    expect(win.__lukaSetNativeA11y).toBeUndefined();
  });
});

describe("focus not obscured (SC 2.4.11)", () => {
  const el = { top: 500, bottom: 530, left: 10, right: 110 };
  it("scrolls down past a bar below the element and up past one above it", () => {
    expect(clearanceScroll(el, { top: 490, bottom: 600, left: 0, right: 800 })).toBe(530 - 490 + 8);
    expect(clearanceScroll(el, { top: 450, bottom: 520, left: 0, right: 800 })).toBe(-(520 - 500 + 8));
  });
  it("leaves an element that is clear alone", () => {
    expect(clearanceScroll(el, { top: 0, bottom: 52, left: 0, right: 800 })).toBe(0);
    expect(clearanceScroll(el, { top: 490, bottom: 600, left: 200, right: 800 })).toBe(0);
  });
  it("probes the centre and four inset corners", () => {
    expect(probePoints(el)).toEqual([[60, 515], [12, 502], [108, 502], [12, 528], [108, 528]]);
  });
});
