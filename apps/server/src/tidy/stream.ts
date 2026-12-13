/**
 * The streamed clean call of Tidy up v3 (ADR 0061): masks secrets, runs the runners in
 * order, passes the cleaned words on as they arrive (never the sentinel or half a
 * placeholder), then parses the trailer and runs the guard. It fails open: when no runner
 * answers, Luka's text comes back untouched. Nothing here sends anything to an agent.
 */
import { collectStreamEvents, type AgentAdapter, type AgentEvent, type EffortLevel, type TidyClashChip, type TidyRefChoice, type TidyRefs } from "@luka-ai-hub/core";
import type { TidyAmbition, TidyRunnerReply } from "../promptTidy.js";
import {
  buildTidyCleanUserTurn,
  buildTidyRestructureUserTurn,
  fallbackTidyTrailer,
  parseTidyTrailer,
  TIDY_SENTINEL,
  tidyProtectedLiterals,
  type TidyChipQuestion,
  type TidyKind,
  type TidyRef,
  type TidyShortlistEntry,
  type TidyThreadMessage,
  type TidyTrailer
} from "./cleanPrompt.js";
import type { TidyClashes } from "./clashes.js";
import { TIDY_PROMPTS, type TidyPrompts } from "./engine.js";
import { hasTidyRefs, saidWithin, type TidyGrounding } from "./grounding.js";
import { keptTidyQuestions } from "./questions.js";
import { guardTidy, type TidyGuardHit } from "./guard.js";
import { createMasker, partialPlaceholderTail, unmaskSecrets, type MaskedText } from "./mask.js";

/** No first word by this long moves on to the next runner, once per tidy. */
export const TIDY_FIRST_WORD_TIMEOUT_MS = 4_000;
/** One clean call never runs longer than this. */
export const TIDY_CALL_TIMEOUT_MS = 30_000;
/** Restructure rewrites a long text and sometimes thinks first, so it is given longer. */
export const TIDY_RESTRUCTURE_FIRST_WORD_TIMEOUT_MS = 20_000;
export const TIDY_RESTRUCTURE_CALL_TIMEOUT_MS = 90_000;

export interface TidyCleanCall {
  system: string;
  user: string;
  signal: AbortSignal;
  /** Called with each piece of the reply as it arrives. */
  onText: (delta: string) => void;
}

export interface TidyCleanRunner {
  /** The adapter: "claude" or "antigravity". */
  id: string;
  /** "Claude Sonnet", "Antigravity (Gemini 3 Flash)": what the UI says cleaned it. */
  name: string;
  model?: string;
  modelLabel?: string;
  run(call: TidyCleanCall): Promise<TidyRunnerReply>;
}

/**
 * A runner over one of the hub's adapters. Claude gets the clean prompt as its system prompt
 * (through the adapter, so the sign-in guard and env scrub apply); an adapter that cannot
 * replace its system prompt gets it at the top of the turn (`inlineSystem`).
 */
export function adapterTidyRunner(opts: {
  adapter: Pick<AgentAdapter, "id" | "stream">;
  name: string;
  /** A neutral folder, so no project rules ride along with a call that only cleans words. */
  cwd: string;
  model?: string;
  effort?: EffortLevel;
  modelLabel?: string;
  inlineSystem?: boolean;
  workspaceName?: string;
}): TidyCleanRunner {
  const { adapter } = opts;
  return {
    id: adapter.id,
    name: opts.name,
    ...(opts.model ? { model: opts.model } : {}),
    ...(opts.modelLabel ? { modelLabel: opts.modelLabel } : {}),
    run: async (call) => {
      const events = adapter.stream({
        prompt: opts.inlineSystem ? `${call.system}\n\n${call.user}` : call.user,
        ...(opts.inlineSystem ? {} : { systemPrompt: call.system }),
        cwd: opts.cwd,
        executionMode: "ask",
        sideQuestion: true,
        signal: call.signal,
        ...(opts.workspaceName ? { workspaceName: opts.workspaceName } : {}),
        ...(opts.model ? { model: opts.model } : {}),
        ...(opts.effort ? { effort: opts.effort } : {})
      });
      const passOn = async function* (): AsyncGenerator<AgentEvent> {
        for await (const ev of events) {
          if ((ev.type === "delta" || ev.type === "message") && ev.text) call.onText(ev.text);
          yield ev;
        }
      };
      const response = await collectStreamEvents(adapter.id, passOn());
      return { text: response.text ?? "", ...(response.error ? { error: response.error } : {}), response };
    }
  };
}

export type TidyAttemptOutcome = "ok" | "no_first_word" | "timed_out" | "error" | "empty" | "cancelled";

export interface TidyAttempt {
  agent: string;
  model?: string;
  outcome: TidyAttemptOutcome;
  /** From the start of this attempt. */
  firstWordMs?: number;
  durationMs: number;
  error?: string;
}

export type TidyStreamEvent =
  /** A runner starts. Any text streamed by an earlier runner is void: the client clears it. */
  | { event: "runner"; data: { agent: string; agentName: string; modelLabel?: string; attempt: number } }
  | { event: "delta"; data: { text: string } }
  /** The files he pointed at. Code's own hits come before the first word; the full set after it. */
  | { event: "refs"; data: TidyRefs }
  /** What he asks for that an accepted decision rules out: shown, never sent. Only when there is one. */
  | { event: "clash"; data: { clashes: TidyClashChip[] } }
  | { event: "trailer"; data: { kind: TidyKind; ambition: TidyAmbition; refs: TidyRef[]; questions: TidyChipQuestion[]; parsed: boolean } }
  | { event: "guard"; data: { hits: TidyGuardHit[] } }
  | { event: "done"; data: TidyDone };

export interface TidyDone {
  /** "done": `text` is the cleaned text. "failed_open" and "cancelled": `text` is his own, untouched. */
  status: "done" | "failed_open" | "cancelled";
  text: string;
  runId?: string;
  agent?: string;
  agentName?: string;
  modelLabel?: string;
  /** From the request's start to the first cleaned word. */
  firstWordMs?: number;
  totalMs: number;
  /** One plain line on what went wrong, for "failed_open". */
  error?: string;
}

export interface TidyCleanResult {
  status: TidyDone["status"];
  /** His text and the cleaned text with secrets as placeholders: what the log keeps. */
  rawMasked: string;
  cleanedMasked: string | null;
  /** The cleaned text with the secrets back in, or his own text when the run failed open. */
  text: string;
  maskedCount: number;
  trailer: TidyTrailer;
  /** Guard hits as shown (secrets back in) and as logged (masked). */
  hits: TidyGuardHit[];
  hitsMasked: TidyGuardHit[];
  agent?: string;
  agentName?: string;
  model?: string;
  modelLabel?: string;
  firstWordMs?: number;
  totalMs: number;
  attempts: TidyAttempt[];
  error?: string;
  /** "restructure": the grouped version of a text already tidied. No trailer, no references. */
  mode: TidyRunMode;
  /** The "Which one?" chips of this run, kept so an untapped one can be written as open. */
  choices: TidyRefChoice[];
  /** The clashes shown. Their words have secrets masked, like the rest of the log. */
  clashes: TidyClashChip[];
}

export type TidyRunMode = "clean" | "restructure";

/**
 * Turns the model's raw stream into what the box may show: text before the sentinel, with
 * placeholders swapped back. It holds back trailing whitespace, a possible start of the
 * sentinel and a possible start of a placeholder until the next piece settles them, so the
 * pieces it returns always add up to the final text.
 */
export function createTidyStreamFilter(mask: Pick<MaskedText, "values" | "tag">) {
  let raw = "";
  let emitted = 0;
  let started = false;
  let closed = false;

  const sentinelTail = (text: string): number => {
    const max = Math.min(TIDY_SENTINEL.length - 1, text.length);
    for (let n = max; n > 0; n--) if (TIDY_SENTINEL.startsWith(text.slice(text.length - n))) return n;
    return 0;
  };

  const take = (end: number): string => {
    if (end <= emitted) return "";
    let piece = raw.slice(emitted, end);
    emitted = end;
    if (!started) {
      piece = piece.trimStart();
      if (!piece) return "";
      started = true;
    }
    return unmaskSecrets(piece, mask);
  };

  return {
    push(chunk: string): string {
      if (!chunk) return "";
      raw += chunk;
      // After the sentinel everything is trailer: kept for the parser, never shown.
      if (closed) return "";
      const at = raw.indexOf(TIDY_SENTINEL);
      if (at >= 0) {
        closed = true;
        return take(raw.slice(0, at).trimEnd().length);
      }
      let safe = raw.length - sentinelTail(raw);
      safe = raw.slice(0, safe).trimEnd().length;
      if (mask.values.size > 0) safe -= partialPlaceholderTail(raw.slice(0, safe), mask.tag);
      return take(safe);
    },
    /** The stream is over: what was still held back, the masked cleaned text and the raw trailer. */
    end(): { rest: string; cleanedMasked: string; trailerRaw: string | null } {
      const at = raw.indexOf(TIDY_SENTINEL);
      const body = (at >= 0 ? raw.slice(0, at) : raw).trimEnd();
      const rest = closed ? "" : take(body.length);
      closed = true;
      return { rest, cleanedMasked: body.trimStart(), trailerRaw: at >= 0 ? raw.slice(at + TIDY_SENTINEL.length).trim() : null };
    },
    get sawSentinel(): boolean {
      return raw.includes(TIDY_SENTINEL);
    }
  };
}

function unmaskHit(hit: TidyGuardHit, mask: Pick<MaskedText, "values" | "tag">): TidyGuardHit {
  if (hit.kind !== "literal" && hit.kind !== "negation") return hit;
  return {
    ...hit,
    // A lost placeholder is named by what it is, never by its value.
    token: mask.values.has(hit.token) ? "a secret value" : hit.token,
    sentence: unmaskSecrets(hit.sentence, mask),
    replaces: hit.replaces === null ? null : unmaskSecrets(hit.replaces, mask)
  };
}

/** A short line for the UI; the raw error stays in the log. */
function failureLine(attempts: readonly TidyAttempt[], name = "Tidy up"): string {
  const last = attempts[attempts.length - 1];
  if (!last) return "No agent is available to tidy right now. Your text is unchanged.";
  if (last.outcome === "timed_out") return `${name} took too long and was stopped. Your text is unchanged.`;
  if (last.outcome === "no_first_word") return `${name} got no answer in time. Your text is unchanged.`;
  return `${name} could not ${name === "Restructure" ? "group" : "clean"} this right now. Your text is unchanged.`;
}

export async function runTidyClean(opts: {
  text: string;
  thread?: readonly TidyThreadMessage[];
  shortlist?: readonly TidyShortlistEntry[];
  /** The workspace's index for this message: its exact hits, shortlist and checks. */
  grounding?: TidyGrounding;
  /** The accepted decisions his sentences touch, for the clash chips. */
  clashes?: TidyClashes;
  /**
   * "restructure" groups the points of an already tidied `text`. The guard then compares the
   * reply with `source`, his own words from before Tidy up, so nothing lost on the way hides.
   */
  mode?: TidyRunMode;
  source?: string;
  /** Another version of the prompts: only the gate passes one, to compare it with today's. */
  prompts?: TidyPrompts;
  /** In order: the first that answers wins. */
  runners: readonly TidyCleanRunner[];
  signal: AbortSignal;
  emit: (event: TidyStreamEvent) => void;
  /** Real repo files for the unknown-path check; awaited only when the stream has ended. */
  repoFiles?: Promise<readonly string[]> | readonly string[];
  repoRoot?: string;
  firstWordTimeoutMs?: number;
  callTimeoutMs?: number;
  now?: () => number;
  /** When the press arrived, so the pre-pass counts towards the first word. */
  startedAt?: number;
  /** Every attempt, for the usage log. */
  onAttempt?: (runner: TidyCleanRunner, reply: TidyRunnerReply, attempt: TidyAttempt) => void;
  /** Called before `done` is emitted, so the log row's id can ride on it. */
  onResult?: (result: TidyCleanResult) => string | undefined;
}): Promise<TidyCleanResult> {
  const now = opts.now ?? Date.now;
  const startedAt = opts.startedAt ?? now();
  const mode = opts.mode ?? "clean";
  const restructure = mode === "restructure";
  const firstWordTimeoutMs = opts.firstWordTimeoutMs ?? (restructure ? TIDY_RESTRUCTURE_FIRST_WORD_TIMEOUT_MS : TIDY_FIRST_WORD_TIMEOUT_MS);
  const callTimeoutMs = opts.callTimeoutMs ?? (restructure ? TIDY_RESTRUCTURE_CALL_TIMEOUT_MS : TIDY_CALL_TIMEOUT_MS);
  const original = opts.text.trim();
  const source = opts.source?.trim() || original;
  const masker = createMasker([source, original], tidyProtectedLiterals());
  // The source first: it is the fuller text, so it fills the table the guard reads.
  const guarded = masker(source);
  const mask = masker(original);
  const shortlist = opts.grounding?.shortlist ?? opts.shortlist;
  const { system, closing, decisions } = (opts.prompts ?? TIDY_PROMPTS)[mode];
  const user = restructure ? buildTidyRestructureUserTurn(mask.masked, closing) : buildTidyCleanUserTurn({ maskedText: mask.masked, thread: opts.thread, shortlist, ...(decisions && opts.clashes ? { decisions: opts.clashes.decisions } : {}), closing });
  const shortlistPaths = (shortlist ?? []).map((e) => e.path);
  // A number or a file name he typed needs no model: it is a chip at once.
  if (opts.grounding && hasTidyRefs(opts.grounding.exact)) opts.emit({ event: "refs", data: opts.grounding.exact });
  const attempts: TidyAttempt[] = [];
  let movedOnForFirstWord = false;

  const finish = (partial: Partial<TidyCleanResult> & Pick<TidyCleanResult, "status">): TidyCleanResult => {
    const result: TidyCleanResult = {
      rawMasked: mask.masked,
      cleanedMasked: null,
      text: original,
      maskedCount: mask.values.size,
      trailer: fallbackTidyTrailer(),
      hits: [],
      hitsMasked: [],
      totalMs: now() - startedAt,
      attempts,
      mode,
      choices: [],
      clashes: [],
      ...partial
    };
    const runId = opts.onResult?.(result);
    opts.emit({
      event: "done",
      data: {
        status: result.status,
        text: result.text,
        ...(runId ? { runId } : {}),
        ...(result.status === "done" && result.agent ? { agent: result.agent } : {}),
        ...(result.status === "done" && result.agentName ? { agentName: result.agentName } : {}),
        ...(result.status === "done" && result.modelLabel ? { modelLabel: result.modelLabel } : {}),
        ...(result.firstWordMs !== undefined ? { firstWordMs: result.firstWordMs } : {}),
        totalMs: result.totalMs,
        ...(result.error ? { error: result.error } : {})
      }
    });
    return result;
  };

  for (let i = 0; i < opts.runners.length; i++) {
    if (opts.signal.aborted) break;
    const runner = opts.runners[i];
    const hasNext = i < opts.runners.length - 1;
    const attemptStart = now();
    const filter = createTidyStreamFilter(mask);
    const abort = new AbortController();
    let stopReason: "no_first_word" | "timed_out" | "cancelled" | null = null;
    let firstWordAt: number | undefined;
    let emittedAny = false;
    let streamed = false;
    const stop = (reason: NonNullable<typeof stopReason>) => {
      if (stopReason) return;
      stopReason = reason;
      abort.abort(new Error(reason === "cancelled" ? "cancelled" : "timed out"));
    };
    const onOuterAbort = () => stop("cancelled");
    opts.signal.addEventListener("abort", onOuterAbort, { once: true });
    const callTimer = setTimeout(() => stop("timed_out"), callTimeoutMs);
    // Moving on costs a second start, so it happens once and only when someone can take over.
    const firstWordTimer =
      hasNext && !movedOnForFirstWord ? setTimeout(() => !emittedAny && stop("no_first_word"), firstWordTimeoutMs) : undefined;

    opts.emit({
      event: "runner",
      data: { agent: runner.id, agentName: runner.name, ...(runner.modelLabel ? { modelLabel: runner.modelLabel } : {}), attempt: i + 1 }
    });
    const show = (piece: string) => {
      if (!piece || stopReason) return;
      if (!emittedAny) {
        emittedAny = true;
        firstWordAt = now();
        if (firstWordTimer) clearTimeout(firstWordTimer);
      }
      opts.emit({ event: "delta", data: { text: piece } });
    };

    let reply: TidyRunnerReply;
    try {
      reply = await runner.run({
        system,
        user,
        signal: abort.signal,
        onText: (delta) => {
          streamed = true;
          show(filter.push(delta));
        }
      });
    } catch (err) {
      reply = { text: "", error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(callTimer);
      if (firstWordTimer) clearTimeout(firstWordTimer);
      opts.signal.removeEventListener("abort", onOuterAbort);
    }
    // A runner that does not stream hands over its whole reply at the end.
    if (!streamed && reply.text) show(filter.push(reply.text));
    const ended = filter.end();
    show(ended.rest);

    // An error after the sentinel lost nothing: the text was already whole.
    // `stop` runs from timers and listeners, which the compiler's narrowing does not follow.
    const stopped = stopReason as "no_first_word" | "timed_out" | "cancelled" | null;
    const failed: TidyAttemptOutcome | null = stopped
      ? stopped
      : reply.error && !filter.sawSentinel
        ? "error"
        : !ended.cleanedMasked
          ? "empty"
          : null;
    const attempt: TidyAttempt = {
      agent: runner.id,
      ...(runner.model ? { model: runner.model } : {}),
      outcome: failed ?? "ok",
      ...(firstWordAt !== undefined ? { firstWordMs: firstWordAt - attemptStart } : {}),
      durationMs: now() - attemptStart,
      ...(failed && failed !== "cancelled" ? { error: (reply.error ?? (failed === "empty" ? "The model returned nothing." : failed)).slice(0, 300) } : {})
    };
    attempts.push(attempt);
    opts.onAttempt?.(runner, reply, attempt);
    if (failed === "cancelled") break;
    if (failed) {
      if (failed === "no_first_word") movedOnForFirstWord = true;
      continue;
    }

    const parsed = restructure ? fallbackTidyTrailer() : parseTidyTrailer(ended.trailerRaw, shortlistPaths);
    const trailer = { ...parsed, questions: keptTidyQuestions(parsed.questions, mask.masked, mask.tag) };
    const repoFiles = await Promise.resolve(opts.repoFiles ?? []).catch(() => [] as readonly string[]);
    const hitsMasked = guardTidy({
      original: guarded.masked,
      cleaned: ended.cleanedMasked,
      ...(restructure ? { merged: true } : {}),
      repoFiles,
      ...(opts.repoRoot ? { repoRoot: opts.repoRoot } : {}),
      mask
    });
    const hits = hitsMasked.map((h) => unmaskHit(h, mask));
    if (!restructure) opts.emit({ event: "trailer", data: { kind: trailer.kind, ambition: trailer.ambition, refs: trailer.refs, questions: trailer.questions, parsed: trailer.parsed } });
    opts.emit({ event: "guard", data: { hits } });
    const named = new Set(opts.grounding?.exact.refs.map((r) => r.path));
    const clashes = restructure || !opts.clashes ? [] : opts.clashes.resolve(trailer.clashes.filter((c) => !c.said.includes(mask.tag))).filter((c) => !named.has(c.ref.path));
    // The model also lists a clashing record as a reference, on the words of the request itself.
    // He did not point at it, so it goes along only when he taps "Add".
    const refs = opts.grounding?.resolve(trailer.refs.filter((r) => !clashes.some((c) => c.ref.path === r.path && saidWithin(r.said, c.said))));
    if (refs) opts.emit({ event: "refs", data: refs });
    if (clashes.length) opts.emit({ event: "clash", data: { clashes } });
    return finish({
      clashes,
      choices: refs?.choices ?? [],
      status: "done",
      cleanedMasked: ended.cleanedMasked,
      text: unmaskSecrets(ended.cleanedMasked, mask),
      trailer,
      hits,
      hitsMasked,
      agent: runner.id,
      agentName: runner.name,
      ...(runner.model ? { model: runner.model } : {}),
      ...(runner.modelLabel ? { modelLabel: runner.modelLabel } : {}),
      ...(firstWordAt !== undefined ? { firstWordMs: firstWordAt - startedAt } : {})
    });
  }

  if (opts.signal.aborted) return finish({ status: "cancelled" });
  return finish({ status: "failed_open", error: failureLine(attempts, restructure ? "Restructure" : "Tidy up") });
}
