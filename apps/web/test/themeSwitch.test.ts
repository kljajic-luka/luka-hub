import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyTheme } from "../src/features/settings/themeSwitch.ts";

/**
 * ADR 0073 F70 A, M11: an appearance change lands in one frame. The new colours and the meta
 * colour go on together, and no element runs its own colour transition through the change
 * (the near-blank frame and the half-drawn pills of the audit).
 */

function fakeDoc(theme: "light" | "dark") {
  const attrs = new Map<string, string>([["data-theme", theme]]);
  const log: string[] = [];
  const meta = { content: "", setAttribute: (_: string, v: string) => void ((meta.content = v), log.push(`meta=${v}`)) };
  const doc = {
    documentElement: {
      setAttribute: (k: string, v: string) => void (attrs.set(k, v), log.push(`${k}=${v}`)),
      removeAttribute: (k: string) => void (attrs.delete(k), log.push(`-${k}`)),
      getAttribute: (k: string) => attrs.get(k) ?? null
    },
    querySelector: (sel: string) => (sel === 'meta[name="theme-color"]' ? meta : null)
  };
  const frames: Array<() => void> = [];
  const frame = (fn: () => void) => void frames.push(fn);
  const tick = () => frames.splice(0).forEach((fn) => fn());
  return { doc, attrs, log, meta, frame, tick };
}

describe("appearance changes in one frame (F70 A)", () => {
  it("puts the theme, the transition freeze and the meta colour on in the same call", () => {
    const d = fakeDoc("light");
    const canvas = () => (d.attrs.get("data-theme") === "dark" ? "oklch(19% 0.006 285)" : "oklch(99% 0.002 285)");
    expect(applyTheme("dark", { doc: d.doc, frame: d.frame, canvas })).toBe(true);
    // The freeze comes first, so no transition starts from the old colours.
    expect(d.log).toEqual(["data-theme-switching=true", "data-theme=dark", "meta=oklch(19% 0.006 285)"]);
    expect(d.meta.content).toBe("oklch(19% 0.006 285)");
  });

  it("lifts the freeze only after the new colours have painted (two frames)", () => {
    const d = fakeDoc("dark");
    applyTheme("light", { doc: d.doc, frame: d.frame, canvas: () => "x" });
    expect(d.attrs.has("data-theme-switching")).toBe(true);
    d.tick();
    expect(d.attrs.has("data-theme-switching")).toBe(true);
    d.tick();
    expect(d.attrs.has("data-theme-switching")).toBe(false);
  });

  it("keeps the freeze through a quick second change, and does nothing for the same theme", () => {
    const d = fakeDoc("dark");
    expect(applyTheme("dark", { doc: d.doc, frame: d.frame, canvas: () => "x" })).toBe(false);
    expect(d.log).toEqual([]);
    applyTheme("light", { doc: d.doc, frame: d.frame, canvas: () => "x" });
    d.tick();
    applyTheme("dark", { doc: d.doc, frame: d.frame, canvas: () => "x" });
    d.tick();
    // Two frames after the first change, but one after the second: still frozen.
    expect(d.attrs.has("data-theme-switching")).toBe(true);
    d.tick();
    expect(d.attrs.has("data-theme-switching")).toBe(false);
    expect(d.attrs.get("data-theme")).toBe("dark");
  });

  it("freezes every element's transitions while it switches", () => {
    const tokens = fs.readFileSync(path.resolve(__dirname, "../src/styles/tokens.css"), "utf8");
    expect(tokens).toMatch(/html:root\[data-theme-switching\] \*,\s*html:root\[data-theme-switching\] \*::before,\s*html:root\[data-theme-switching\] \*::after\s*\{\s*transition: none !important;/);
    // It must outrank Reduce Motion's colour fades (`:root[data-reduce-motion] *`, 0-2-0).
    const styles = fs.readFileSync(path.resolve(__dirname, "../src/styles.css"), "utf8");
    expect(styles).toMatch(/:root\[data-reduce-motion\] \*,/);
  });

  it("the settings hook applies the theme in the handler, not after React renders", () => {
    const hook = fs.readFileSync(path.resolve(__dirname, "../src/features/settings/useSettings.ts"), "utf8");
    // The system's change and the toggle each call applyTheme before they set React state.
    expect(hook.match(/applyTheme\(/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(hook).not.toMatch(/useEffect\(\(\) => \{\s*document\.documentElement\.setAttribute\("data-theme"/);
  });
});
