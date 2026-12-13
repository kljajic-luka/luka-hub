import { describe, expect, it, vi } from "vitest";
import { createSheetStack, hasNativeSheet, type SheetWindow } from "../src/utils/nativeSheet.ts";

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
