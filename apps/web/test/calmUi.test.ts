import { afterEach, expect, it, vi } from "vitest";
import { readCalmUi, toggleCalmUi } from "../src/utils/calmUi.ts";
import { isUnboundDraft, LEGACY_HOME_DRAFT, resolveDraftKey } from "../src/utils/draftRouting.ts";

afterEach(() => vi.unstubAllGlobals());

it("stores each explicit choice and reports only the Calm UI change to this page", () => {
  const store = new Map([["luka_hub_sounds", "1"]]);
  const page = Object.assign(new EventTarget(), {
    localStorage: { getItem: store.get.bind(store), setItem: store.set.bind(store) }
  });
  vi.stubGlobal("window", page);
  const seen: boolean[] = [];
  page.addEventListener("luka:calmUi", () => seen.push(readCalmUi()));
  expect(readCalmUi()).toBe(true);
  toggleCalmUi();
  expect(store.get("calmUi")).toBe("0");
  toggleCalmUi();
  expect(seen).toEqual([false, true]);
  expect(Object.fromEntries(store)).toEqual({ luka_hub_sounds: "1", calmUi: "1" });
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
  expect(readCalmUi()).toBe(true);
  toggleCalmUi();
  expect(readCalmUi()).toBe(false);
  toggleCalmUi();
  expect(readCalmUi()).toBe(true);
});

// ADR 0071 and plan slice 21: an absent setting is on everywhere; a wide window is always Calm.
type Page = EventTarget & Record<string, unknown>;
function pageAt(width: number, init: { stored?: string; native?: boolean; app?: boolean; mac?: boolean; nav?: boolean; extra?: Record<string, string> } = {}) {
  const store = new Map<string, string>([...(init.stored === undefined ? [] : [["calmUi", init.stored] as const]), ...Object.entries(init.extra ?? {})]);
  const lists = new Set<() => void>();
  const page: Page = Object.assign(new EventTarget(), {
    innerWidth: width,
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k)
    },
    sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    matchMedia: (query: string) => ({
      get matches() {
        return query === "(max-width: 899.98px)" ? page.innerWidth < 900 : false;
      },
      addEventListener: (_: string, fn: () => void) => void lists.add(fn),
      removeEventListener: (_: string, fn: () => void) => void lists.delete(fn)
    }),
    ...(init.native === undefined ? {} : { __lukaNativeCalmUi: init.native }),
    ...(init.app ? { webkit: { messageHandlers: { lukaApp: { postMessage: vi.fn() } } } } : {}),
    ...(init.mac ? { webkit: { messageHandlers: { lukaMac: { postMessage: vi.fn() } } } } : {}),
    ...(init.nav ? { __lukaNativeNav: 1 } : {})
  });
  vi.stubGlobal("window", page);
  return { page, store, resize: (w: number) => { page.innerWidth = w; lists.forEach((fn) => fn()); } };
}
const fresh = async () => {
  vi.resetModules();
  return import("../src/utils/calmUi.ts");
};

it("defaults to on at every width when nothing is stored", async () => {
  const { readCalmUi } = await fresh();
  for (const width of [1440, 900, 899, 390]) {
    const { store } = pageAt(width);
    expect(readCalmUi()).toBe(true);
    expect(store.has("calmUi")).toBe(false);
  }
});

// Slice 20b: the Mac legacy layout is gone. A wide window is Calm whatever is stored, and the
// switch works only where a legacy layout still exists: a narrow window and the iPhone app.
it("shows Calm on a wide window whatever is stored, and keeps a narrow window's choice", async () => {
  const { readCalmUi } = await fresh();
  const wideOff = pageAt(1440, { stored: "0" });
  expect(readCalmUi()).toBe(true);
  expect(wideOff.store.get("calmUi")).toBe("0");
  const narrowOn = pageAt(390, { stored: "1" });
  expect(readCalmUi()).toBe(true);
  expect(narrowOn.store.get("calmUi")).toBe("1");
  pageAt(390, { stored: "0" });
  expect(readCalmUi()).toBe(false);
});

it("treats an old or unreadable stored value as no choice and leaves it alone", async () => {
  const { readCalmUi } = await fresh();
  const old = pageAt(1440, { stored: "true" });
  expect(readCalmUi()).toBe(true);
  expect(old.store.get("calmUi")).toBe("true");
  const empty = pageAt(390, { stored: "" });
  expect(readCalmUi()).toBe(true);
  expect(empty.store.get("calmUi")).toBe("");
});

it("lets the iPhone app's Settings choice win on the phone, and an iPad's wide window is Calm", async () => {
  const { readCalmUi } = await fresh();
  pageAt(1440, { app: true, nav: true });
  expect(readCalmUi()).toBe(true);
  pageAt(1440, { app: true, nav: true, native: false });
  expect(readCalmUi()).toBe(false);
  pageAt(390, { app: true, native: true });
  expect(readCalmUi()).toBe(true);
  pageAt(390, { app: true, native: false });
  expect(readCalmUi()).toBe(false);
  // The iPad app has no native bar, so at 900 px and wider it is a wide window like the Mac.
  pageAt(1180, { app: true, native: false });
  expect(readCalmUi()).toBe(true);
});

it("follows a window resize: Calm when wide, the stored choice when narrow", async () => {
  const { readCalmUi, toggleCalmUi } = await fresh();
  const { page, store, resize } = pageAt(1440);
  const seen: boolean[] = [];
  page.addEventListener("luka:calmUi", () => seen.push(readCalmUi()));
  expect(readCalmUi()).toBe(true);
  resize(390);
  expect(readCalmUi()).toBe(true);
  toggleCalmUi();
  expect(store.get("calmUi")).toBe("0");
  expect(readCalmUi()).toBe(false);
  resize(1440);
  expect(readCalmUi()).toBe(true);
  resize(390);
  expect(readCalmUi()).toBe(false);
  toggleCalmUi();
  expect(store.get("calmUi")).toBe("1");
  expect(seen).toEqual([false, true]);
});

it("offers no switch on a wide window: a toggle there stores nothing and changes nothing", async () => {
  const { readCalmUi, toggleCalmUi, calmUiSwitchable } = await fresh();
  const { page, store, resize } = pageAt(1440);
  const seen: boolean[] = [];
  page.addEventListener("luka:calmUi", () => seen.push(readCalmUi()));
  expect(calmUiSwitchable()).toBe(false);
  toggleCalmUi();
  expect(readCalmUi()).toBe(true);
  expect(store.has("calmUi")).toBe(false);
  expect(seen).toEqual([]);
  resize(899);
  expect(calmUiSwitchable()).toBe(true);
  pageAt(1440, { app: true, nav: true, native: false });
  expect(calmUiSwitchable()).toBe(true);
});

it("upgrades an old Mac rollback once, keeping the draft, the queue and the thread", async () => {
  const { readCalmUi, migrateCalmUi } = await fresh();
  const { loadComposerDrafts } = await import("../src/utils/composerDrafts.ts");
  const drafts = JSON.stringify({ [LEGACY_HOME_DRAFT]: "words typed on the old Home", t1: "a reply in progress" });
  const queue = JSON.stringify({ t1: [{ id: "q1", text: "queued after the run" }] });
  const extra = { "luka-hub-composer-drafts-v1": drafts, "luka-hub-queued-texts-v1": queue, luka_last_thread_id: "t1" };
  const { store, resize } = pageAt(1440, { stored: "0", extra });
  const before = new Map(store);
  migrateCalmUi();
  expect(store.has("calmUi")).toBe(false);
  expect(store.get("calmUiWide")).toBe("1");
  for (const key of Object.keys(extra)) expect(store.get(key)).toBe(before.get(key));
  expect(readCalmUi()).toBe(true);
  // The old Home draft is shown in Calm as a draft without a project, never dropped or copied.
  const loaded = loadComposerDrafts();
  const home = resolveDraftKey({ calm: readCalmUi(), threadId: null, workspaceId: "ws1", drafts: loaded });
  expect(home).toBe(LEGACY_HOME_DRAFT);
  expect(loaded[home]).toBe("words typed on the old Home");
  expect(isUnboundDraft(home, true)).toBe(true);
  expect(loaded[resolveDraftKey({ calm: true, threadId: "t1", workspaceId: "ws1", drafts: loaded })]).toBe("a reply in progress");
  // Once: a narrow window's later "0" survives the next wide launch.
  resize(390);
  store.set("calmUi", "0");
  resize(1440);
  migrateCalmUi();
  expect(store.get("calmUi")).toBe("0");
  resize(390);
  expect(readCalmUi()).toBe(false);
});

it("leaves a narrow window's stored off alone and does not mark it migrated", async () => {
  const { migrateCalmUi } = await fresh();
  const { store } = pageAt(390, { stored: "0" });
  migrateCalmUi();
  expect(store.get("calmUi")).toBe("0");
  expect(store.has("calmUiWide")).toBe(false);
  const wideOn = pageAt(1440, { stored: "1" });
  migrateCalmUi();
  expect(wideOn.store.get("calmUi")).toBe("1");
  expect(wideOn.store.get("calmUiWide")).toBe("1");
});

// Plan slice 21 (ADR 0071): the iPhone app and a window under 900 px read as Calm when nothing is
// stored. A stored "0" stays legacy and a stored "1" stays Calm, as 20a did on the Mac. Only a
// choice is ever written, by the switch, so drafts, the queue and the last thread stay as they were.
it("reads unset as Calm and keeps 0 and 1 at 390 and in a narrow Mac window, with a retained draft", async () => {
  const { readCalmUi, migrateCalmUi } = await fresh();
  const { loadComposerDrafts } = await import("../src/utils/composerDrafts.ts");
  const drafts = JSON.stringify({ [LEGACY_HOME_DRAFT]: "words typed on the old Home", t1: "a reply in progress" });
  const queue = JSON.stringify({ t1: [{ id: "q1", text: "queued after the run" }] });
  const extra = { "luka-hub-composer-drafts-v1": drafts, "luka-hub-queued-texts-v1": queue, luka_last_thread_id: "t1" };
  const surfaces = {
    "a browser at 390": { width: 390 },
    "the iPhone app at 390 without its Settings value": { width: 390, app: true, nav: true },
    "the Mac app at 820": { width: 820, mac: true },
    "a browser at 820": { width: 820 }
  };
  for (const [surface, at] of Object.entries(surfaces)) {
    for (const [stored, calm] of [[undefined, true], ["0", false], ["1", true]] as const) {
      const { store } = pageAt(at.width, { ...at, stored, extra });
      const before = new Map(store);
      migrateCalmUi();
      expect(readCalmUi(), `${surface}, stored ${stored}`).toBe(calm);
      expect(new Map(store), `${surface}, stored ${stored}: nothing is written`).toEqual(before);
      const loaded = loadComposerDrafts();
      const home = resolveDraftKey({ calm, threadId: null, workspaceId: "ws1", drafts: loaded });
      expect(loaded[home]).toBe("words typed on the old Home");
      expect(isUnboundDraft(home, calm)).toBe(calm);
      expect(loaded[resolveDraftKey({ calm, threadId: "t1", workspaceId: "ws1", drafts: loaded })]).toBe("a reply in progress");
    }
  }
});

it("lets the iPhone app's Settings value win over the page's own storage at 390", async () => {
  const { readCalmUi } = await fresh();
  // The shell injects its value before the page runs; with nothing stored there it is on (HubSettings.calmUi).
  for (const native of [true, false]) {
    for (const stored of [undefined, "0", "1"]) {
      pageAt(390, { app: true, nav: true, native, stored });
      expect(readCalmUi(), `native ${native}, stored ${stored}`).toBe(native);
    }
  }
});
