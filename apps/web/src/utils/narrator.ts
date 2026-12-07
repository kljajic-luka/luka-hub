import type { AgentActivityItem } from "../types.ts";

export const NARRATOR_MAX_CHARS = 90;
export const NARRATOR_MIN_HOLD_MS = 2500;
export const NARRATOR_ARIA_THROTTLE_MS = 8000;

const EMOJI_RE = /\p{Extended_Pictographic}/gu;

const IRREGULAR_GERUNDS: Record<string, string> = {
  run: "running",
  get: "getting",
  set: "setting",
  put: "putting",
  cut: "cutting",
  stop: "stopping",
  plan: "planning",
  scan: "scanning",
  grep: "grepping",
  wrap: "wrapping",
  skip: "skipping",
  drop: "dropping",
  map: "mapping",
  be: "being",
  see: "seeing",
  go: "going",
  do: "doing"
};

function toGerund(rawVerb: string): string {
  const lower = rawVerb.toLowerCase();
  if (IRREGULAR_GERUNDS[lower]) return IRREGULAR_GERUNDS[lower]!;
  if (lower.endsWith("ing")) return lower;
  if (lower.endsWith("ie")) return `${lower.slice(0, -2)}ying`;
  if (lower.endsWith("e") && !lower.endsWith("ee") && lower.length > 2) {
    return `${lower.slice(0, -1)}ing`;
  }
  return `${lower}ing`;
}

/** Strips Markdown, inline code, URLs, emojis and normalizes whitespace. */
export function stripFormattingAndEmoji(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/```[\s\S]*$/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(EMOJI_RE, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Applies ADR 0018 voice rules: no "Let me", no emoji, <= 90 chars, ! only on finish. */
export function sanitizeNarratorLine(raw: string, opts: { allowExclamation?: boolean } = {}): string {
  let text = stripFormattingAndEmoji(raw);
  if (!text) return "";

  // Convert "Let me <verb>" / "I'll <verb>" / "I will <verb>" into "I'm <verb>ing".
  text = text.replace(/^(?:let me|i['’]ll|i will)\s+(?:now\s+)?([a-zA-Z]+)\b/i, (_m, verb: string) => {
    return `I'm ${toGerund(verb)}`;
  });

  // Replace common raw command phrases if any leaked in.
  text = text
    .replace(/\b(?:npx|pnpm|yarn|npm)\s+(?:run\s+)?vitest(?:\s+run)?\b/gi, "the tests")
    .replace(/\bnpm\s+test\b/gi, "the tests")
    .replace(/\bnpm\s+run\s+typecheck\b/gi, "type checks")
    .replace(/\bnpm\s+run\s+lint\b/gi, "lint checks")
    .replace(/\bnpm\s+run\s+build\b/gi, "the build");

  if (!opts.allowExclamation) {
    text = text.replace(/!/g, ".");
  } else {
    let seen = false;
    text = text.replace(/!/g, () => {
      if (seen) return ".";
      seen = true;
      return "!";
    });
  }

  // Collapse duplicate punctuation.
  text = text.replace(/\.{2,}/g, ".").replace(/\s+([.,!?])/g, "$1").trim();

  if (text.length > NARRATOR_MAX_CHARS) {
    const slice = text.slice(0, NARRATOR_MAX_CHARS - 1).trimEnd();
    const lastSpace = slice.lastIndexOf(" ");
    const clipped = lastSpace > 48 ? slice.slice(0, lastSpace) : slice;
    text = `${clipped.replace(/[.,;:!?-]+$/, "")}...`;
  }

  return text;
}

/**
 * Extracts the latest plain-English between-step sentence from streamed assistant text.
 * Returns null if the text looks like raw code, JSON, or an empty fragment.
 */
export function extractAgentSentence(partialText: string): string | null {
  if (!partialText || !partialText.trim()) return null;
  // Take the most recent paragraph/line before or between tool calls.
  const withoutFences = partialText
    .replace(/```[\s\S]*?```/g, "\n")
    .replace(/```[\s\S]*$/g, "\n");
  const paragraphs = withoutFences
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("{") && !line.startsWith("[") && !line.startsWith("|"));
  const tail = paragraphs[paragraphs.length - 1];
  if (!tail) return null;

  const cleaned = stripFormattingAndEmoji(tail);
  if (!cleaned || cleaned.length < 8) return null;
  // Reject shell-like lines or file-path dumps.
  if (/^(\$|cd\s|git\s|npm\s|npx\s|rg\s|grep\s|cat\s)/.test(cleaned)) return null;

  // First sentence only.
  const sentenceMatch = /^(.+?[.!?])(?:\s|$)/.exec(cleaned);
  const firstSentence = sentenceMatch ? sentenceMatch[1]! : cleaned;
  const voiced = sanitizeNarratorLine(firstSentence);
  if (!voiced || voiced.length < 8) return null;
  return voiced;
}

function toolBucket(title: string): "read" | "search" | "edit" | "other" {
  const low = title.toLowerCase();
  if (/grep|glob|search|find/.test(low)) return "search";
  if (/edit|write|create|patch|replace/.test(low)) return "edit";
  if (/read|view|list|^ls$|cat|open|outline/.test(low)) return "read";
  return "other";
}

function inferTopicFromDetails(details: Array<string | undefined>): string | null {
  const tokens: string[] = [];
  for (const d of details) {
    if (!d) continue;
    const base = d.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") ?? "";
    const low = base.toLowerCase();
    if (low.includes("sidebar")) tokens.push("the sidebar");
    else if (low.includes("mascot") || low.includes("buddy")) tokens.push("the buddy");
    else if (low.includes("narrat")) tokens.push("the narrator");
    else if (low.includes("message")) tokens.push("messages");
    else if (low.includes("server")) tokens.push("the server");
    else if (low.includes("test")) tokens.push("the tests");
    else if (low.includes("style") || low.includes("css")) tokens.push("styling");
  }
  if (tokens.length === 0) return null;
  const counts = new Map<string, number>();
  for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 2 ? best[0] : null;
}

/**
 * Coalesces consecutive read/search/edit tool bursts into one natural summary line
 * (for example, "I'm reading 4 files about the sidebar.").
 */
export function coalesceActivityBurst(activity: AgentActivityItem[]): string | null {
  const tools = activity.filter((a) => a.kind === "tool");
  if (tools.length < 2) return null;
  const last = tools[tools.length - 1]!;
  const bucket = toolBucket(last.title);
  if (bucket === "other") return null;

  let count = 0;
  const details: Array<string | undefined> = [];
  for (let i = tools.length - 1; i >= 0; i -= 1) {
    if (toolBucket(tools[i]!.title) === bucket) {
      count += 1;
      details.push(tools[i]!.detail);
    } else {
      break;
    }
  }
  if (count < 2) return null;

  const topic = inferTopicFromDetails(details);
  if (bucket === "read") {
    return topic ? `I'm reading ${count} files about ${topic}.` : `I'm reading ${count} files.`;
  }
  if (bucket === "search") {
    return topic ? `I'm searching ${count} places about ${topic}.` : `I'm searching across ${count} places.`;
  }
  return topic ? `I'm updating ${count} files for ${topic}.` : `I'm updating ${count} files.`;
}

export interface NarratorHoldState {
  shown: string;
  shownAt: number;
  source: "free" | "server" | "urgent";
}

export function createNarratorHoldState(initial = "", now = 0): NarratorHoldState {
  return { shown: initial, shownAt: now - NARRATOR_MIN_HOLD_MS, source: "free" };
}

/**
 * Holds each displayed line for at least 2.5 s so rapid step updates stay calm,
 * while urgent transitions (server Gemini Flash rewrite, finished, error, needs-you)
 * update immediately.
 */
export function stepNarratorHold(
  state: NarratorHoldState,
  candidate: { text: string; source: "free" | "server" | "urgent" },
  now: number,
  minHoldMs = NARRATOR_MIN_HOLD_MS
): { state: NarratorHoldState; changed: boolean } {
  const text = candidate.text.trim();
  if (!text || text === state.shown) {
    return { state, changed: false };
  }
  const held = now - state.shownAt;
  const urgent = candidate.source === "urgent" || candidate.source === "server";
  if (urgent || !state.shown || held >= minHoldMs) {
    return {
      state: { shown: text, shownAt: now, source: candidate.source },
      changed: true
    };
  }
  return { state, changed: false };
}

export interface AriaLiveState {
  announced: string;
  announcedAt: number;
}

export function createAriaLiveState(now = 0): AriaLiveState {
  return { announced: "", announcedAt: now - NARRATOR_ARIA_THROTTLE_MS };
}

/** Throttles `aria-live="polite"` announcements to at most once every ~8 s. */
export function stepAriaLiveAnnouncement(
  state: AriaLiveState,
  text: string,
  now: number,
  urgent = false,
  throttleMs = NARRATOR_ARIA_THROTTLE_MS
): { state: AriaLiveState; announce: string | null } {
  const clean = text.trim();
  if (!clean || clean === state.announced) return { state, announce: null };
  if (urgent || !state.announced || now - state.announcedAt >= throttleMs) {
    return {
      state: { announced: clean, announcedAt: now },
      announce: clean
    };
  }
  return { state, announce: null };
}
