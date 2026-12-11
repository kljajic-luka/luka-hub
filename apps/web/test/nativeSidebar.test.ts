import { describe, expect, it, vi } from "vitest";
import { hasNativeSidebar, mirrorAttributes, postSidebar, type SidebarWindow } from "../src/utils/nativeSidebar.ts";

const shell = (on: boolean, post = vi.fn()) => ({ __lukaNativeSidebar: on, webkit: { messageHandlers: { lukaMac: { postMessage: post } } } }) as unknown as SidebarWindow;

/** Only the attribute methods `mirrorAttributes` uses. */
const el = (attrs: Record<string, string>) => {
  const map = new Map(Object.entries(attrs));
  return {
    map,
    getAttributeNames: () => [...map.keys()],
    getAttribute: (n: string) => map.get(n) ?? null,
    hasAttribute: (n: string) => map.has(n),
    setAttribute: (n: string, v: string) => void map.set(n, v),
    removeAttribute: (n: string) => void map.delete(n)
  };
};

describe("native sidebar", () => {
  it("needs both the switch and the Mac bridge", () => {
    expect(hasNativeSidebar(shell(true))).toBe(true);
    expect(hasNativeSidebar(shell(false))).toBe(false);
    expect(hasNativeSidebar({ __lukaNativeSidebar: true } as unknown as SidebarWindow)).toBe(false);
    expect(hasNativeSidebar(undefined)).toBe(false);
  });

  it("tells the shell its state", () => {
    const post = vi.fn();
    postSidebar({ collapsed: false, width: 280, animated: true }, shell(true, post));
    expect(post).toHaveBeenCalledWith({ cmd: "sidebar", collapsed: false, width: 280, animated: true });
  });

  it("gives the sidebar's document the page's theme and flags, and takes them away again", () => {
    const page = el({ "data-theme": "light", "data-reduce-transparency": "true", style: "--mac-titlebar-h: 52px" });
    const side = el({ "data-surface": "sidebar", "data-theme": "dark", "data-increase-contrast": "true" });
    mirrorAttributes(page as unknown as Element, side as unknown as Element);
    expect(Object.fromEntries(side.map)).toEqual({
      "data-surface": "sidebar", "data-theme": "light", "data-reduce-transparency": "true", style: "--mac-titlebar-h: 52px"
    });
  });
});
