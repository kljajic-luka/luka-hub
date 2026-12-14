import { describe, expect, it } from "vitest";
import { showCalmContext, showCalmTidy } from "../src/utils/calmBar.ts";

describe("calm message bar", () => {
  it("shows Context from 70% of the window", () => {
    expect(showCalmContext(0.69)).toBe(false);
    expect(showCalmContext(0.7)).toBe(true);
    expect(showCalmContext(1.2)).toBe(true);
  });

  it("shows Tidy up from 40 characters or a second line", () => {
    expect(showCalmTidy("x".repeat(39), false)).toBe(false);
    expect(showCalmTidy("x".repeat(40), false)).toBe(true);
    expect(showCalmTidy("one\ntwo", false)).toBe(true);
    expect(showCalmTidy("", false)).toBe(false);
  });

  it("does not count spaces or a trailing line break", () => {
    expect(showCalmTidy(`${" ".repeat(60)}hi`, false)).toBe(false);
    expect(showCalmTidy("hi\n", false)).toBe(false);
  });

  it("keeps Tidy up while its row is open, whatever the text is now", () => {
    expect(showCalmTidy("ok", true)).toBe(true);
  });
});
