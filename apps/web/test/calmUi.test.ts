import { afterEach, expect, it, vi } from "vitest";
import { readCalmUi, toggleCalmUi } from "../src/utils/calmUi.ts";

afterEach(() => vi.unstubAllGlobals());

it("keeps explicit off and reports only the Calm UI change to this page", () => {
  const store = new Map([["luka_hub_sounds", "1"]]);
  const page = Object.assign(new EventTarget(), {
    localStorage: { getItem: store.get.bind(store), setItem: store.set.bind(store) }
  });
  vi.stubGlobal("window", page);
  const seen: boolean[] = [];
  page.addEventListener("luka:calmUi", () => seen.push(readCalmUi()));
  expect(readCalmUi()).toBe(false);
  toggleCalmUi();
  toggleCalmUi();
  expect(seen).toEqual([true, false]);
  expect(Object.fromEntries(store)).toEqual({ luka_hub_sounds: "1", calmUi: "0" });
});

it("uses iPhone Settings over a stale page choice and reports both toggles", () => {
  const postMessage = vi.fn();
  const page = Object.assign(new EventTarget(), {
    localStorage: { getItem: () => "1" },
    __lukaNativeCalmUi: false,
    webkit: { messageHandlers: { lukaApp: { postMessage } } }
  });
  vi.stubGlobal("window", page);
  expect(readCalmUi()).toBe(false);
  toggleCalmUi();
  expect(readCalmUi()).toBe(true);
  toggleCalmUi();
  expect(postMessage.mock.calls).toEqual([[{ cmd: "calmUi", enabled: true }], [{ cmd: "calmUi", enabled: false }]]);
});

it("still rolls back in memory when storage is unavailable", () => {
  vi.stubGlobal("window", new EventTarget());
  toggleCalmUi();
  expect(readCalmUi()).toBe(true);
  toggleCalmUi();
  expect(readCalmUi()).toBe(false);
});

// ADR 0071: an absent setting is on for a wide window outside the iPhone app.
type Page = EventTarget & Record<string, unknown>;
function pageAt(width: number, init: { stored?: string; native?: boolean; app?: boolean } = {}) {
  const store = new Map<string, string>(init.stored === undefined ? [] : [["calmUi", init.stored]]);
  const lists = new Set<() => void>();
  const page: Page = Object.assign(new EventTarget(), {
    innerWidth: width,
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    matchMedia: (query: string) => ({
      get matches() {
        return query === "(max-width: 899.98px)" ? page.innerWidth < 900 : false;
      },
      addEventListener: (_: string, fn: () => void) => void lists.add(fn),
      removeEventListener: (_: string, fn: () => void) => void lists.delete(fn)
    }),
    ...(init.native === undefined ? {} : { __lukaNativeCalmUi: init.native }),
    ...(init.app ? { webkit: { messageHandlers: { lukaApp: { postMessage: vi.fn() } } } } : {})
  });
  vi.stubGlobal("window", page);
  return { page, store, resize: (w: number) => { page.innerWidth = w; lists.forEach((fn) => fn()); } };
}
const fresh = async () => {
  vi.resetModules();
  return import("../src/utils/calmUi.ts");
};

it("defaults to on at 1440 and off at 390 when nothing is stored", async () => {
  const { readCalmUi } = await fresh();
  pageAt(1440);
  expect(readCalmUi()).toBe(true);
  pageAt(390);
  expect(readCalmUi()).toBe(false);
  pageAt(900);
  expect(readCalmUi()).toBe(true);
  pageAt(899);
  expect(readCalmUi()).toBe(false);
});

it("never overrides an explicit choice, on or off, at any width", async () => {
  const { readCalmUi } = await fresh();
  const wideOff = pageAt(1440, { stored: "0" });
  expect(readCalmUi()).toBe(false);
  expect(wideOff.store.get("calmUi")).toBe("0");
  const narrowOn = pageAt(390, { stored: "1" });
  expect(readCalmUi()).toBe(true);
  expect(narrowOn.store.get("calmUi")).toBe("1");
});

it("treats an old or unreadable stored value as no choice and leaves it alone", async () => {
  const { readCalmUi } = await fresh();
  const old = pageAt(1440, { stored: "true" });
  expect(readCalmUi()).toBe(true);
  expect(old.store.get("calmUi")).toBe("true");
  pageAt(390, { stored: "" });
  expect(readCalmUi()).toBe(false);
});

it("keeps the iPhone app off by default and lets its Settings choice win", async () => {
  const { readCalmUi } = await fresh();
  pageAt(1440, { app: true });
  expect(readCalmUi()).toBe(false);
  pageAt(1440, { app: true, native: false });
  expect(readCalmUi()).toBe(false);
  pageAt(390, { app: true, native: true });
  expect(readCalmUi()).toBe(true);
});

it("follows a window resize across the line until the reader chooses, then stays put", async () => {
  const { readCalmUi, toggleCalmUi } = await fresh();
  const { page, store, resize } = pageAt(1440);
  const seen: boolean[] = [];
  page.addEventListener("luka:calmUi", () => seen.push(readCalmUi()));
  expect(readCalmUi()).toBe(true);
  resize(390);
  expect(readCalmUi()).toBe(false);
  resize(1440);
  expect(readCalmUi()).toBe(true);
  toggleCalmUi();
  expect(store.get("calmUi")).toBe("0");
  resize(390);
  resize(1440);
  expect(readCalmUi()).toBe(false);
  toggleCalmUi();
  expect(store.get("calmUi")).toBe("1");
  expect(seen).toEqual([false, true]);
});

it("rolls back from the default and rolls forward again", async () => {
  const { readCalmUi, toggleCalmUi } = await fresh();
  const { store } = pageAt(1440);
  toggleCalmUi();
  expect(readCalmUi()).toBe(false);
  expect(store.get("calmUi")).toBe("0");
  toggleCalmUi();
  expect(readCalmUi()).toBe(true);
});
