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
