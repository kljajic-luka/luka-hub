import { expect, it } from "vitest";
import { claudeNeedsSignIn } from "../src/components/ClaudeConnection.tsx";

it("only known sign-in trouble holds a Claude send; not knowing never does (F64, F42)", () => {
  expect(claudeNeedsSignIn("unknown")).toBe(false);
  expect(claudeNeedsSignIn("ready")).toBe(false);
  expect(claudeNeedsSignIn("unavailable")).toBe(false);
  expect(claudeNeedsSignIn(undefined)).toBe(false);
  for (const state of ["missing", "blocked", "waiting", "confirm"] as const) expect(claudeNeedsSignIn(state)).toBe(true);
});
