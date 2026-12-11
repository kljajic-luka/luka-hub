import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installWindowDrag, isDragSpot } from "../src/utils/windowDrag.ts";

/** An element as far as `closest` goes: it matches when one of its own or its ancestors' selectors is listed. */
const el = (...selectors: string[]) => ({ closest: (list: string) => (list.split(", ").some((s) => selectors.includes(s)) ? {} : null) }) as unknown as EventTarget;
const empty = el("header");

describe("isDragSpot", () => {
  it("is any spot in the title bar that is not a control", () => {
    expect(isDragSpot(empty, 10, 52)).toBe(true);
    expect(isDragSpot(empty, 51.9, 52)).toBe(true);
    for (const s of ["button", "input", '[role="separator"]', "[data-message-id]", "[data-no-drag]"]) expect(isDragSpot(el(s), 10, 52), s).toBe(false);
  });

  it("ends at the title bar's height and needs one", () => {
    expect(isDragSpot(empty, 52, 52)).toBe(false);
    expect(isDragSpot(empty, 10, Number.NaN)).toBe(false);
    expect(isDragSpot(null, 10, 52)).toBe(false);
  });
});

describe("installWindowDrag", () => {
  const post = vi.fn();
  const root = { dataset: { macChrome: "true" } as Record<string, string>, style: { getPropertyValue: () => "52px" } };
  let onDown: ((e: unknown) => void) | undefined;
  const win = (shell: boolean) =>
    ({
      document: { documentElement: root },
      addEventListener: (_: string, fn: (e: unknown) => void) => { onDown = fn; },
      webkit: shell ? { messageHandlers: { lukaMac: { postMessage: post } } } : undefined
    }) as unknown as Window;
  const press = (over: Record<string, unknown> = {}) => {
    const e = { button: 0, ctrlKey: false, defaultPrevented: false, clientY: 12, detail: 1, target: empty, preventDefault: vi.fn(), ...over };
    onDown?.(e);
    return e;
  };

  beforeEach(() => {
    post.mockClear();
    onDown = undefined;
    root.dataset.macChrome = "true";
  });
  afterEach(() => vi.restoreAllMocks());

  it("reports a press and its click count, and keeps the caret where it was", () => {
    installWindowDrag(win(true));
    expect(press().preventDefault).toHaveBeenCalled();
    press({ detail: 2 });
    expect(post.mock.calls).toEqual([[{ cmd: "titlebarPress", clicks: 1 }], [{ cmd: "titlebarPress", clicks: 2 }]]);
  });

  it("leaves buttons, right-clicks and everything below the bar alone", () => {
    installWindowDrag(win(true));
    press({ target: el("button") });
    press({ button: 2 });
    press({ ctrlKey: true });
    expect(press({ clientY: 200 }).preventDefault).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("does nothing in an older shell or a browser", () => {
    delete root.dataset.macChrome;
    installWindowDrag(win(true));
    press();
    expect(post).not.toHaveBeenCalled();
    onDown = undefined;
    installWindowDrag(win(false));
    expect(onDown).toBeUndefined();
  });
});
