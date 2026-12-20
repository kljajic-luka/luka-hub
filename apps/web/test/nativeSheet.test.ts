import { describe, expect, it, vi } from "vitest";
import { calmPhoneSupported, createSheetStack, hasNativeSheet, type SheetWindow } from "../src/utils/nativeSheet.ts";
import { inspectorSheetDetent } from "../src/features/changes-inspector/useInspectorShellState.ts";

function fakeWindow(opts: { flag?: boolean; bridge?: boolean; width?: number }): SheetWindow {
  return {
    __lukaNativeSheet: opts.flag ? 1 : undefined,
    innerWidth: opts.width ?? 402,
    webkit: opts.bridge ? { messageHandlers: { lukaApp: { postMessage: () => undefined } } } : undefined
  } as unknown as SheetWindow;
}

describe("native sheets (ADR 0048 F5)", () => {
  it("are on only in an iPhone app that has them, on a phone-wide screen", () => {
    expect(hasNativeSheet(fakeWindow({ flag: true, bridge: true }))).toBe(true);
    expect(hasNativeSheet(fakeWindow({ flag: false, bridge: true }))).toBe(false); // older app
    expect(hasNativeSheet(fakeWindow({ flag: true, bridge: false }))).toBe(false); // browser, Mac app
    expect(hasNativeSheet(fakeWindow({ flag: true, bridge: true, width: 820 }))).toBe(false); // side panel there
  });

  it("follows the same media query as the layout, not a width that lags a turn of the phone", () => {
    // Found in the simulator (12a): turning landscape to portrait, the layout's query said
    // "phone" while innerWidth still read the old 874. The Calm phone gate saw "not a phone"
    // and, with nothing to render again, stayed on the old Home until the app restarted.
    const turning = (queryMatches: boolean, innerWidth: number) =>
      ({
        ...fakeWindow({ flag: true, bridge: true }),
        __lukaCalmRoot: 1,
        innerWidth,
        matchMedia: () => ({ matches: queryMatches })
      }) as unknown as SheetWindow;
    expect(hasNativeSheet(turning(true, 874))).toBe(true);
    expect(calmPhoneSupported(turning(true, 874))).toBe(true);
    expect(hasNativeSheet(turning(false, 402))).toBe(false);
  });

  it("shows the newest sheet and brings back the one below", () => {
    const posted: Record<string, unknown>[] = [];
    const stack = createSheetStack((m) => posted.push(m));
    stack.open({ id: "inspector", detent: "medium", onClose: () => undefined });
    stack.open({ id: "file", detent: "large", onClose: () => undefined });
    expect(posted.at(-1)).toEqual({ cmd: "sheet", open: true, id: "file", detent: "large", retarget: true });
    stack.close("file");
    expect(posted.at(-1)).toEqual({ cmd: "sheet", open: true, id: "inspector", detent: "medium", retarget: true });
    stack.close("inspector");
    expect(posted.at(-1)).toEqual({ cmd: "sheet", open: false });
    expect(stack.size()).toBe(0);
  });

  it("comes back at the height the reader had dragged it to", () => {
    const posted: Record<string, unknown>[] = [];
    const stack = createSheetStack((m) => posted.push(m));
    stack.open({ id: "inspector", detent: "medium", onClose: () => undefined });
    stack.resized("inspector", "large");
    stack.resized("gone", "medium");
    expect(posted).toHaveLength(1); // the app moved it itself
    stack.open({ id: "review-file", detent: "large", onClose: () => undefined });
    stack.close("review-file");
    expect(posted.at(-1)).toEqual({ cmd: "sheet", open: true, id: "inspector", detent: "large", retarget: true });
  });

  it("grows in place for Files and Changes, and never shrinks on its own (ADR 0075 F40)", () => {
    const posted: Record<string, unknown>[] = [];
    const stack = createSheetStack((m) => posted.push(m));
    stack.open({ id: "inspector", detent: "medium", onClose: () => undefined });
    stack.grow("inspector");
    // One open at full height, never a close in between: the sheet keeps its content and place.
    expect(posted).toEqual([
      { cmd: "sheet", open: true, id: "inspector", detent: "medium", retarget: true },
      { cmd: "sheet", open: true, id: "inspector", detent: "large", retarget: true }
    ]);
    stack.grow("inspector");
    stack.grow("never-opened");
    expect(posted).toHaveLength(2);
    // Under another sheet it grows quietly and comes back full height.
    stack.resized("inspector", "medium");
    stack.open({ id: "file", detent: "large", onClose: () => undefined });
    stack.grow("inspector");
    expect(posted).toHaveLength(3);
    stack.close("file");
    expect(posted.at(-1)).toEqual({ cmd: "sheet", open: true, id: "inspector", detent: "large", retarget: true });
    expect(inspectorSheetDetent("overview")).toBe("medium");
    expect(inspectorSheetDetent("context")).toBe("medium");
    expect(inspectorSheetDetent("health")).toBe("medium");
    expect(inspectorSheetDetent("files")).toBe("large");
    expect(inspectorSheetDetent("changes")).toBe("large");
  });

  it("does not move the sheet when one underneath closes", () => {
    const posted: Record<string, unknown>[] = [];
    const stack = createSheetStack((m) => posted.push(m));
    stack.open({ id: "inspector", detent: "medium", onClose: () => undefined });
    stack.open({ id: "file", detent: "large", onClose: () => undefined });
    stack.close("inspector");
    expect(posted.at(-1)).toEqual({ cmd: "sheet", open: true, id: "file", detent: "large", retarget: false });
    stack.close("never-opened");
    expect(posted).toHaveLength(3);
  });

  it("closes everything in it when swiped away, newest first", () => {
    const stack = createSheetStack(() => undefined);
    const order: string[] = [];
    stack.open({ id: "inspector", detent: "medium", onClose: () => order.push("inspector") });
    stack.open({ id: "file", detent: "large", onClose: () => order.push("file") });
    stack.dismissed();
    expect(order).toEqual(["file", "inspector"]);
    expect(stack.top()).toBeNull();
  });

  it("steps aside for a dialog in the page and comes back after", () => {
    const post = vi.fn();
    const stack = createSheetStack(post);
    stack.suspend(true);
    expect(post).not.toHaveBeenCalled(); // nothing was open
    stack.suspend(false);
    stack.open({ id: "inspector", detent: "medium", onClose: () => undefined });
    stack.suspend(true);
    expect(post).toHaveBeenLastCalledWith({ cmd: "sheet", open: false });
    expect(stack.size()).toBe(1);
    stack.suspend(false);
    expect(post).toHaveBeenLastCalledWith({ cmd: "sheet", open: true, id: "inspector", detent: "medium", retarget: true });
  });
});

describe("Calm phone root (CU18)", () => {
  it("uses the browser fallback, requiring a versioned opt-in inside the app", () => {
    const old = fakeWindow({ bridge: true, flag: true });
    expect(calmPhoneSupported(fakeWindow({}))).toBe(true);
    expect(calmPhoneSupported(old)).toBe(false);
    expect(calmPhoneSupported({ ...old, __lukaCalmRoot: 1 })).toBe(true);
    expect(calmPhoneSupported({ ...old, __lukaCalmRoot: 2 })).toBe(false);
    expect(calmPhoneSupported({ ...old, __lukaCalmRoot: 1, __lukaNativeSheet: undefined })).toBe(false);
  });
  it("ignores late dismissals under a modal or after replacement", () => {
    const close = vi.fn();
    const stack = createSheetStack(vi.fn());
    stack.open({ id: "inbox", detent: "large", onClose: close });
    stack.dismissed("projects");
    stack.suspend(true);
    stack.dismissed("inbox");
    expect(close).not.toHaveBeenCalled();
    stack.suspend(false);
    stack.dismissed("inbox");
    stack.dismissed("inbox");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("forwards fixed detent only when requested (F59)", () => {
    const posted: Record<string, unknown>[] = [];
    const stack = createSheetStack((m) => posted.push(m));
    stack.open({ id: "attachment-viewer", detent: "large", fixed: true, onClose: () => undefined });
    expect(posted.at(-1)).toEqual({ cmd: "sheet", open: true, id: "attachment-viewer", detent: "large", retarget: true, fixed: true });
    stack.open({ id: "inspector", detent: "medium", onClose: () => undefined });
    expect(posted.at(-1)).toEqual({ cmd: "sheet", open: true, id: "inspector", detent: "medium", retarget: true });
  });
});
