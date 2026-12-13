/**
 * The frame of Tidy up v3 (ADR 0061 decision 1): the model only cleans Luka's words, and code
 * adds what a good prompt also carries. Here that is the stance for the kind of request and
 * the scope for its ambition, as fixed lines in his voice. The composer shows the exact text
 * under "What gets sent" and the server builds the same text from the same two values at send
 * time, so a client can pick a frame but never write one. No Node imports: the web app loads
 * this file too (`@luka-ai-hub/core/tidyFrame`).
 */

export const TIDY_MODES = ["execute", "debug", "plan", "brainstorm", "research", "review"] as const;
export const TIDY_AMBITIONS = ["conservative", "solid", "frontier"] as const;
export type TidyMode = (typeof TIDY_MODES)[number];
export type TidyAmbition = (typeof TIDY_AMBITIONS)[number];
/** What the clean call's trailer may say: a mode, or "unknown" when it cannot tell. */
export type TidyKind = TidyMode | "unknown";

/** Concrete scope for each ambition level, in Luka's voice. No capitals, no "think harder". */
export const AMBITION_LINES: Record<TidyAmbition, string[]> = {
  conservative: [
    "Keep the change small and close to what exists: no new dependencies and no refactors beyond what I asked.",
    "If you see a bigger improvement, name it at the end instead of doing it."
  ],
  solid: [
    "Do it properly: follow the project's existing patterns, handle the edge cases, and add or update tests where they fit."
  ],
  frontier: [
    "Survey current practice first, so the approach reflects where the field is now.",
    "Propose options beyond the obvious one.",
    "Say which option is the boldest and what it would cost (time, risk, complexity)."
  ]
};

/** The act-or-advise line for each mode, in Luka's voice. */
export const STANCE_LINES: Record<TidyMode, string[]> = {
  execute: [
    "Act by default: make the change rather than proposing it, and state any assumption you make along the way.",
    "Finish on a named check (a command, a test or a screenshot) and show its output as evidence."
  ],
  debug: [
    "Act by default: find the root cause and fix it, and state any assumption you make along the way.",
    "Reproduce the problem first, then finish on a named check (a failing test that now passes, or command output) and show it as evidence."
  ],
  plan: [
    "Don't edit any files yet. Research first: read the code and docs that matter.",
    "Then interview me with multiple-choice questions, each with a recommended option listed first, before settling the plan.",
    "Record the outcome as an ADR or an idea doc."
  ],
  brainstorm: [
    "Don't edit any files or start building. Research first: read what's there and look at current practice.",
    "Then interview me with multiple-choice questions, each with a recommended option listed first.",
    "Record the outcome as an idea doc."
  ],
  research: [
    "Don't edit any files. Cite your sources, give a confidence level for each finding, and flag anything you couldn't verify."
  ],
  review: [
    "Don't edit any files. Report findings with file:line references, a severity and your confidence for each."
  ]
};

export interface TidyFrameChoice {
  kind: TidyKind;
  ambition: TidyAmbition;
}

const MODE_LABELS: Record<TidyKind, string> = {
  execute: "Execute",
  debug: "Debug",
  plan: "Plan",
  brainstorm: "Brainstorm",
  research: "Research",
  review: "Review",
  unknown: "Kind?"
};

export function tidyKindLabel(kind: TidyKind): string {
  return MODE_LABELS[kind];
}

/** "Plan · solid": what the kind chip says. An unknown kind asks instead: "Kind?". */
export function tidyFrameLabel(choice: TidyFrameChoice): string {
  return choice.kind === "unknown" ? MODE_LABELS.unknown : `${MODE_LABELS[choice.kind]} · ${choice.ambition}`;
}

/** The frame's lines. An unknown kind has no frame: nothing is added until Luka picks one. */
export function tidyFrameLines(choice: TidyFrameChoice): string[] {
  if (choice.kind === "unknown") return [];
  return [...STANCE_LINES[choice.kind], ...AMBITION_LINES[choice.ambition]];
}

/** The exact text that follows Luka's words, or "" when there is no frame. */
export function composeTidyFrame(choice: TidyFrameChoice): string {
  return tidyFrameLines(choice).join("\n");
}

/** His words, then the frame after one blank line: what the agent receives. */
export function withTidyFrame(prompt: string, choice: TidyFrameChoice | null | undefined): string {
  const frame = choice ? composeTidyFrame(choice) : "";
  return frame ? `${prompt.trimEnd()}\n\n${frame}` : prompt;
}

/** Reads a frame choice from untrusted JSON. Null unless both values are known ones. */
export function coerceTidyFrameChoice(value: unknown): TidyFrameChoice | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { kind, ambition } = value as { kind?: unknown; ambition?: unknown };
  if (typeof kind !== "string" || typeof ambition !== "string") return null;
  if (kind !== "unknown" && !(TIDY_MODES as readonly string[]).includes(kind)) return null;
  if (!(TIDY_AMBITIONS as readonly string[]).includes(ambition)) return null;
  return { kind: kind as TidyKind, ambition: ambition as TidyAmbition };
}
