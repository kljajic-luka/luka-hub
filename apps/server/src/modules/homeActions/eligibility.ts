/**
 * What Home may do in one tap (ADR 0067 decision 3, Calm slice 10c), decided by the hub alone.
 *
 * A Home answer is a reply-only turn: the hub runs it read-only, whatever the thread's mode
 * (Luka, 2026-12-15). That is the "genuinely reversible" part, and it holds for any wording: a
 * read-only turn cannot edit, push, merge or spend, and a follow-up can change the decision.
 * The rules below only keep Home to one short question with two choices and nothing else
 * waiting on the same reply: never a plan, an approval or another card.
 *
 * A Home retry repeats a failed turn only when the hub's own record of that turn shows it did
 * nothing: no tool step, no file, no output, from an engine that reports its tool steps. Any
 * doubt opens the failure instead (Inspect). The auto-run supervisor keeps its own retries
 * (ADR 0065); nothing here touches them.
 *
 * Pure: no database, no clock. Copy is never read to decide; only structure is.
 */
import { createHash } from "node:crypto";
import type { InteractiveQuestion } from "../../distill.js";

const HOME_QUESTION_MAX = 140;
const HOME_OPTION_MAX = 48;
const DIAGNOSIS_MAX = 160;

/** Engines whose turns stream every tool step to the hub, so "no step" means "did nothing". */
const STEP_REPORTING_ENGINES: ReadonlySet<string> = new Set(["claude", "codex", "antigravity"]);

/** Message fields that mean a reply would be more than an answer: a plan, an approval, a hand-off. */
const ACTION_FIELDS = ["kickoffPlan", "repoGuard", "baton", "pending", "error", "cancelled", "handoff", "personaHandle"] as const;

export interface ThreadFacts {
  id: string;
  workspaceId: string;
  autoRunId?: string | null;
  archivedAt?: string | null;
}

export interface MessageFacts {
  id: string;
  role?: string;
  agent?: string | null;
  content?: string;
  metadata?: Record<string, unknown> | null;
}

interface HomeAnswerOption {
  /** Opaque to the client: the hub maps it back to the label it offered. */
  id: "a" | "b";
  label: string;
}

export interface HomeAnswerOffer {
  threadId: string;
  workspaceId: string;
  messageId: string;
  questionId: string;
  question: string;
  options: [HomeAnswerOption, HomeAnswerOption];
  /** The wait, question and option set this offer was made for. Any change refuses the answer. */
  revision: string;
  /** How the answer runs. The only kind today. */
  effect: "reply-only";
}

export type HomeAnswerRefusal =
  | "not-waiting"
  | "plan"
  | "auto-run"
  | "archived"
  | "no-question"
  | "answered"
  | "several-questions"
  | "multi-select"
  | "option-count"
  | "duplicate-options"
  | "too-long"
  | "other-card";

export type Decision<T, R extends string> = { ok: true; offer: T } | { ok: false; reason: R };

const clip = (text: string) => text.replace(/\s+/g, " ").trim();

const revisionOf = (...parts: string[]) => createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 16);

/**
 * Whether Home may show this wait's two choices. `wait` is the hub's status for the thread;
 * `message` is its latest assistant message, the only one that can own a live question.
 */
export function homeAnswerOffer(input: {
  thread: ThreadFacts;
  wait: { reason: string | null; since: string } | null;
  message: MessageFacts | null;
}): Decision<HomeAnswerOffer, HomeAnswerRefusal> {
  const { thread, wait, message } = input;
  const no = (reason: HomeAnswerRefusal) => ({ ok: false as const, reason });
  if (thread.autoRunId) return no("auto-run");
  if (thread.archivedAt) return no("archived");
  if (!wait) return no("not-waiting");
  if (wait.reason === "plan") return no("plan");
  const meta = message?.metadata ?? null;
  if (!message || message.role !== "assistant" || !meta) return no("no-question");
  if (meta.kickoffPlan) return no("plan");
  if (meta.questionAnswers || meta.questionSupersededBy) return no("answered");
  const questions = Array.isArray(meta.questions) ? (meta.questions as InteractiveQuestion[]) : [];
  if (questions.length === 0) return no("no-question");
  if (ACTION_FIELDS.some((field) => meta[field] !== undefined && meta[field] !== null && meta[field] !== false)) return no("other-card");
  if (questions.length > 1) return no("several-questions");
  const q = questions[0]!;
  if (q.multiSelect) return no("multi-select");
  if (typeof q.id !== "string" || !q.id || typeof q.question !== "string") return no("no-question");
  const labels = (q.options ?? []).map((o) => (typeof o?.label === "string" ? clip(o.label) : ""));
  if (labels.length !== 2 || labels.some((l) => !l)) return no("option-count");
  if (labels[0] === labels[1]) return no("duplicate-options");
  const question = clip(q.question);
  if (!question || question.length > HOME_QUESTION_MAX || labels.some((l) => l.length > HOME_OPTION_MAX)) return no("too-long");
  return {
    ok: true,
    offer: {
      threadId: thread.id,
      workspaceId: thread.workspaceId,
      messageId: message.id,
      questionId: q.id,
      question,
      options: [
        { id: "a", label: labels[0]! },
        { id: "b", label: labels[1]! }
      ],
      revision: revisionOf(message.id, wait.since, q.id, question, labels[0]!, labels[1]!),
      effect: "reply-only"
    }
  };
}

/** The reply turn for a choice: the same words the thread's question card sends. */
export function homeAnswerTurn(offer: HomeAnswerOffer, optionId: string): { prompt: string; answers: Record<string, string> } | null {
  const option = offer.options.find((o) => o.id === optionId);
  if (!option) return null;
  return { prompt: `My choice for "${offer.question}": ${option.label}`, answers: { [offer.questionId]: option.label } };
}

export interface HomeRetryOffer {
  threadId: string;
  workspaceId: string;
  failedMessageId: string;
  agent: string;
  /** The error's first line, as the engine gave it. */
  diagnosis: string;
  /** What runs again: the one failed turn, with the same words. */
  unit: "turn";
  /** What the hub's record says the failed turn did. */
  sideEffects: "none-recorded";
  revision: string;
}

export type HomeRetryRefusal =
  | "auto-run"
  | "archived"
  | "not-failed"
  | "stopped"
  | "usage-limit"
  | "unverified-engine"
  | "did-work"
  | "no-request"
  | "files"
  | "answer-turn"
  | "persona";

/**
 * Whether Home may run a failed turn again. `failed` must be the thread's latest conversational
 * message and `request` the user turn right before it; the caller picks them, this checks them.
 */
export function homeRetryOffer(input: {
  thread: ThreadFacts;
  failed: MessageFacts | null;
  request: MessageFacts | null;
  isUsageLimit: (code: unknown) => boolean;
}): Decision<HomeRetryOffer, HomeRetryRefusal> {
  const { thread, failed, request } = input;
  const no = (reason: HomeRetryRefusal) => ({ ok: false as const, reason });
  if (thread.autoRunId) return no("auto-run");
  if (thread.archivedAt) return no("archived");
  const meta = failed?.metadata ?? null;
  const error = typeof meta?.error === "string" ? meta.error.trim() : "";
  if (!failed || failed.role !== "assistant" || !meta || !error) return no("not-failed");
  // Luka stopped it himself: that is not a failure to repeat.
  if (error === "Aborted" || meta.cancelled) return no("stopped");
  const usage = meta.usage as { code?: unknown } | undefined;
  if (input.isUsageLimit(usage?.code)) return no("usage-limit");
  if (meta.personaHandle || meta.personaEngine) return no("persona");
  const agent = failed.agent ?? "";
  if (!STEP_REPORTING_ENGINES.has(agent)) return no("unverified-engine");
  const activity = Array.isArray(meta.activity) ? (meta.activity as Array<{ kind?: unknown }>) : [];
  const listed = (field: string) => Array.isArray(meta[field]) && (meta[field] as unknown[]).length > 0;
  if (activity.some((step) => step?.kind !== "thinking") || listed("outputs") || listed("changedFiles") ||
      meta.interruptedWork || meta.partialText) {
    return no("did-work");
  }
  const req = request?.metadata ?? {};
  // Marks on files are a request without words too.
  if (!request || request.role !== "user" || !(request.content?.trim() || req.fileMarks)) return no("no-request");
  if (req.questionReplyTo) return no("answer-turn");
  if (Array.isArray(req.attachments) && req.attachments.length > 0) return no("files");
  const firstLine = error.split("\n").find((l) => l.trim()) ?? error;
  const diagnosis = clip(firstLine).replace(/^Error:\s*/i, "");
  return {
    ok: true,
    offer: {
      threadId: thread.id,
      workspaceId: thread.workspaceId,
      failedMessageId: failed.id,
      agent,
      diagnosis: diagnosis.length > DIAGNOSIS_MAX ? `${diagnosis.slice(0, DIAGNOSIS_MAX - 1)}…` : diagnosis,
      unit: "turn",
      sideEffects: "none-recorded",
      revision: revisionOf(failed.id, request.id)
    }
  };
}

/** The one send id a retry of this failure may use, from any device: the attempt is consumed once. */
export const retrySendId = (failedMessageId: string) => `retry:${failedMessageId}`;
