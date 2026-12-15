import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { springEasing } from "../src/craft/spring.ts";
import { labMotionCss } from "../src/craft/lab.ts";
import {
  isCommandKey,
  KEY_WINDOW_MS,
  keyboardTriggered,
  markKeyboardAction,
  markPointerAction,
  pointerTriggered,
  clearKeyboardAction
} from "../src/motion/governor.ts";
import { reconcileList, settleList, staggerIndex, type ListEntry } from "../src/motion/listMotion.ts";
import { durationToken, hopsForRun, parseMs, SPRING_DEFAULTS, SPRING_VARS, springToken, type SpringName } from "../src/motion/tokens.ts";

/** ADR 0048 E1: motion tokens v2, the keyboard-instant rule, list motion. */

const css = fs.readFileSync(path.resolve(import.meta.dirname, "../src/styles/tokens.css"), "utf8");
const token = (name: string) => new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m").exec(css)?.[1].trim() ?? "";

describe("motion tokens", () => {
  it("reads times in ms and s", () => {
    expect(parseMs("200ms")).toBe(200);
    expect(parseMs(" 0.25s ")).toBe(250);
    expect(parseMs("120")).toBe(120);
    expect(parseMs("fast")).toBeNull();
    expect(parseMs("")).toBeNull();
  });

  it("hands Motion a spring as visualDuration and bounce, never stiffness and damping", () => {
    const read = (name: string) => ({ "--dur-slide": "300ms", "--bounce-slide": "0" })[name] ?? "";
    expect(springToken("slide", { read })).toEqual({ type: "spring", visualDuration: 0.3, bounce: 0 });
    expect(Object.keys(springToken("appear", { read: () => "" })).sort()).toEqual(["bounce", "type", "visualDuration"]);
  });

  it("falls back to the shipped values, clamps bounce, and drops it under Reduce Motion", () => {
    expect(springToken("appear", { read: () => "" })).toEqual({ type: "spring", visualDuration: 0.3, bounce: 0.1 });
    expect(springToken("hop", { read: (n) => (n === "--bounce-hop" ? "0.9" : "") }).bounce).toBe(0.4);
    expect(springToken("hop", { read: () => "", reduced: true }).bounce).toBe(0);
    expect(durationToken("--dur-list", 220, () => "")).toBe(0.22);
  });

  it("tokens.css defines every spring the script uses, with the defaults the script falls back to", () => {
    for (const name of Object.keys(SPRING_VARS) as SpringName[]) {
      const vars = SPRING_VARS[name];
      expect(parseMs(token(vars.dur)), vars.dur).toBe(SPRING_DEFAULTS[name].ms);
      expect(Number(token(vars.bounce)), vars.bounce).toBe(SPRING_DEFAULTS[name].bounce);
    }
  });

  it("each --spring-x easing is the same spring as its --bounce-x", () => {
    for (const name of Object.keys(SPRING_VARS) as SpringName[]) {
      const vars = SPRING_VARS[name];
      expect(token(vars.easing), vars.easing).toBe(springEasing(Number(token(vars.bounce))));
    }
  });

  it("press is 100 ms in to 0.97 and back on a 0.2 s spring", () => {
    expect(token("--press-scale")).toBe("0.97");
    expect(token("--dur-press")).toBe("100ms");
    expect(token("--dur-release")).toBe("200ms");
  });

  it("the Craft Lab writes all three tokens of a spring and respects the ceiling", () => {
    const out = labMotionCss({ pressScale: 0.96, springs: { appear: { ms: 900, bounce: 0.2 }, hop: { ms: 450, bounce: 0.9 } } });
    expect(out).toEqual({
      "--press-scale": "0.96",
      "--dur-appear": "300ms",
      "--bounce-appear": "0.2",
      "--spring-appear": springEasing(0.2),
      "--moment-hop": "450ms",
      "--bounce-hop": "0.4",
      "--spring-hop": springEasing(0.4)
    });
  });

  it("Soot hops only after a run of over a minute", () => {
    expect(hopsForRun(59_000)).toBe(false);
    expect(hopsForRun(60_000)).toBe(false);
    expect(hopsForRun(61_000)).toBe(true);
    expect(hopsForRun(Number.NaN)).toBe(false);
  });
});

describe("keyboard-instant rule", () => {
  it("a shortcut, an arrow, Escape and Return are commands", () => {
    expect(isCommandKey({ key: "k", metaKey: true }, false)).toBe(true);
    expect(isCommandKey({ key: "k", metaKey: true }, true)).toBe(true);
    expect(isCommandKey({ key: "ArrowDown" }, false)).toBe(true);
    expect(isCommandKey({ key: "Escape" }, true)).toBe(true);
    expect(isCommandKey({ key: "Enter" }, true)).toBe(true);
    expect(isCommandKey({ key: "j" }, false)).toBe(true);
  });

  it("typing in a field is not, and neither is a bare modifier", () => {
    expect(isCommandKey({ key: "a" }, true)).toBe(false);
    expect(isCommandKey({ key: "å", altKey: true }, true)).toBe(false);
    expect(isCommandKey({ key: "Backspace" }, true)).toBe(false);
    expect(isCommandKey({ key: "Enter", isComposing: true }, true)).toBe(false);
    expect(isCommandKey({ key: "Meta", metaKey: true }, false)).toBe(false);
    expect(isCommandKey({ key: "Shift" }, false)).toBe(false);
  });

  it("holds for the key window, then lets motion through again", () => {
    markKeyboardAction(1000);
    expect(keyboardTriggered(1000 + KEY_WINDOW_MS - 1)).toBe(true);
    expect(keyboardTriggered(1000 + KEY_WINDOW_MS)).toBe(false);
    clearKeyboardAction();
    expect(keyboardTriggered(1001)).toBe(false);
  });

  it("a click counts as the cause only until a key press follows it", () => {
    clearKeyboardAction();
    markPointerAction(5000);
    expect(pointerTriggered(5100)).toBe(true);
    expect(pointerTriggered(5000 + KEY_WINDOW_MS)).toBe(false);
    markKeyboardAction(5050);
    expect(pointerTriggered(5100)).toBe(false);
    clearKeyboardAction();
  });
});

describe("list insert and remove", () => {
  const idle = (keys: string[]): ListEntry<string>[] => keys.map((key) => ({ key, item: key, phase: "idle", order: 0 }));
  const keyOf = (s: string) => s;
  const shape = (entries: ListEntry<string>[]) => entries.map((e) => `${e.key}:${e.phase}${e.phase === "in" ? e.order : ""}`);

  it("new rows come in, in order of arrival", () => {
    expect(shape(reconcileList(idle(["a", "b"]), ["x", "a", "y", "b", "z"], keyOf, true))).toEqual(["x:in0", "a:idle", "y:in1", "b:idle", "z:in2"]);
  });

  it("a removed row stays where it was until the motion ends", () => {
    const next = reconcileList(idle(["a", "b", "c"]), ["a", "c"], keyOf, true);
    expect(shape(next)).toEqual(["a:idle", "b:out", "c:idle"]);
    expect(shape(settleList(next))).toEqual(["a:idle", "c:idle"]);
    expect(shape(reconcileList(idle(["a", "b"]), ["b"], keyOf, true))).toEqual(["a:out", "b:idle"]);
    expect(shape(reconcileList(idle(["a", "b"]), ["a"], keyOf, true))).toEqual(["a:idle", "b:out"]);
  });

  it("a row that comes back while leaving is a new row, and the leaving copy still goes", () => {
    const leaving = reconcileList(idle(["a", "b"]), ["a"], keyOf, true);
    expect(shape(reconcileList(leaving, ["a", "b"], keyOf, true))).toEqual(["a:idle", "b:in0"]);
  });

  it("nothing moves from a key press, on the first list, or when the whole list is replaced", () => {
    expect(shape(reconcileList(idle(["a"]), ["a", "b"], keyOf, false))).toEqual(["a:idle", "b:idle"]);
    expect(shape(reconcileList(idle(["a", "b"]), ["x", "y"], keyOf, true))).toEqual(["x:idle", "y:idle"]);
  });

  it("the last row leaves and the first row arrives with motion", () => {
    expect(shape(reconcileList(idle(["a"]), [], keyOf, true))).toEqual(["a:idle"].slice(0, 0));
    expect(shape(reconcileList([], ["a"], keyOf, true))).toEqual(["a:in0"]);
  });

  it("only the first five rows are staggered", () => {
    expect([0, 1, 4, 5, 20].map(staggerIndex)).toEqual([0, 1, 4, 4, 4]);
  });
});
