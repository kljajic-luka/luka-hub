/**
 * Tidy up v3 in the composer (ADR 0061 decision 5). One press streams the cleaned words into
 * the box; the draft itself is not touched until the stream ends, so Esc, a failure or a
 * reload always leave Luka's exact text. Afterwards this state keeps the other version, so
 * switching between original and tidied never loses an edit, and Undo brings back the text
 * from before the press. The frame (kind, ambition and references) is a choice here and text
 * only in `@luka-ai-hub/core/tidyFrame`: changing it never calls a model.
 */
import {
  composeTidyFrame,
  tidyFrameLabel,
  type TidyAmbition,
  type TidyFrameChoice,
  type TidyKind,
  type TidyRefChip,
  type TidyRefChoice,
  type TidyRefs,
  type TidySupersededChip
} from "@luka-ai-hub/core/tidyFrame";

export {
  TIDY_AMBITIONS,
  TIDY_MODES,
  type TidyAmbition,
  type TidyKind,
  type TidyMode,
  type TidyRefChip,
  type TidyRefChoice,
  type TidyRefs,
  type TidySupersededChip
} from "@luka-ai-hub/core/tidyFrame";

/** The guard's findings, as `/api/prompt/tidy/stream` sends them (`apps/server/src/tidy/guard.ts`). */
export type TidyGuardHit =
  | { kind: "literal"; token: string; sentence: string; replaces: string | null }
  | { kind: "negation"; token: string; missing: number; sentence: string; replaces: string | null }
  | { kind: "shortened"; ratio: number }
  | { kind: "unknown_path"; token: string };

export interface TidyTrailer {
  kind: TidyKind;
  ambition: TidyAmbition;
  parsed: boolean;
}

export interface TidyDone {
  status: "done" | "failed_open" | "cancelled";
  text: string;
  runId?: string;
  agentName?: string;
  modelLabel?: string;
  firstWordMs?: number;
  totalMs: number;
  error?: string;
}

export type TidyStreamEvent =
  | { event: "runner"; data: { agent: string; agentName: string; modelLabel?: string; attempt: number } }
  | { event: "delta"; data: { text: string } }
  | { event: "refs"; data: TidyRefs }
  | { event: "trailer"; data: TidyTrailer }
  | { event: "guard"; data: { hits: TidyGuardHit[] } }
  | { event: "done"; data: TidyDone };

/** "none": Luka took the frame off. "unknown": the model could not tell, so the chip asks. */
export type TidyFrameKind = TidyKind | "none";

export interface TidyFrame {
  kind: TidyFrameKind;
  ambition: TidyAmbition;
}

export interface TidyChip {
  id: string;
  hit: TidyGuardHit;
  /** "restored": his sentence is back in the text. "seen": he opened the changes it points at. */
  status: "open" | "restored" | "seen";
}

export const NO_TIDY_REFS: TidyRefs = { refs: [], choices: [], superseded: [] };

export type TidyState =
  | { phase: "idle" }
  /** The words are streaming. They live in a `TidyStream`, not here, so only the box re-renders. */
  | {
      phase: "streaming";
      key: string;
      original: string;
      startedAt: number;
      /** Files he named outright: chips before the model has said a word. */
      refs?: TidyRefs;
      /** Chips he closed while it ran, so the final set does not bring them back. */
      dropped?: string[];
    }
  | {
      phase: "done";
      key: string;
      /** The text before Tidy up: what Undo restores. */
      original: string;
      /** The cleaned text as it arrived, before any edit. */
      cleaned: string;
      runId?: string;
      agentName: string;
      modelLabel?: string;
      firstWordMs?: number;
      totalMs: number;
      frame: TidyFrame;
      /** What the trailer said, kept to log whether he changed it. */
      readFrame: TidyFrame;
      chips: TidyChip[];
      /** The files he pointed at, as they stand after his taps. */
      refs: TidyRefs;
      /** References he closed, and replaced records he added the newer one for, for the log. */
      dropped: string[];
      picked: string[];
      showing: "original" | "tidied";
      /** The version not in the composer, with any edits made to it. */
      other: string;
      /** The box changed while Tidy up ran, so the result waits for his tap. */
      editedMeanwhile: boolean;
    }
  | { phase: "failed"; key: string; original: string; message: string; refs?: TidyRefs };

export const TIDY_IDLE: TidyState = { phase: "idle" };

export type TidyStreaming = Extract<TidyState, { phase: "streaming" }>;
export type TidyFinished = Extract<TidyState, { phase: "done" }>;

export function startTidy(key: string, prompt: string, now = Date.now()): TidyStreaming {
  return { phase: "streaming", key, original: prompt, startedAt: now };
}

const FALLBACK_TRAILER: TidyTrailer = { kind: "unknown", ambition: "solid", parsed: false };

/** The set without what he closed. */
function withoutDropped(refs: TidyRefs, dropped: readonly string[]): TidyRefs {
  if (!dropped.length) return refs;
  return {
    refs: refs.refs.filter((r) => !dropped.includes(r.path)),
    superseded: refs.superseded.filter((r) => !dropped.includes(r.path)),
    choices: refs.choices.filter((c) => !dropped.includes(c.id))
  };
}

/** A `refs` event while the words stream: code's own hits, then the checked set. */
export function addTidyRefs(state: TidyState, refs: TidyRefs): TidyState {
  return state.phase === "streaming" ? { ...state, refs: withoutDropped(refs, state.dropped ?? []) } : state;
}

/**
 * The stream ended. "done": if the box still holds what was tidied, the cleaned text goes in;
 * otherwise his newer text stays and the cleaned one waits one tap away. "failed_open": his
 * text stays and one line says why. "cancelled": nothing happened.
 */
export function finishTidy(
  state: TidyState,
  current: string,
  end: { done: TidyDone; trailer?: TidyTrailer | null; hits?: readonly TidyGuardHit[] }
): { state: TidyState; prompt?: string } {
  if (state.phase !== "streaming") return { state };
  const { done } = end;
  if (done.status === "cancelled") return { state: TIDY_IDLE };
  const dropped = state.dropped ?? [];
  const refs = withoutDropped(state.refs ?? NO_TIDY_REFS, dropped);
  if (done.status === "failed_open") {
    // His text stays, and so does what code found in it without the model.
    const found = refs.refs.length ? { refs: { ...NO_TIDY_REFS, refs: refs.refs } } : {};
    return { state: { phase: "failed", key: state.key, original: state.original, message: done.error ?? "Tidy up could not clean this right now. Your text is unchanged.", ...found } };
  }
  const trailer = end.trailer ?? FALLBACK_TRAILER;
  const frame: TidyFrame = { kind: trailer.parsed ? trailer.kind : "unknown", ambition: trailer.ambition };
  const base = {
    phase: "done" as const,
    key: state.key,
    cleaned: done.text,
    ...(done.runId ? { runId: done.runId } : {}),
    agentName: done.agentName ?? "Claude",
    ...(done.modelLabel ? { modelLabel: done.modelLabel } : {}),
    ...(done.firstWordMs !== undefined ? { firstWordMs: done.firstWordMs } : {}),
    totalMs: done.totalMs,
    frame,
    readFrame: frame,
    chips: (end.hits ?? []).map((hit, i) => ({ id: `g${i + 1}`, hit, status: "open" as const })),
    refs,
    dropped: [...dropped],
    picked: [] as string[]
  };
  if (current.trim() === state.original.trim()) {
    return { state: { ...base, original: state.original, showing: "tidied", other: current, editedMeanwhile: false }, prompt: done.text };
  }
  return { state: { ...base, original: current, showing: "original", other: done.text, editedMeanwhile: true } };
}

/** The request itself failed (no connection, a refused call): his text stays, with one line. */
export function failTidy(state: TidyState, message: string): TidyState {
  if (state.phase !== "streaming") return state;
  const found = state.refs?.refs.length ? { refs: { ...NO_TIDY_REFS, refs: state.refs.refs } } : {};
  return { phase: "failed", key: state.key, original: state.original, message, ...found };
}

/** Swap the composer between original and tidied, keeping edits made to either one. */
export function toggleTidy(state: TidyState, current: string): { state: TidyState; prompt?: string } {
  if (state.phase !== "done") return { state };
  return {
    state: { ...state, showing: state.showing === "tidied" ? "original" : "tidied", other: current, editedMeanwhile: false },
    prompt: state.other
  };
}

/** Undo: the exact text from before Tidy up, and the row closes. */
export function undoTidy(state: TidyState): { state: TidyState; prompt?: string } {
  if (state.phase === "idle") return { state };
  return { state: TIDY_IDLE, prompt: state.original };
}

/** A new kind or ambition. The frame text follows in code; nothing is sent anywhere. */
export function setTidyFrame(state: TidyState, frame: Partial<TidyFrame>): TidyState {
  if (state.phase !== "done") return state;
  const next = { ...state.frame, ...frame };
  if (next.kind === state.frame.kind && next.ambition === state.frame.ambition) return state;
  return { ...state, frame: next };
}

/** The references that go with the frame. None with no frame: then only his words are sent. */
export function tidySentRefs(frame: TidyFrame, refs: TidyRefs | undefined): TidyRefChip[] {
  return frame.kind === "none" ? [] : (refs?.refs ?? []);
}

/** The choice the server builds the frame from, or null when nothing follows his words. */
export function tidyFrameChoice(frame: TidyFrame, refs?: TidyRefs): TidyFrameChoice | null {
  const paths = tidySentRefs(frame, refs).map((r) => r.path);
  if (frame.kind === "none" || (frame.kind === "unknown" && !paths.length)) return null;
  return { kind: frame.kind, ambition: frame.ambition, ...(paths.length ? { refs: paths } : {}) };
}

/** The exact text that will follow his words, shaped for the agent that gets it. */
export function tidyFrameText(frame: TidyFrame, refs?: TidyRefs, agent?: string): string {
  const choice = tidyFrameChoice(frame, refs);
  return choice ? composeTidyFrame(choice, { refs: tidySentRefs(frame, refs), ...(agent && agent !== "auto" ? { agent } : {}) }) : "";
}

/** "Plan · solid", "Kind?" when the model could not tell, "No frame" when he took it off. */
export function tidyFrameChipLabel(frame: TidyFrame): string {
  if (frame.kind === "none") return "No frame";
  return tidyFrameLabel({ kind: frame.kind, ambition: frame.ambition });
}

/** At most this many chips that want a tap are in view; the rest fold into "+N". */
export const TIDY_CHIPS_IN_VIEW = 3;

/** One chip of the row after the kind chip. */
export type TidyRowChip =
  | { id: string; type: "guard"; chip: TidyChip }
  | { id: string; type: "choice"; choice: TidyRefChoice }
  | { id: string; type: "superseded"; ref: TidySupersededChip }
  | { id: string; type: "ref"; ref: TidyRefChip };

/** A plain reference is already in the frame; the others wait for him. */
export const tidyChipWantsTap = (c: TidyRowChip) => c.type !== "ref";

export function openTidyChips(state: TidyFinished): TidyChip[] {
  return state.showing === "tidied" ? state.chips.filter((c) => c.status === "open") : [];
}

/** The row's chips in order: what the guard found, then "Which one?", replaced, and references. */
export function tidyRowChips(state: TidyFinished): TidyRowChip[] {
  if (state.showing !== "tidied") return [];
  const guard = openTidyChips(state).map((chip): TidyRowChip => ({ id: chip.id, type: "guard", chip }));
  // With "No frame" nothing but his words is sent, so no reference is offered.
  if (state.frame.kind === "none") return guard;
  return [
    ...guard,
    ...state.refs.choices.map((choice): TidyRowChip => ({ id: choice.id, type: "choice", choice })),
    ...state.refs.superseded.map((ref): TidyRowChip => ({ id: `s:${ref.path}`, type: "superseded", ref })),
    ...state.refs.refs.map((ref): TidyRowChip => ({ id: `r:${ref.path}`, type: "ref", ref }))
  ];
}

/** The chips in view and the folded ones. An unknown kind takes one of the three places. */
export function tidyChipLayout(state: TidyFinished): { inView: TidyRowChip[]; folded: TidyRowChip[] } {
  const all = tidyRowChips(state);
  const room = TIDY_CHIPS_IN_VIEW - (state.frame.kind === "unknown" ? 1 : 0);
  let waiting = 0;
  const inView: TidyRowChip[] = [];
  const folded: TidyRowChip[] = [];
  for (const chip of all) {
    if (tidyChipWantsTap(chip) && ++waiting > room) folded.push(chip);
    else inView.push(chip);
  }
  return { inView, folded };
}

/** How many things want a look: open guard chips, references to settle, and an unknown kind. */
export function tidyThingsToCheck(state: TidyFinished): number {
  return tidyRowChips(state).filter(tidyChipWantsTap).length + (state.showing === "tidied" && state.frame.kind === "unknown" ? 1 : 0);
}

/** The x on a reference, a replaced record or a "Which one?": it is not sent. */
export function dropTidyRef(state: TidyState, id: string): TidyState {
  if (state.phase === "streaming") {
    const refs = state.refs ?? NO_TIDY_REFS;
    return { ...state, refs: withoutDropped(refs, [id]), dropped: [...(state.dropped ?? []), id] };
  }
  if (state.phase === "failed") return { ...state, ...(state.refs ? { refs: withoutDropped(state.refs, [id]) } : {}) };
  if (state.phase !== "done") return state;
  return { ...state, refs: withoutDropped(state.refs, [id]), dropped: [...state.dropped, id] };
}

/** His pick for "Which one?", or the newer record instead of a replaced one. */
export function pickTidyRef(state: TidyState, from: { choice: string } | { superseded: string }, path: string): TidyState {
  if (state.phase !== "done") return state;
  const { refs } = state;
  const ref =
    "choice" in from
      ? refs.choices.find((c) => c.id === from.choice)?.options.find((o) => o.path === path)
      : refs.superseded.find((r) => r.path === from.superseded)?.by;
  if (!ref || ref.path !== path) return state;
  return {
    ...state,
    picked: [...state.picked, path],
    refs: {
      refs: refs.refs.some((r) => r.path === path) ? refs.refs : [...refs.refs, ref],
      choices: "choice" in from ? refs.choices.filter((c) => c.id !== from.choice) : refs.choices,
      superseded: "superseded" in from ? refs.superseded.filter((r) => r.path !== from.superseded) : refs.superseded
    }
  };
}

function markRestored(state: TidyFinished, chipId: string): TidyFinished {
  return { ...state, chips: state.chips.map((c) => (c.id === chipId ? { ...c, status: "restored" } : c)) };
}

/** A chip that only points at the changes ("Shortened a lot", a new path) is done once opened. */
export function seeTidyChip(state: TidyState, chipId: string): TidyState {
  if (state.phase !== "done") return state;
  const chip = state.chips.find((c) => c.id === chipId && c.status === "open");
  if (!chip || (chip.hit.kind !== "shortened" && chip.hit.kind !== "unknown_path")) return state;
  return { ...state, chips: state.chips.map((c) => (c.id === chipId ? { ...c, status: "seen" } : c)) };
}

/**
 * One tap on a guard chip: his original sentence goes back in place of the cleaned one it
 * became. When that sentence is no longer in the box (he edited it, or the guard found no
 * twin), nothing changes and `needsPlace` asks the row to let him choose where it goes.
 */
export function restoreTidyChip(
  state: TidyState,
  current: string,
  chipId: string
): { state: TidyState; prompt?: string; needsPlace?: true } {
  if (state.phase !== "done" || state.showing !== "tidied") return { state };
  const chip = state.chips.find((c) => c.id === chipId && c.status === "open");
  if (!chip || (chip.hit.kind !== "literal" && chip.hit.kind !== "negation") || !chip.hit.sentence) return { state };
  const { sentence, replaces } = chip.hit;
  if (current.includes(sentence)) return { state: markRestored(state, chipId) };
  const at = replaces ? current.indexOf(replaces) : -1;
  if (replaces && at >= 0) {
    return { state: markRestored(state, chipId), prompt: current.slice(0, at) + sentence + current.slice(at + replaces.length) };
  }
  return { state, needsPlace: true };
}

/** His sentence goes at the end of the text: the fallback when it has no place to go back to. */
export function placeTidyChipAtEnd(state: TidyState, current: string, chipId: string): { state: TidyState; prompt?: string } {
  if (state.phase !== "done" || state.showing !== "tidied") return { state };
  const chip = state.chips.find((c) => c.id === chipId && c.status === "open");
  if (!chip || (chip.hit.kind !== "literal" && chip.hit.kind !== "negation") || !chip.hit.sentence) return { state };
  const body = current.replace(/\s+$/, "");
  const joiner = !body ? "" : body.includes("\n") ? "\n\n" : " ";
  return { state: markRestored(state, chipId), prompt: `${body}${joiner}${chip.hit.sentence}` };
}

/** Plain words for a guard chip. `action` is what one tap does. */
export function tidyChipText(hit: TidyGuardHit): { label: string; action: string; title: string } {
  if (hit.kind === "literal") {
    return { label: `Dropped ${quote(hit.token)}`, action: "Restore", title: `Your text had ${quote(hit.token)} and the tidied one does not. Tap to put your sentence back.` };
  }
  if (hit.kind === "negation") {
    return { label: `Dropped ${quote(hit.token)}`, action: "Restore", title: `Your text said ${quote(hit.token)} and the tidied one lost it. Tap to put your sentence back.` };
  }
  if (hit.kind === "shortened") {
    return { label: "Shortened a lot", action: "Show", title: `The tidied text is ${Math.round(hit.ratio * 100)}% as long as yours. Tap to see what went.` };
  }
  return { label: `New path ${hit.token}`, action: "Show", title: `${hit.token} is in the tidied text, but not in yours or in the project. Tap to see where.` };
}

function quote(token: string): string {
  const t = token.length > 28 ? `${token.slice(0, 27)}…` : token;
  return `“${t}”`;
}

/** The one line a screen reader hears when a tidy ends. Streamed words are never announced. */
export function tidyAnnouncement(state: TidyState): string {
  if (state.phase === "failed") return state.message;
  if (state.phase !== "done") return "";
  if (state.editedMeanwhile) return "Tidied, but the box changed meanwhile, so your text stays. The tidied version is one tap away.";
  const n = tidyThingsToCheck(state);
  return n === 0 ? "Tidied." : `Tidied. ${n} ${n === 1 ? "thing" : "things"} to check.`;
}

export type TidyRunOutcome = "sent_as_is" | "edited" | "undone";

export interface TidyOutcomeReport {
  outcome: TidyRunOutcome;
  /** What he sent, when he sent something. The server masks secrets before it stores it. */
  sentText?: string;
  detail?: Record<string, unknown>;
}

/** What Luka did with a tidy, for the local log (`/api/prompt/tidy/runs/:id/outcome`). */
export function tidyOutcome(state: TidyFinished, sentText: string | null): TidyOutcomeReport & { detail: Record<string, unknown> } {
  const sent = (sentText ?? "").trim();
  // A text that needed no cleaning reads the same in both versions: the version in the box decides.
  const tidied = state.showing === "tidied";
  const outcome: TidyRunOutcome =
    sentText === null || (!tidied && sent === state.original.trim())
      ? "undone"
      : sent === state.cleaned.trim()
        ? "sent_as_is"
        : sent === state.original.trim()
          ? "undone"
          : "edited";
  const frameText = outcome === "undone" || !tidied ? "" : tidyFrameText(state.frame, state.refs);
  return {
    outcome,
    ...(sentText !== null ? { sentText } : {}),
    detail: {
      showing: state.showing,
      keptTyping: state.editedMeanwhile,
      chipsShown: state.chips.map((c) => c.hit.kind),
      restored: state.chips.filter((c) => c.status === "restored").map((c) => c.hit.kind),
      frame: state.frame,
      frameRead: state.readFrame,
      frameSent: Boolean(frameText),
      refsSent: frameText ? tidySentRefs(state.frame, state.refs).map((r) => r.path) : [],
      refsDropped: state.dropped,
      refsPicked: state.picked,
      refsOpen: state.refs.choices.length,
      refsReplaced: state.refs.superseded.length
    }
  };
}

/* ---------- The stream, as the box shows it ---------- */

const NORMALIZE = /[^\p{L}\p{N}]+/gu;
const norm = (word: string) => word.toLowerCase().replace(NORMALIZE, "");
/** How far ahead a cleaned word may find itself in the original (a dropped run of fillers). */
const ALIGN_WINDOW = 14;
/** Past this much unmatched text the alignment is lost and plain length takes over. */
const ALIGN_SLACK = 160;

/**
 * Where the stream has got to in Luka's own text. The cleaned text is his words minus fillers,
 * so each cleaned word is looked for a little ahead in the original; the offset is the end of
 * the last original word that was matched. Returns `original.length` once nothing is left.
 */
export function tidyStreamOffset(original: string, cleaned: string): number {
  if (!cleaned) return 0;
  const words: { n: string; end: number }[] = [];
  for (const m of original.matchAll(/\S+/g)) words.push({ n: norm(m[0]), end: m.index + m[0].length });
  let i = 0;
  let offset = 0;
  // The last word may still be arriving: its first letters already stand for his word.
  const unfinished = /\S$/.test(cleaned) ? cleaned.length : -1;
  for (const m of cleaned.matchAll(/\S+/g)) {
    const n = norm(m[0]);
    if (!n) continue;
    const partial = m.index + m[0].length === unfinished;
    const limit = Math.min(words.length, i + ALIGN_WINDOW);
    for (let j = i; j < limit; j++) {
      if (partial ? !words[j].n.startsWith(n) : words[j].n !== n) continue;
      i = j + 1;
      offset = words[j].end;
      break;
    }
  }
  // Trailing fillers and punctuation of his text belong to the part already handled.
  while (i < words.length && !words[i].n) offset = words[i++].end;
  if (offset < cleaned.length - ALIGN_SLACK) {
    const at = original.slice(cleaned.length).search(/\s/);
    offset = at < 0 ? original.length : cleaned.length + at;
  }
  return Math.min(original.length, offset);
}

export interface TidyStreamView {
  /** The cleaned words so far: final, full colour. */
  settled: string;
  /** His own words the stream has not reached yet: dimmed, about to be replaced. */
  pending: string;
}

/**
 * What the box shows while the words stream: the cleaned text, then the rest of his own text.
 * His words stay in view until theirs replace them, so the box keeps its height. `atLeast` is
 * how far an earlier frame had got: half a word can match further ahead than the whole word.
 */
export function tidyStreamView(original: string, cleaned: string, atLeast = 0): TidyStreamView {
  if (!cleaned) return { settled: "", pending: original };
  const rest = original.slice(Math.max(atLeast, tidyStreamOffset(original, cleaned)));
  if (!rest.trim()) return { settled: cleaned, pending: "" };
  // One gap between the two, whichever side it came from.
  return { settled: cleaned, pending: /\s$/.test(cleaned) ? rest.trimStart() : /^\s/.test(rest) ? rest : ` ${rest}` };
}

/** How long newly arrived words take to reach full colour (`--dur-hover`). */
export const TIDY_FRESH_MS = 120;

export interface TidyStreamSnapshot extends TidyStreamView {
  cleaned: string;
  /** Where in `settled` the words of the last few frames start: those are still fading in. */
  fresh: readonly number[];
  /** Milliseconds from the press to the first cleaned word on screen, once there is one. */
  firstTextMs: number | null;
}

/**
 * The streamed words, outside React state: deltas arrive many times a second, and only the
 * box (and the native field) listen. Listeners hear at most one change per frame.
 */
export interface TidyStream {
  get(): TidyStreamSnapshot;
  subscribe(listener: () => void): () => void;
  /** A runner starts: what an earlier one streamed is void. */
  reset(): void;
  append(text: string): void;
  /** Resolves once every word appended so far has gone to the listeners. */
  flushed(): Promise<void>;
  close(): void;
}

export function createTidyStream(
  opts: {
    /** His text, so each snapshot also says which of his words are still to come. */
    original?: string;
    startedAt?: number;
    now?: () => number;
    /** Runs `flush` on the next frame; returns a cancel. */
    schedule?: (flush: () => void) => () => void;
  } = {}
): TidyStream {
  const now = opts.now ?? Date.now;
  const startedAt = opts.startedAt ?? now();
  const schedule =
    opts.schedule ??
    ((flush) => {
      if (typeof requestAnimationFrame !== "function") {
        const id = setTimeout(flush, 16);
        return () => clearTimeout(id);
      }
      const id = requestAnimationFrame(flush);
      return () => cancelAnimationFrame(id);
    });
  const listeners = new Set<() => void>();
  const original = opts.original ?? "";
  let cleaned = "";
  let offset = 0;
  let firstTextMs: number | null = null;
  let marks: { from: number; at: number }[] = [];
  let shown = 0;
  let snapshot: TidyStreamSnapshot = { cleaned, firstTextMs, fresh: [], ...tidyStreamView(original, cleaned) };
  let cancel: (() => void) | null = null;
  let closed = false;
  let waiting: (() => void)[] = [];
  const release = () => {
    const now = waiting;
    waiting = [];
    for (const done of now) done();
  };
  const flush = () => {
    cancel = null;
    if (closed) return;
    const at = now();
    if (firstTextMs === null && cleaned) firstTextMs = at - startedAt;
    marks = marks.filter((m) => at - m.at < TIDY_FRESH_MS && m.from < cleaned.length);
    if (cleaned.length > shown) marks.push({ from: shown, at });
    shown = cleaned.length;
    // Never backwards within one runner's stream.
    offset = Math.max(offset, tidyStreamOffset(original, cleaned));
    snapshot = { cleaned, firstTextMs, fresh: marks.map((m) => m.from), ...tidyStreamView(original, cleaned, offset) };
    for (const l of [...listeners]) l();
    release();
  };
  const dirty = () => {
    if (!cancel && !closed) cancel = schedule(flush);
  };
  return {
    get: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset() {
      cleaned = "";
      offset = 0;
      shown = 0;
      marks = [];
      dirty();
    },
    append(text) {
      if (!text) return;
      cleaned += text;
      dirty();
    },
    flushed() {
      if (!cancel || closed) return Promise.resolve();
      return new Promise((resolve) => waiting.push(resolve));
    },
    close() {
      closed = true;
      cancel?.();
      cancel = null;
      listeners.clear();
      release();
    }
  };
}

/* ---------- Show changes ---------- */

export interface TidyDiffPart {
  type: "same" | "removed" | "added";
  text: string;
}

/** Above this many cells the exact comparison would stall a phone; the greedy one takes over. */
const DIFF_CELLS_MAX = 4_000_000;

function diffTokens(text: string): { text: string; n: string }[] {
  return (text.match(/\s+|\S+/g) ?? []).map((t) => ({ text: t, n: /^\s/.test(t) ? " " : norm(t) || t }));
}

/**
 * Word-level changes from his text to the tidied one, for the read-only "Show changes" view:
 * removed words, added words, and what stayed (shown as it reads now). Capital letters and
 * punctuation alone are not a change.
 */
export function tidyDiff(original: string, tidied: string): TidyDiffPart[] {
  const a = diffTokens(original).filter((t) => t.n !== " ");
  const b = diffTokens(tidied).filter((t) => t.n !== " ");
  const ops: { type: TidyDiffPart["type"]; text: string }[] = [];
  if (a.length * b.length <= DIFF_CELLS_MAX) {
    const w = b.length + 1;
    const table = new Uint32Array((a.length + 1) * w);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        table[i * w + j] = a[i].n === b[j].n ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      // A repeated word ("the the") keeps its last copy, so what went reads as one run.
      if (a[i].n === b[j].n && table[(i + 1) * w + j] < table[i * w + j]) {
        ops.push({ type: "same", text: b[j].text });
        i++;
        j++;
      } else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) ops.push({ type: "removed", text: a[i++].text });
      else ops.push({ type: "added", text: b[j++].text });
    }
    while (i < a.length) ops.push({ type: "removed", text: a[i++].text });
    while (j < b.length) ops.push({ type: "added", text: b[j++].text });
  } else {
    let i = 0;
    for (const token of b) {
      let hit = -1;
      for (let k = i; k < Math.min(a.length, i + 40); k++) {
        if (a[k].n === token.n) {
          hit = k;
          break;
        }
      }
      if (hit < 0) {
        ops.push({ type: "added", text: token.text });
        continue;
      }
      while (i < hit) ops.push({ type: "removed", text: a[i++].text });
      ops.push({ type: "same", text: token.text });
      i = hit + 1;
    }
    while (i < a.length) ops.push({ type: "removed", text: a[i++].text });
  }
  // Neighbours of one type read as one run.
  const parts: TidyDiffPart[] = [];
  for (const op of ops) {
    const last = parts[parts.length - 1];
    if (last && last.type === op.type) last.text += ` ${op.text}`;
    else parts.push({ ...op });
  }
  return parts;
}

export function tidyDiffCounts(parts: readonly TidyDiffPart[]): { removed: number; added: number } {
  const words = (type: TidyDiffPart["type"]) => parts.filter((p) => p.type === type).reduce((n, p) => n + p.text.split(/\s+/).filter(Boolean).length, 0);
  return { removed: words("removed"), added: words("added") };
}

/* ---------- Keys ---------- */

/** ⌘⇧U on a Mac, Ctrl+Shift+U elsewhere ("U" for tidy Up; nothing in the hub uses it). */
export function isTidyShortcut(e: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "code">): boolean {
  return (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === "KeyU";
}

export function tidyShortcutLabel(platform = typeof navigator !== "undefined" ? navigator.platform : ""): string {
  return /mac|iphone|ipad/i.test(platform) ? "⌘⇧U" : "Ctrl+Shift+U";
}

/** No words yet after this long: the status line gains a spinner. */
export const TIDY_SPINNER_AFTER_MS = 3_000;
