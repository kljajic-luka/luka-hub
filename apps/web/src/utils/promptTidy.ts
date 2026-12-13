/**
 * Tidy up v3 in the composer (ADR 0061 decision 5). One press streams the cleaned words into
 * the box; the draft itself is not touched until the stream ends, so Esc, a failure or a
 * reload always leave Luka's exact text. Afterwards this state keeps the other version, so
 * switching between original and tidied never loses an edit, and Undo brings back the text
 * from before the press. The frame (kind, ambition, references, answers) is a choice here and
 * text only in `@luka-ai-hub/core/tidyFrame`: changing it never calls a model. Restructure (long
 * input, on his tap) is the one second call: it adds a third version, "grouped".
 */
import {
  composeTidyFrame,
  tidyChoiceQuestion,
  tidyFrameLabel,
  type TidyAmbition,
  type TidyClashChip,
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
  type TidyClashChip,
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
  questions?: TidyAskedQuestion[];
}

/** A question of the trailer (`apps/server/src/tidy/cleanPrompt.ts`). */
export interface TidyAskedQuestion {
  id: string;
  question: string;
  options: string[];
  defaultIndex: number;
}

/** A question as it stands: `answer` is the option he picked, null while he has not. */
export interface TidyQuestion extends TidyAskedQuestion {
  answer: number | null;
}

/** The three texts Tidy up can put in the box. */
export type TidyVersion = "original" | "tidied" | "grouped";

/** Restructure is offered from this many words (ADR 0061 decision 6). */
export const TIDY_RESTRUCTURE_MIN_WORDS = 150;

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
  | { event: "clash"; data: { clashes: TidyClashChip[] } }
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

/** Something he asks for that an accepted decision rules out. "added": he sends the record along. */
export interface TidyClash extends TidyClashChip {
  status: "open" | "dismissed" | "added";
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
      /** Set while Restructure runs: the finished tidy it groups, and returns to on Esc. */
      base?: TidyFinished;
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
      /** The optional questions, with what he picked. */
      questions: TidyQuestion[];
      /** Clashes with accepted decisions: his to settle, never part of what is sent. */
      clashes: TidyClash[];
      /** The grouped version, once Restructure has run: what it wrote and what the guard found. */
      grouped?: { cleaned: string; runId?: string; chips: TidyChip[] };
      /** Restructure did not finish: the row offers it again. */
      restructureFailed?: boolean;
      /** The files he pointed at, as they stand after his taps. */
      refs: TidyRefs;
      /** References he closed, and replaced records he added the newer one for, for the log. */
      dropped: string[];
      picked: string[];
      showing: TidyVersion;
      /** Each version as he last left it. The one in the box is read from the box. */
      versions: { original: string; tidied: string; grouped?: string };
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
  end: { done: TidyDone; trailer?: TidyTrailer | null; hits?: readonly TidyGuardHit[]; clashes?: readonly TidyClashChip[] }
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
    // Without a run id the server could not write an answer, so nothing is asked.
    questions: done.runId ? (trailer.questions ?? []).map((q) => ({ ...q, answer: null })) : [],
    clashes: (end.clashes ?? []).map((c) => ({ ...c, status: "open" as const })),
    refs,
    dropped: [...dropped],
    picked: [] as string[]
  };
  if (current.trim() === state.original.trim()) {
    return { state: { ...base, original: state.original, showing: "tidied", versions: { original: current, tidied: done.text }, editedMeanwhile: false }, prompt: done.text };
  }
  return { state: { ...base, original: current, showing: "original", versions: { original: current, tidied: done.text }, editedMeanwhile: true } };
}

/** The request itself failed (no connection, a refused call): his text stays, with one line. */
export function failTidy(state: TidyState, message: string): TidyState {
  if (state.phase !== "streaming") return state;
  if (state.base) return { ...state.base, restructureFailed: true };
  const found = state.refs?.refs.length ? { refs: { ...NO_TIDY_REFS, refs: state.refs.refs } } : {};
  return { phase: "failed", key: state.key, original: state.original, message, ...found };
}

/** Cancel: a clean run leaves no trace; a Restructure returns to the tidy it started from. */
export function cancelTidy(state: TidyState): TidyState {
  if (state.phase !== "streaming") return state;
  return state.base ?? TIDY_IDLE;
}

/** Emptying the composer closes the tidy row for that draft so it starts fresh and releases held height. */
export function clearTidyOnEmpty(state: TidyState, key: string, text: string): TidyState {
  if (state.phase === "idle" || state.phase === "streaming" || state.key !== key || text.trim()) return state;
  return TIDY_IDLE;
}

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Long input, the tidied version in the box, and not grouped yet. */
export function tidyOffersRestructure(state: TidyFinished): boolean {
  return state.showing === "tidied" && !state.grouped && countWords(state.original) >= TIDY_RESTRUCTURE_MIN_WORDS;
}

/** His tap on Restructure: what is in the box streams into groups; the box itself is not touched. */
export function startRestructure(state: TidyState, current: string, now = Date.now()): TidyState {
  if (state.phase !== "done" || !tidyOffersRestructure(state) || !current.trim()) return state;
  const { restructureFailed: _failed, ...base } = state;
  return { phase: "streaming", key: state.key, original: current, startedAt: now, base };
}

/**
 * The Restructure stream ended. If the box still holds what was grouped, the groups go in;
 * otherwise his newer text stays and the grouped one waits one tap away.
 */
export function finishRestructure(
  state: TidyState,
  current: string,
  end: { done: TidyDone; hits?: readonly TidyGuardHit[] }
): { state: TidyState; prompt?: string } {
  if (state.phase !== "streaming" || !state.base) return { state };
  const { done } = end;
  const { base } = state;
  if (done.status === "cancelled") return { state: base };
  if (done.status === "failed_open") return { state: { ...base, restructureFailed: true } };
  const grouped = {
    cleaned: done.text,
    ...(done.runId ? { runId: done.runId } : {}),
    chips: (end.hits ?? []).map((hit, i) => ({ id: `h${i + 1}`, hit, status: "open" as const }))
  };
  const versions = { ...base.versions, grouped: done.text };
  if (current.trim() !== state.original.trim()) return { state: { ...base, grouped, versions } };
  return { state: { ...base, grouped, versions: { ...versions, tidied: current }, showing: "grouped", editedMeanwhile: false }, prompt: done.text };
}

/**
 * Puts another version in the box, keeping edits made to each. With no `to`: Esc and the
 * two-way switch, from his own words to the tidied ones and back.
 */
export function toggleTidy(state: TidyState, current: string, to?: TidyVersion): { state: TidyState; prompt?: string } {
  if (state.phase !== "done") return { state };
  const next = to ?? (state.showing === "original" ? "tidied" : "original");
  const text = state.versions[next];
  if (next === state.showing || text === undefined) return { state };
  return {
    state: { ...state, showing: next, versions: { ...state.versions, [state.showing]: current }, editedMeanwhile: false },
    prompt: text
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

/** What a finished tidy asked: the run that asked it, the questions and his answers. */
export interface TidyAsked {
  runId?: string;
  questions: readonly TidyQuestion[];
}

/** The answers and the open ids that go with the frame, or nothing. */
function askedChoice(refs: TidyRefs | undefined, asked: TidyAsked | undefined): Pick<TidyFrameChoice, "run" | "answers" | "open"> {
  if (!asked?.runId) return {};
  const picked = asked.questions.filter((q) => q.answer !== null);
  const open = [...asked.questions.filter((q) => q.answer === null).map((q) => q.id), ...(refs?.choices ?? []).map((c) => c.id)];
  if (!picked.length && !open.length) return {};
  return {
    run: asked.runId,
    ...(picked.length ? { answers: Object.fromEntries(picked.map((q) => [q.id, q.answer!])) } : {}),
    ...(open.length ? { open } : {})
  };
}

/** The choice the server builds the frame from, or null when nothing follows his words. */
export function tidyFrameChoice(frame: TidyFrame, refs?: TidyRefs, asked?: TidyAsked): TidyFrameChoice | null {
  if (frame.kind === "none") return null;
  const paths = tidySentRefs(frame, refs).map((r) => r.path);
  const items = askedChoice(refs, asked);
  if (frame.kind === "unknown" && !paths.length && !items.run) return null;
  return { kind: frame.kind, ambition: frame.ambition, ...(paths.length ? { refs: paths } : {}), ...items };
}

/** The exact text that will follow his words, shaped for the agent that gets it. */
export function tidyFrameText(frame: TidyFrame, refs?: TidyRefs, agent?: string, asked?: TidyAsked): string {
  const choice = tidyFrameChoice(frame, refs, asked);
  if (!choice) return "";
  const questions = [...(asked?.questions ?? []), ...(refs?.choices ?? []).map(tidyChoiceQuestion)];
  return composeTidyFrame(choice, { refs: tidySentRefs(frame, refs), questions, ...(agent && agent !== "auto" ? { agent } : {}) });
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
  | { id: string; type: "clash"; clash: TidyClash }
  | { id: string; type: "question"; question: TidyQuestion }
  | { id: "restructure"; type: "restructure"; failed: boolean }
  | { id: string; type: "choice"; choice: TidyRefChoice }
  | { id: string; type: "superseded"; ref: TidySupersededChip }
  | { id: string; type: "ref"; ref: TidyRefChip };

/**
 * A reference or an answered question is already in the frame, and Restructure is an offer;
 * the others wait for him.
 */
export const tidyChipWantsTap = (c: TidyRowChip) => c.type !== "ref" && c.type !== "restructure" && !(c.type === "question" && c.question.answer !== null);

/** The guard's chips of the version in the box. */
function versionChips(state: TidyFinished): TidyChip[] {
  return state.showing === "tidied" ? state.chips : state.showing === "grouped" ? (state.grouped?.chips ?? []) : [];
}

export function openTidyChips(state: TidyFinished): TidyChip[] {
  return versionChips(state).filter((c) => c.status === "open");
}

/**
 * The row's chips in order: what the guard found, clashes with a decision, the questions, "Which one?", replaced,
 * references, then the Restructure offer.
 */
export function tidyRowChips(state: TidyFinished): TidyRowChip[] {
  if (state.showing === "original") return [];
  const guard = openTidyChips(state).map((chip): TidyRowChip => ({ id: chip.id, type: "guard", chip }));
  const offer: TidyRowChip[] = tidyOffersRestructure(state) ? [{ id: "restructure", type: "restructure", failed: Boolean(state.restructureFailed) }] : [];
  const clashes = state.clashes.filter((c) => c.status === "open").map((clash): TidyRowChip => ({ id: clash.id, type: "clash", clash }));
  // With "No frame" nothing but his words is sent, so no question or reference is offered. A
  // clash is about his words, so it stays.
  if (state.frame.kind === "none") return [...guard, ...clashes, ...offer];
  return [
    ...guard,
    ...clashes,
    ...state.questions.map((question): TidyRowChip => ({ id: question.id, type: "question", question })),
    ...state.refs.choices.map((choice): TidyRowChip => ({ id: choice.id, type: "choice", choice })),
    ...state.refs.superseded.map((ref): TidyRowChip => ({ id: `s:${ref.path}`, type: "superseded", ref })),
    ...state.refs.refs.map((ref): TidyRowChip => ({ id: `r:${ref.path}`, type: "ref", ref })),
    ...offer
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

/** How many things want a look: open guard chips, questions and references to settle, an unknown kind. */
export function tidyThingsToCheck(state: TidyFinished): number {
  return tidyRowChips(state).filter(tidyChipWantsTap).length + (state.showing !== "original" && state.frame.kind === "unknown" ? 1 : 0);
}

/** His pick on a question chip; null leaves it open again. */
export function answerTidyQuestion(state: TidyState, id: string, answer: number | null): TidyState {
  if (state.phase !== "done") return state;
  return {
    ...state,
    questions: state.questions.map((q) => (q.id === id && (answer === null || (answer >= 0 && answer < q.options.length)) ? { ...q, answer } : q))
  };
}

/** "Use defaults": every question he has not answered takes the model's assumption. */
export function answerTidyDefaults(state: TidyState): TidyState {
  if (state.phase !== "done") return state;
  return { ...state, questions: state.questions.map((q) => (q.answer === null ? { ...q, answer: q.defaultIndex } : q)) };
}

/** The question is not sent at all, neither answered nor open. */
export function dropTidyQuestion(state: TidyState, id: string): TidyState {
  if (state.phase !== "done" || !state.questions.some((q) => q.id === id)) return state;
  return { ...state, questions: state.questions.filter((q) => q.id !== id), dropped: [...state.dropped, id] };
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

/**
 * His tap on a clash: dismissed, or the record goes along as a reference so the agent reads it.
 * His words stay as they are either way.
 */
export function settleTidyClash(state: TidyState, id: string, as: "dismissed" | "added"): TidyState {
  if (state.phase !== "done") return state;
  const clash = state.clashes.find((c) => c.id === id && c.status === "open");
  if (!clash) return state;
  const { refs } = state.refs;
  return {
    ...state,
    clashes: state.clashes.map((c) => (c.id === id ? { ...c, status: as } : c)),
    ...(as === "added" && !refs.some((r) => r.path === clash.ref.path) ? { refs: { ...state.refs, refs: [...refs, clash.ref] } } : {})
  };
}

/** Changes one guard chip, in whichever version's list holds it. */
function markChip(state: TidyFinished, chipId: string, status: TidyChip["status"]): TidyFinished {
  const mark = (chips: TidyChip[]) => chips.map((c) => (c.id === chipId ? { ...c, status } : c));
  return { ...state, chips: mark(state.chips), ...(state.grouped ? { grouped: { ...state.grouped, chips: mark(state.grouped.chips) } } : {}) };
}

/** A chip that only points at the changes ("Shortened a lot", a new path) is done once opened. */
export function seeTidyChip(state: TidyState, chipId: string): TidyState {
  if (state.phase !== "done") return state;
  const chip = openTidyChips(state).find((c) => c.id === chipId);
  if (!chip || (chip.hit.kind !== "shortened" && chip.hit.kind !== "unknown_path")) return state;
  return markChip(state, chipId, "seen");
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
  if (state.phase !== "done") return { state };
  const chip = openTidyChips(state).find((c) => c.id === chipId);
  if (!chip || (chip.hit.kind !== "literal" && chip.hit.kind !== "negation") || !chip.hit.sentence) return { state };
  const { sentence, replaces } = chip.hit;
  if (current.includes(sentence)) return { state: markChip(state, chipId, "restored") };
  const at = replaces ? current.indexOf(replaces) : -1;
  if (replaces && at >= 0) {
    return { state: markChip(state, chipId, "restored"), prompt: current.slice(0, at) + sentence + current.slice(at + replaces.length) };
  }
  return { state, needsPlace: true };
}

/** His sentence goes at the end of the text: the fallback when it has no place to go back to. */
export function placeTidyChipAtEnd(state: TidyState, current: string, chipId: string): { state: TidyState; prompt?: string } {
  if (state.phase !== "done") return { state };
  const chip = openTidyChips(state).find((c) => c.id === chipId);
  if (!chip || (chip.hit.kind !== "literal" && chip.hit.kind !== "negation") || !chip.hit.sentence) return { state };
  const body = current.replace(/\s+$/, "");
  const joiner = !body ? "" : body.includes("\n") ? "\n\n" : " ";
  return { state: markChip(state, chipId, "restored"), prompt: `${body}${joiner}${chip.hit.sentence}` };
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
  if (state.restructureFailed) return "Restructure did not finish. Your text is unchanged.";
  const done = state.showing === "grouped" ? "Restructured." : "Tidied.";
  const n = tidyThingsToCheck(state);
  return n === 0 ? done : `${done} ${n} ${n === 1 ? "thing" : "things"} to check.`;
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
  const tidied = state.showing !== "original";
  const wrote = state.showing === "grouped" && state.grouped ? state.grouped.cleaned : state.cleaned;
  const outcome: TidyRunOutcome =
    sentText === null || (!tidied && sent === state.original.trim())
      ? "undone"
      : sent === wrote.trim()
        ? "sent_as_is"
        : sent === state.original.trim()
          ? "undone"
          : "edited";
  const asked = { runId: state.runId, questions: state.questions };
  const frameText = outcome === "undone" || !tidied ? "" : tidyFrameText(state.frame, state.refs, undefined, asked);
  const chips = [...state.chips, ...(state.grouped?.chips ?? [])];
  return {
    outcome,
    ...(sentText !== null ? { sentText } : {}),
    detail: {
      showing: state.showing,
      keptTyping: state.editedMeanwhile,
      chipsShown: chips.map((c) => c.hit.kind),
      restored: chips.filter((c) => c.status === "restored").map((c) => c.hit.kind),
      frame: state.frame,
      frameRead: state.readFrame,
      frameSent: Boolean(frameText),
      refsSent: frameText ? tidySentRefs(state.frame, state.refs).map((r) => r.path) : [],
      refsDropped: state.dropped.filter((id) => !/^q\d+$/.test(id)),
      refsPicked: state.picked,
      refsOpen: state.refs.choices.length,
      refsReplaced: state.refs.superseded.length,
      // The plan's gate after release: question chips dismissed unanswered on most tidies.
      questions: {
        shown: state.questions.length + state.dropped.filter((id) => /^q\d+$/.test(id)).length,
        answered: state.questions.filter((q) => q.answer !== null).length,
        dropped: state.dropped.filter((id) => /^q\d+$/.test(id)).length,
        open: state.questions.filter((q) => q.answer === null).length
      },
      // A clash dismissed most of the time is a clash chip that is wrong too often.
      clashes: {
        shown: state.clashes.length,
        dismissed: state.clashes.filter((c) => c.status === "dismissed").length,
        added: state.clashes.filter((c) => c.status === "added").length
      },
      ...(state.grouped ? { restructured: { runId: state.grouped.runId ?? null, sent: state.showing === "grouped" } } : {})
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
export function tidyStreamView(original: string, cleaned: string, atLeast = 0, offsetOf = tidyStreamOffset): TidyStreamView {
  if (!cleaned) return { settled: "", pending: original };
  const rest = original.slice(Math.max(atLeast, offsetOf(original, cleaned)));
  if (!rest.trim()) return { settled: cleaned, pending: "" };
  // One gap between the two, whichever side it came from.
  return { settled: cleaned, pending: /\s$/.test(cleaned) ? rest.trimStart() : /^\s/.test(rest) ? rest : ` ${rest}` };
}

/**
 * Restructure moves sentences, so no word of the reply says where his text has got to: the
 * box simply fills with the new text, and what is left of the old one by length stays dimmed.
 */
export function tidyFillOffset(original: string, cleaned: string): number {
  if (cleaned.length >= original.length) return original.length;
  const at = original.slice(cleaned.length).search(/\s/);
  return at < 0 ? original.length : cleaned.length + at;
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
    /** How far into `original` the words have got: by their words, or by length for Restructure. */
    offsetOf?: (original: string, cleaned: string) => number;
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
  const offsetOf = opts.offsetOf ?? tidyStreamOffset;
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
    offset = Math.max(offset, offsetOf(original, cleaned));
    snapshot = { cleaned, firstTextMs, fresh: marks.map((m) => m.from), ...tidyStreamView(original, cleaned, offset, offsetOf) };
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
