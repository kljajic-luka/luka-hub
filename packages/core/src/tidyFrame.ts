/**
 * The frame of Tidy up v3 (ADR 0061 decision 1): the model only cleans Luka's words, and code
 * adds what a good prompt also carries: the stance for the kind of request, the scope for its
 * ambition, as fixed lines in his voice, and the files he pointed at. The composer shows the
 * exact text under "What gets sent" and the server builds the same text from the same choice
 * at send time, so a client can pick a frame but never write one. It is shaped for the agent
 * that gets it (ADR 0047 decision 3): tagged sections for Claude Code, a terser inline form
 * for the others. No Node imports: the web app loads this file too
 * (`@luka-ai-hub/core/tidyFrame`).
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
  /** Paths from the workspace's index. The server looks each one up and writes the line itself. */
  refs?: string[];
}

/** A file or record Tidy up can point at, as a chip and as a line of the frame. */
export interface TidyRefChip {
  /** Repo-relative; a record inside a decision log is `ios/DECISIONS.md#ADR-032`. */
  path: string;
  /** "ADR 0061", "promptTidy.ts". */
  label: string;
  title: string;
}

/** Something he pointed at that a newer record replaced. It is shown, never sent. */
export interface TidySupersededChip extends TidyRefChip {
  by: TidyRefChip | null;
}

/** "Which one?": two documents answer his words equally well. */
export interface TidyRefChoice {
  id: string;
  said: string;
  options: TidyRefChip[];
}

export interface TidyRefs {
  refs: TidyRefChip[];
  choices: TidyRefChoice[];
  superseded: TidySupersededChip[];
}

export const TIDY_FRAME_REFS_MAX = 8;
const REF_PATH_MAX = 300;
const REF_TITLE_MAX = 120;

export interface TidyFrameContext {
  /** The adapter the text goes to. Claude Code gets tagged sections; no value means Claude Code. */
  agent?: string;
  /** The references as looked up: a path in the choice with no entry here is not written. */
  refs?: readonly TidyRefChip[];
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

/** The stance and ambition lines. An unknown kind has none: nothing is added until Luka picks one. */
export function tidyFrameLines(choice: TidyFrameChoice): string[] {
  if (choice.kind === "unknown") return [];
  return [...STANCE_LINES[choice.kind], ...AMBITION_LINES[choice.ambition]];
}

/** A title is repository text: one line, short, and nothing that reads as a tag. */
function refLine(ref: TidyRefChip): string {
  const file = ref.path.split("#")[0];
  const title = ref.title.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  const short = title.length > REF_TITLE_MAX ? `${title.slice(0, REF_TITLE_MAX - 1).trimEnd()}…` : title;
  // A plain file is named by its path; a record says which record and what it is called.
  const named = /^ADR[- ]?\d+/i.test(ref.label) ? `${ref.label}: ${short}` : short === ref.label || short === file.split("/").pop() ? "" : short;
  return named ? `${file} (${named})` : file;
}

/** The references the choice names, in its order. */
function chosenRefs(choice: TidyFrameChoice, refs: readonly TidyRefChip[] = []): TidyRefChip[] {
  return (choice.refs ?? []).flatMap((path) => refs.find((r) => r.path === path) ?? []);
}

/** The exact text that follows Luka's words, or "" when there is no frame. */
export function composeTidyFrame(choice: TidyFrameChoice, context: TidyFrameContext = {}): string {
  const lines = tidyFrameLines(choice);
  const refs = chosenRefs(choice, context.refs).map(refLine);
  const tagged = !context.agent || context.agent === "claude";
  const parts: string[] = [];
  if (lines.length) parts.push(tagged ? `<approach>\n${lines.join("\n")}\n</approach>` : lines.join("\n"));
  if (refs.length) parts.push(tagged ? `<references>\n${refs.map((r) => `- ${r}`).join("\n")}\n</references>` : `References: ${refs.join("; ")}`);
  return parts.join("\n\n");
}

/** His words, then the frame after one blank line: what the agent receives. */
export function withTidyFrame(prompt: string, choice: TidyFrameChoice | null | undefined, context: TidyFrameContext = {}): string {
  const frame = choice ? composeTidyFrame(choice, context) : "";
  return frame ? `${prompt.trimEnd()}\n\n${frame}` : prompt;
}

/** Reads a frame choice from untrusted JSON. Null unless both values are known ones. */
export function coerceTidyFrameChoice(value: unknown): TidyFrameChoice | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { kind, ambition, refs } = value as { kind?: unknown; ambition?: unknown; refs?: unknown };
  if (typeof kind !== "string" || typeof ambition !== "string") return null;
  if (kind !== "unknown" && !(TIDY_MODES as readonly string[]).includes(kind)) return null;
  if (!(TIDY_AMBITIONS as readonly string[]).includes(ambition)) return null;
  const paths = Array.isArray(refs)
    ? [...new Set(refs.filter((r): r is string => typeof r === "string" && r.length > 0 && r.length <= REF_PATH_MAX && !/[\n\r]/.test(r)))].slice(0, TIDY_FRAME_REFS_MAX)
    : [];
  return { kind: kind as TidyKind, ambition: ambition as TidyAmbition, ...(paths.length ? { refs: paths } : {}) };
}
