import type { AgentEvent, AttachmentDraftSelection, FileChangeSummary } from "@luka-ai-hub/core";
import type { QuotaJob, QuotaJobState, QuotaWindowRow } from "../quotaClock.js";

/**
 * The out-of-usage card (agents plan, slice d; ADR 0057 decision 4). A turn that ended on a
 * subscription limit keeps what it had already done, so the request can be carried on by
 * another engine now, or by the same engine after the reset, without doing a step twice.
 */

const NAMES: Record<string, string> = { claude: "Claude", antigravity: "Antigravity", codex: "Codex" };
export const engineName = (agent: string) => NAMES[agent] ?? agent;

const MAX_FILES = 30;
const MAX_COMMANDS = 20;
const MAX_COMMAND_CHARS = 300;

/** What a stopped turn had already done: the files it left changed and the commands it ran. */
export interface InterruptedWork {
  files: string[];
  /** How many more files changed than `files` lists. */
  moreFiles: number;
  commands: Array<{ command: string; exitCode: number | null }>;
  /** How many commands ran before the ones listed. */
  earlierCommands: number;
}

export function interruptedWork(
  events: readonly AgentEvent[] | undefined,
  files: readonly FileChangeSummary[] | undefined
): InterruptedWork | null {
  const paths = [...new Set((files ?? []).map((file) => file.path))];
  const ran = (events ?? []).flatMap((event) =>
    event.type === "tool" && event.toolCommand?.trim()
      ? [{
          command: event.toolCommand.trim().replace(/\s+/g, " ").slice(0, MAX_COMMAND_CHARS),
          exitCode: event.toolExitCode ?? (event.toolStatus === "error" ? 1 : null)
        }]
      : []
  );
  if (!paths.length && !ran.length) return null;
  return {
    files: paths.slice(0, MAX_FILES),
    moreFiles: Math.max(0, paths.length - MAX_FILES),
    // The newest commands say the most about where the turn stopped.
    commands: ran.slice(-MAX_COMMANDS),
    earlierCommands: Math.max(0, ran.length - MAX_COMMANDS)
  };
}

/** Reads back what `interruptedWork` stored on a message; anything else is no evidence. */
export function readInterruptedWork(value: unknown): InterruptedWork | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<InterruptedWork>;
  if (!Array.isArray(raw.files) || !Array.isArray(raw.commands)) return null;
  return {
    files: raw.files.filter((file): file is string => typeof file === "string"),
    moreFiles: Number(raw.moreFiles) || 0,
    commands: raw.commands.filter((entry) => typeof entry?.command === "string")
      .map((entry) => ({ command: entry.command, exitCode: typeof entry.exitCode === "number" ? entry.exitCode : null })),
    earlierCommands: Number(raw.earlierCommands) || 0
  };
}

/**
 * The request as it is sent again. It always carries the original request whole and what the
 * stopped turn had already done, so it reads the same to an engine that gets a brief, an
 * engine that resumes its session and Luka in the thread.
 */
export function resumePrompt(input: {
  request: string;
  /** The engine that ran out. */
  from: string;
  /** The engine that carries on; the same one after a reset. */
  to: string;
  work: InterruptedWork | null;
}): string {
  const from = engineName(input.from);
  const same = input.from === input.to;
  const lead = same
    ? `The usage limit stopped your last turn before this request was finished. The limit has reset. Carry on with the request.`
    : `${from} ran out of usage before it finished this request. Carry on with it.`;
  const lines = [
    lead,
    "First check what is already done. Do not repeat a finished step, and do not run a command again that already ran, unless the request asks for it twice."
  ];
  const work = input.work;
  if (work?.files.length) {
    lines.push("", "Files the stopped turn left changed:",
      ...work.files.map((file) => `- ${file}`),
      ...(work.moreFiles ? [`- and ${work.moreFiles} more (see Git)`] : []));
  }
  if (work?.commands.length) {
    lines.push("", "Commands the stopped turn already ran, in order:",
      ...(work.earlierCommands ? [`- ${work.earlierCommands} earlier ${work.earlierCommands === 1 ? "command" : "commands"} not listed`] : []),
      ...work.commands.map((entry) => `- \`${entry.command}\`${entry.exitCode === null ? "" : ` (exit ${entry.exitCode})`}`));
  }
  if (!work) lines.push("", "The hub saw no file change and no command from the stopped turn.");
  lines.push("", "The request:", originalRequest(input.request));
  return lines.join("\n");
}

/** A request he sent as files alone. */
export const FILES_ONLY_REQUEST = "The attached files. They were sent without words.";

const REQUEST_MARK = "\n\nThe request:\n";

/**
 * The request Luka wrote. A request that was already sent again once (a second limit, on the
 * next engine) is unwrapped, so the hub's own lines are never nested inside themselves.
 */
export function originalRequest(text: string): string {
  const trimmed = text.trim();
  const at = trimmed.indexOf(REQUEST_MARK);
  const wrapped = at > 0 && /^(?:The usage limit stopped your last turn|\S+ ran out of usage) before /.test(trimmed);
  return wrapped ? trimmed.slice(at + REQUEST_MARK.length).trim() : trimmed;
}

export interface WallReading {
  window: QuotaWindowRow["window"];
  /** The pool the window belongs to; null when the clock holds no reading for it. */
  pool: string | null;
  /** When the window reopens (ms); null when nothing says. */
  resetAt: number | null;
  /** False when the time comes from an older reading or only from the error's own words. */
  confirmed: boolean;
  /** The reset has passed, so the same engine can be asked again now. */
  passed: boolean;
}

/**
 * Which window stopped the turn and when it reopens. The clock's reading counts as confirmed
 * only when it was taken during the failed turn or later; an older one, or a time read from
 * the error text, is shown as unconfirmed.
 */
export function wallReading(input: {
  /** The clock's rows for the engine's account, across its pools. */
  rows: readonly QuotaWindowRow[];
  errorText: string;
  /** The reset the error text itself named, if any (ISO). */
  cooldownUntil?: string | null;
  /** When the failed turn started (ms). */
  turnStartedAt: number;
  now: number;
}): WallReading {
  const { rows, now } = input;
  const fresh = (row: QuotaWindowRow) => row.observedAt >= input.turnStartedAt - 60_000;
  // A used-up window from this turn's own reading, or an older one that has not reopened yet.
  // With several used up, the request can only run after the latest reset.
  const stopped = rows
    .filter((row) => row.usedFraction >= 1 && (fresh(row) || row.resetsAt === null || row.resetsAt > now))
    .sort((a, b) => (b.resetsAt ?? 0) - (a.resetsAt ?? 0))[0];
  const window = stopped?.window ?? (/week/i.test(input.errorText) ? "week" : "5h");
  // No reading shows a used-up window: the fullest one of the kind the error names is the best guess.
  const row = stopped ?? rows.filter((candidate) => candidate.window === window).sort((a, b) => b.usedFraction - a.usedFraction)[0];
  const pool = row?.pool ?? null;
  if (row?.resetsAt && row.confidence === "reported" && (row.resetsAt > now || fresh(row))) {
    return { window, pool, resetAt: row.resetsAt, confirmed: Boolean(stopped) && fresh(row), passed: row.resetsAt <= now };
  }
  const named = input.cooldownUntil ? Date.parse(input.cooldownUntil) : NaN;
  if (Number.isFinite(named)) return { window, pool, resetAt: named, confirmed: false, passed: named <= now };
  return { window, pool, resetAt: null, confirmed: false, passed: false };
}

/** A waiting request as the card shows it. */
export interface ResetWaitView {
  id: string;
  state: QuotaJobState;
  /** When the hub sends it (ms). */
  dueAt: number;
  /** One plain sentence about how it ended; null while it waits. */
  result: string | null;
}

export const resetWaitView = (job: QuotaJob): ResetWaitView => ({ id: job.id, state: job.state, dueAt: job.dueAt, result: job.result });

/** What a `resume_request` job keeps. The prompt is fixed when Luka clicks, not at the reset. */
export interface ResumeRequestPayload {
  threadId: string;
  /** The failed reply the card sits on. */
  messageId: string;
  agent: string;
  prompt: string;
  /** The files of the request, in order (ADR 0064). Held by `scheduled_retry` references. */
  attachmentIds?: string[];
  /** The pages he picked of each of them, in the same order. */
  selections?: Array<AttachmentDraftSelection | null>;
  /** Explicit consent keys (`picsec:v1:...`) for masked pictures bound to this engine. */
  pictureSecretApprovals?: string[];
}

export function readResumePayload(value: unknown): ResumeRequestPayload | null {
  const raw = value as Partial<ResumeRequestPayload> | null;
  return raw && typeof raw.threadId === "string" && typeof raw.messageId === "string" &&
    typeof raw.agent === "string" && typeof raw.prompt === "string" &&
    (raw.attachmentIds === undefined || Array.isArray(raw.attachmentIds)) &&
    (raw.selections === undefined || Array.isArray(raw.selections)) &&
    (raw.pictureSecretApprovals === undefined || Array.isArray(raw.pictureSecretApprovals))
    ? (raw as ResumeRequestPayload)
    : null;
}

/** Why a waiting request is not sent at the reset, as the card says it; null when it may go. */
export function resumeRefusal(input: {
  threadExists: boolean;
  /** The failed reply is still the last thing in the thread. */
  stillLast: boolean;
  busy: boolean;
  guard: { ok: true } | { ok: false; text: string };
}): string | null {
  if (!input.threadExists) return "The thread no longer exists, so this was not sent.";
  if (!input.stillLast) return "The thread moved on before the reset, so this was not sent.";
  if (input.busy) return "The thread was busy at the reset, so this was not sent.";
  if (!input.guard.ok) return `${input.guard.text} This was not sent.`;
  return null;
}
