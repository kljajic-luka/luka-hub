/**
 * What one Tidy up call is made of: the prompts, the model and the effort. The server and the
 * gate (`ops/eval-tidy.mjs`, ADR 0061 decision 9) read the same values from here, and the
 * version is their fingerprint: change any of them and the gate has to pass before the new
 * version can be recorded in `ops/tidy-eval/accepted.json`, which a unit test compares with it.
 */
import { createHash } from "node:crypto";
import type { EffortLevel } from "@luka-ai-hub/core";
import { TIDY_CLEAN_SYSTEM_PROMPT, TIDY_CLOSING_LINE, TIDY_RESTRUCTURE_CLOSING_LINE, TIDY_RESTRUCTURE_SYSTEM_PROMPT } from "./cleanPrompt.js";
import type { TidyRunMode } from "./stream.js";

export interface TidyPrompt {
  system: string;
  /** The fixed last line of the user turn. */
  closing: string;
  /** The prompt knows the `<decisions>` block and may name a clash with one of its lines. */
  decisions?: boolean;
}

export type TidyPrompts = Record<TidyRunMode, TidyPrompt>;

export const TIDY_PROMPTS: TidyPrompts = {
  clean: { system: TIDY_CLEAN_SYSTEM_PROMPT, closing: TIDY_CLOSING_LINE, decisions: true },
  restructure: { system: TIDY_RESTRUCTURE_SYSTEM_PROMPT, closing: TIDY_RESTRUCTURE_CLOSING_LINE }
};

/**
 * ADR 0061 decision 2, in order. The first is the one the gate measures. Restructure ran at
 * medium until slice 5: on his long notes it thought for up to 12 s before the first word, and
 * 21 pairs judged equal.
 */
export const TIDY_CLAUDE_RUNNERS: readonly { model: string; label: string; effort: Record<TidyRunMode, EffortLevel> }[] = [
  { model: "sonnet", label: "Sonnet", effort: { clean: "low", restructure: "low" } },
  { model: "haiku", label: "Haiku", effort: { clean: "low", restructure: "low" } }
];

export interface TidyEngine {
  prompts: TidyPrompts;
  model: string;
  effort: Record<TidyRunMode, EffortLevel>;
}

export const TIDY_ENGINE: TidyEngine = {
  prompts: TIDY_PROMPTS,
  model: TIDY_CLAUDE_RUNNERS[0].model,
  effort: TIDY_CLAUDE_RUNNERS[0].effort
};

/** Twelve hex characters that change when a prompt, the model or an effort does. */
export function tidyVersion(engine: TidyEngine = TIDY_ENGINE, mode?: TidyRunMode): string {
  const of = (m: TidyRunMode) => [m, engine.prompts[m].system, engine.prompts[m].closing, engine.model, engine.effort[m], ...(engine.prompts[m].decisions ? ["decisions"] : [])];
  const parts = mode ? of(mode) : [...of("clean"), ...of("restructure")];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 12);
}
