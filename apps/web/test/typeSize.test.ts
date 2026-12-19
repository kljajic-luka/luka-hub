import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TYPE_SIZES, applyTypeSize, barRoomIsTight, installTypeSize, typeSizeFromCategory, type NativeType } from "../src/utils/typeSize.ts";

/** ADR 0075 F68: the page follows the iPhone's text size through the app's bridge. */

function fakeRoot() {
  const attrs = new Map<string, string>();
  return {
    attrs,
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    removeAttribute: (k: string) => void attrs.delete(k),
    getAttribute: (k: string) => attrs.get(k) ?? null
  };
}

function fakeWindow() {
  const root = fakeRoot();
  const events: string[] = [];
  const win = {
    document: { documentElement: root },
    dispatchEvent: (e: Event) => (events.push(e.type), true)
  } as unknown as Parameters<typeof installTypeSize>[0] & { __lukaNativeType?: NativeType; __lukaSetNativeType?: (t: NativeType) => void };
  return { win, root, events };
}

const css = (file: string) => fs.readFileSync(path.resolve(__dirname, "../src", file), "utf8");

describe("Dynamic Type on the page (ADR 0075 F68)", () => {
  it("reads every iOS content size category, and nothing else", () => {
    expect(typeSizeFromCategory("UICTContentSizeCategoryL")).toBe("l");
    expect(typeSizeFromCategory("UICTContentSizeCategoryXS")).toBe("xs");
    expect(typeSizeFromCategory("UICTContentSizeCategoryXXXL")).toBe("xxxl");
    expect(typeSizeFromCategory("UICTContentSizeCategoryAccessibilityM")).toBe("ax1");
    expect(typeSizeFromCategory("UICTContentSizeCategoryAccessibilityXXXL")).toBe("ax5");
    expect(typeSizeFromCategory("ax3")).toBe("ax3");
    for (const wrong of ["", "huge", "UICTContentSizeCategoryUnspecified", undefined, 3]) expect(typeSizeFromCategory(wrong)).toBeNull();
    expect(TYPE_SIZES).toHaveLength(12);
  });

  it("marks <html> with the size, and whether text grew or is an accessibility size", () => {
    const root = fakeRoot();
    expect(applyTypeSize(root, "ax3")).toBe(true);
    expect(Object.fromEntries(root.attrs)).toEqual({ "data-type-size": "ax3", "data-type-grow": "true", "data-type-ax": "true" });
    expect(applyTypeSize(root, "ax3")).toBe(false);
    applyTypeSize(root, "xl");
    expect(Object.fromEntries(root.attrs)).toEqual({ "data-type-size": "xl", "data-type-grow": "true" });
    // The default size is marked but changes nothing.
    applyTypeSize(root, "l");
    expect(Object.fromEntries(root.attrs)).toEqual({ "data-type-size": "l" });
    applyTypeSize(root, "s");
    expect(Object.fromEntries(root.attrs)).toEqual({ "data-type-size": "s" });
    applyTypeSize(root, null);
    expect(root.attrs.size).toBe(0);
  });

  it("follows the app at load and on every change, without a reload", () => {
    const { win, root, events } = fakeWindow();
    win.__lukaNativeType = { category: "UICTContentSizeCategoryAccessibilityXXXL" };
    const stop = installTypeSize(win);
    expect(root.attrs.get("data-type-size")).toBe("ax5");
    win.__lukaSetNativeType?.({ category: "UICTContentSizeCategoryXL" });
    expect(root.attrs.get("data-type-size")).toBe("xl");
    expect(root.attrs.has("data-type-ax")).toBe(false);
    expect(events).toEqual(["luka:type-size", "luka:type-size"]);
    // A size the page does not know leaves the last one.
    win.__lukaSetNativeType?.({ category: "UICTContentSizeCategoryUnspecified" });
    expect(root.attrs.get("data-type-size")).toBe("xl");
    stop();
    expect(win.__lukaSetNativeType).toBeUndefined();
  });

  it("scales nothing without the app's bridge: browsers, the Mac and older iPhone apps", () => {
    const { win, root } = fakeWindow();
    installTypeSize(win);
    expect(root.attrs.size).toBe(0);
  });

  it("scales every text size and line height token, and the default size is exactly 1", () => {
    const tokens = css("styles/tokens.css");
    const decls = [...tokens.matchAll(/(--(?:text|leading)-[a-z]+)\s*:\s*([^;]+);/g)].filter(([, name]) => name !== "--text-*");
    expect(decls.length).toBeGreaterThan(20);
    const unscaled = decls.filter(([, , value]) => !/var\(--type-scale(?:-heading)?, 1\)/.test(value)).map(([, name, value]) => `${name}: ${value}`);
    expect(unscaled, "a text size or line height that ignores the iPhone's text size: wrap it as calc(Npx * var(--type-scale, 1))").toEqual([]);
    for (const size of TYPE_SIZES) expect(tokens, `no scale for ${size}`).toMatch(new RegExp(`\\[data-type-size="${size}"\\]\\s*\\{[^}]*--type-scale:`));
    expect(tokens).toMatch(/\[data-type-size="l"\]\s*\{\s*--type-scale:\s*1;\s*--type-scale-heading:\s*1;/);
  });

  it("grows controls only above the default size, so the default size and the Mac cannot change", () => {
    // A `1lh` height in a component's own rule changes it at the default size wherever its line
    // height is a length (Run and Stop in a code block's header grew from 30 to 32 or 34 px).
    const src = path.resolve(__dirname, "../src");
    const files = (fs.readdirSync(src, { recursive: true }) as string[]).map((f) => f.split(path.sep).join("/"));
    const sheets = files.filter((f) => f.endsWith(".css") && f !== "styles/type-size.css");
    expect(sheets).toContain("styles.css");
    for (const file of sheets) {
      expect(css(file), `${file}: a height from 1lh belongs under :root[data-type-grow] in styles/type-size.css`).not.toMatch(/\b1lh\b/);
    }
    // Inline styles and utility classes in components neither.
    for (const file of files.filter((f) => /\.(tsx|ts)$/.test(f))) {
      expect(css(file), `${file}: a 1lh size belongs under :root[data-type-grow] in styles/type-size.css`).not.toMatch(/\b1lh\b/);
    }
    const sized = css("styles/type-size.css");
    const growing = [...sized.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*\b1lh\b[^{}]*)\}/g)];
    expect(growing.length).toBeGreaterThan(5);
    for (const [, selectors] of growing) {
      for (const selector of selectors.trim().split(/,(?![^()]*\))/)) {
        expect(selector.trim(), "a growing height outside :root[data-type-grow]").toMatch(/^:root\[data-type-grow\]/);
      }
    }
  });

  it("folds the cards above the bar only when the bar and keyboard leave under 120 px", () => {
    // Upright: the bar and tab bar, then the keyboard. On its side with the keyboard up.
    expect(barRoomIsTight(874, "118px")).toBe(false);
    expect(barRoomIsTight(874, "454px")).toBe(false);
    expect(barRoomIsTight(402, "332px")).toBe(true);
    expect(barRoomIsTight(402, "282px")).toBe(false);
    // Browsers, the Mac and pages before the app sets it.
    expect(barRoomIsTight(402, "")).toBe(false);
    expect(css("styles/type-size.css")).toMatch(/\[data-bar-tight\][^{]*footer[^{]*\{\s*display: none;/);
  });
});
