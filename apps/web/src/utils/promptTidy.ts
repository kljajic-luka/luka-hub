/**
 * Tidy up state (ADR 0038). The composer always holds what Luka sees; this state keeps
 * the other version so switching between original and tidied never loses an edit, and
 * Undo always brings back the exact text from before Tidy up.
 */
import type { InteractiveQuestion } from "../types.ts";

export interface TidyAnswer {
  question: string;
  answer: string;
}

export const TIDY_MODES = ["execute", "debug", "plan", "brainstorm", "research", "review"] as const;
export const TIDY_AMBITIONS = ["conservative", "solid", "frontier"] as const;
export type TidyMode = (typeof TIDY_MODES)[number];
export type TidyAmbition = (typeof TIDY_AMBITIONS)[number];

/** ADR 0047: what Luka wants, read from his words by pass 1. The chip shows mode and ambition. */
export interface IntentCard {
  mode: TidyMode;
  goal: string;
  ambition: TidyAmbition;
  stance: "act" | "advise";
  uncertainties: string[];
  mustKeep: string[];
  tone: string;
  /** Pass 1 failed and the card holds the defaults. */
  fallback?: true;
}

export interface TidyChip {
  mode: TidyMode;
  ambition: TidyAmbition;
}

export interface TidyResult {
  text: string;
  agentName: string;
  modelLabel?: string;
  warnings: string[];
  durationMs?: number;
  /** The card it was rendered from; a chip change sends it back. */
  card?: IntentCard;
  /** Answers given on the way, so a chip change keeps them. */
  answers?: TidyAnswer[];
}

const MODE_LABELS: Record<TidyMode, string> = {
  execute: "Execute",
  debug: "Debug",
  plan: "Plan",
  brainstorm: "Brainstorm",
  research: "Research",
  review: "Review"
};

export function tidyModeLabel(mode: TidyMode): string {
  return MODE_LABELS[mode];
}

/** "Plan · frontier": what the chip says. */
export function tidyChipLabel(card: Pick<IntentCard, "mode" | "ambition">): string {
  return `${MODE_LABELS[card.mode]} · ${card.ambition}`;
}

export type TidyState =
  | { phase: "idle" }
  | {
      phase: "working";
      key: string;
      original: string;
      startedAt: number;
      stage: TidyStage;
      /** A re-render: the text the box must still hold for the result to go straight in. */
      expect?: string;
      /** The chip being rendered, so the working line can name it. */
      chip?: TidyChip;
    }
  | {
      phase: "questions";
      key: string;
      original: string;
      questions: InteractiveQuestion[];
      agentName: string;
      token: string;
      card?: IntentCard;
    }
  | {
      phase: "done";
      key: string;
      /** The text before Tidy up: what Undo restores. */
      original: string;
      result: TidyResult;
      showing: "original" | "tidied";
      /** The version not in the composer, with any edits made to it. */
      other: string;
      /** Luka changed the box while Tidy up ran, so the result waits for his tap. */
      editedMeanwhile: boolean;
    }
  | { phase: "error"; key: string; original: string; message: string }
  | { phase: "cancelled"; key: string; original: string };

export type TidyStage = "first" | "answers" | "rerender";

export const TIDY_IDLE: TidyState = { phase: "idle" };

export type TidyWorking = Extract<TidyState, { phase: "working" }>;

export function startTidy(key: string, prompt: string, now = Date.now()): TidyWorking {
  return { phase: "working", key, original: prompt, startedAt: now, stage: "first" };
}

/**
 * The result arrives. If the box still holds what was tidied, the tidied text goes in;
 * otherwise Luka's newer text stays and the tidied one waits one tap away.
 */
export function receiveTidy(
  state: TidyState,
  current: string,
  result: TidyResult
): { state: TidyState; prompt?: string } {
  if (state.phase !== "working") return { state };
  const rerender = state.expect !== undefined;
  const unchanged = current.trim() === (state.expect ?? state.original).trim();
  if (unchanged) {
    return {
      state: {
        phase: "done",
        key: state.key,
        original: state.original,
        result,
        showing: "tidied",
        other: rerender ? state.original : current,
        editedMeanwhile: false
      },
      prompt: result.text
    };
  }
  return {
    state: {
      phase: "done",
      key: state.key,
      original: rerender ? state.original : current,
      result,
      showing: "original",
      other: result.text,
      editedMeanwhile: true
    }
  };
}

/**
 * Luka changed the chip (ADR 0047): render again from the same card. Returns the working
 * state and what to send, or null when nothing changed or there is no card.
 */
export function rerenderTidy(
  state: TidyState,
  current: string,
  chip: TidyChip,
  now = Date.now()
): { working: TidyWorking; request: { card: IntentCard; chip: TidyChip; answers?: TidyAnswer[]; skipQuestions: true } } | null {
  if (state.phase !== "done" || !state.result.card) return null;
  const card = state.result.card;
  if (card.mode === chip.mode && card.ambition === chip.ambition) return null;
  return {
    working: { phase: "working", key: state.key, original: state.original, startedAt: now, stage: "rerender", expect: current, chip },
    request: { card, chip, ...(state.result.answers?.length ? { answers: state.result.answers } : {}), skipQuestions: true }
  };
}

/** Swap the composer between original and tidied, keeping edits made to either one. */
export function toggleTidy(state: TidyState, current: string): { state: TidyState; prompt?: string } {
  if (state.phase !== "done") return { state };
  return {
    state: { ...state, showing: state.showing === "tidied" ? "original" : "tidied", other: current, editedMeanwhile: false },
    prompt: state.other
  };
}

/** Undo: the exact text from before Tidy up, and the panel closes. */
export function undoTidy(state: TidyState): { state: TidyState; prompt?: string } {
  if (state.phase === "idle") return { state };
  return { state: TIDY_IDLE, prompt: state.original };
}

export function failTidy(state: TidyState, message: string): TidyState {
  if (state.phase !== "working") return state;
  return { phase: "error", key: state.key, original: state.original, message };
}

export function cancelTidy(state: TidyState): TidyState {
  if (state.phase !== "working" && state.phase !== "questions") return state;
  return { phase: "cancelled", key: state.key, original: state.original };
}

export function tidyAnswersFrom(
  questions: InteractiveQuestion[],
  answers: Record<string, string | string[]>
): TidyAnswer[] {
  return questions.flatMap((q) => {
    const a = answers[q.id];
    const text = Array.isArray(a) ? a.join(", ") : (a ?? "");
    return text.trim() ? [{ question: q.question, answer: text.trim() }] : [];
  });
}

/** ⌘⇧U on a Mac, Ctrl+Shift+U elsewhere ("U" for tidy Up; nothing in the hub uses it). */
export function isTidyShortcut(e: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "code">): boolean {
  return (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === "KeyU";
}

export function tidyShortcutLabel(platform = typeof navigator !== "undefined" ? navigator.platform : ""): string {
  return /mac|iphone|ipad/i.test(platform) ? "⌘⇧U" : "Ctrl+Shift+U";
}

/** "12 s", "1 min 4 s": the elapsed time on the working line. */
export function formatTidyElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** What the working line says while it waits, in plain words. */
export function tidyWorkingLine(stage: TidyStage, elapsedMs: number, chip?: TidyChip): string {
  if (stage === "rerender") return chip ? `Rewriting it as ${tidyChipLabel(chip)}…` : "Rewriting it…";
  if (stage === "answers") return "Writing the prompt with your answers…";
  if (elapsedMs < 4_000) return "Reading the rules, STATE.md and this thread…";
  return "Writing a clearer prompt…";
}
