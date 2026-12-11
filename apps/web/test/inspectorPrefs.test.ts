import { describe, expect, it } from "vitest";
import {
  INSPECTOR_WIDTH_DEFAULT,
  clampInspectorWidth,
  inspectorLayout,
  inspectorShortcut,
  readInspectorPrefs,
  writeInspectorPrefs
} from "../src/utils/inspectorPrefs.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    map
  };
}

const key = (code: string, mods: Partial<Record<"altKey" | "metaKey" | "ctrlKey" | "shiftKey", boolean>> = {}) => ({
  code,
  altKey: false,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  ...mods
});

describe("inspector prefs (ADR 0048 D1)", () => {
  it("starts closed at 340 px on the overview", () => {
    expect(readInspectorPrefs("p1", memoryStorage())).toEqual({ open: false, width: 340, view: "overview" });
  });

  it("remembers width, open state and view per project", () => {
    const store = memoryStorage();
    writeInspectorPrefs("p1", { open: true, width: 420, view: "changes" }, store);
    writeInspectorPrefs("p2", { open: false, width: 300, view: "context" }, store);
    expect(readInspectorPrefs("p1", store)).toEqual({ open: true, width: 420, view: "changes" });
    expect(readInspectorPrefs("p2", store)).toEqual({ open: false, width: 300, view: "context" });
    expect(readInspectorPrefs("p3", store).open).toBe(false);
  });

  it("clamps width to 260–480 and survives junk", () => {
    expect(clampInspectorWidth(100)).toBe(260);
    expect(clampInspectorWidth(900)).toBe(480);
    expect(clampInspectorWidth(Number.NaN)).toBe(INSPECTOR_WIDTH_DEFAULT);
    const store = memoryStorage();
    store.setItem("luka_hub_inspector:p1", "{not json");
    expect(readInspectorPrefs("p1", store).width).toBe(340);
    store.setItem("luka_hub_inspector:p1", JSON.stringify({ open: "yes", width: 9999, view: "brain" }));
    expect(readInspectorPrefs("p1", store)).toEqual({ open: false, width: 480, view: "overview" });
  });

  it("pushes at 1100 px and up, overlays from 1024, is a sheet below", () => {
    expect(inspectorLayout(1440)).toBe("push");
    expect(inspectorLayout(1100)).toBe("push");
    expect(inspectorLayout(1099)).toBe("overlay");
    expect(inspectorLayout(1024)).toBe("overlay");
    expect(inspectorLayout(1023)).toBe("sheet");
    expect(inspectorLayout(390)).toBe("sheet");
  });

  it("reads ⌥⌘I and ⌥⌘1–4 from the key code", () => {
    expect(inspectorShortcut(key("KeyI", { altKey: true, metaKey: true }))).toEqual({ kind: "toggle" });
    expect(inspectorShortcut(key("KeyI", { altKey: true, ctrlKey: true }))).toEqual({ kind: "toggle" });
    expect(inspectorShortcut(key("Digit1", { altKey: true, metaKey: true }))).toEqual({ kind: "view", view: "changes" });
    expect(inspectorShortcut(key("Digit4", { altKey: true, metaKey: true }))).toEqual({ kind: "view", view: "health" });
    expect(inspectorShortcut(key("Digit5", { altKey: true, metaKey: true }))).toBeNull();
    expect(inspectorShortcut(key("KeyI", { metaKey: true }))).toBeNull();
    expect(inspectorShortcut(key("KeyI", { altKey: true, metaKey: true, shiftKey: true }))).toBeNull();
    expect(inspectorShortcut(key("KeyD", { metaKey: true, shiftKey: true }))).toEqual({ kind: "changes" });
    expect(inspectorShortcut(key("KeyD", { metaKey: true }))).toBeNull();
  });
});
