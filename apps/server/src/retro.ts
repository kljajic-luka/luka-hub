import type { AgentActivityItem, AgentAdapter, LayeredContextStore } from "@luka-ai-hub/core";
import { isThirdParty, textForAutomatedWrite, userSpeakerLabel } from "@luka-ai-hub/core";
import type { AccountsService } from "./accounts.js";
import { resolveFlashNarratorModel, type BtwModelCatalog } from "./btw.js";
import { CaptureHttpError, extractJsonObject } from "./capture.js";
import type {
  HubDatabase,
  MessageRecord,
  ReviewItemRecord,
  SessionRetroRecord,
  SessionRetroTrigger,
  ThreadRecord,
  WorkspaceRecord
} from "./db.js";
import { formatCheckSurfaces, matchCheckSurface, scanCheckSurfaces, type CheckSurface } from "./checkSurfaces.js";
import { listWorkspaceLessons } from "./distill.js";
import { findingLabel } from "./autoRun/findings.js";
import { buildLessonProvenance, redactCasesForGeneration, type BlindedEvalCase } from "./autoRun/lessonGovernance.js";
import { NO_CHANGE_REASON } from "./autoRun/ledger.js";
import { isReversedOutcome, type FindingOutcomeRecord } from "./autoRun/outcomes.js";
import { extractRunChecks } from "./narrator.js";
import { formatAgentsRuleLine, formatLessonLine, todayIsoDate, type LessonLine } from "./workspaceMap.js";

/**
 * Session retro (ADR 0025): when a session ends, a cheap cascade looks back at it and
 * proposes only playbook-grade practices. Free friction gate → Gemini Hydrogen triage →
 * Claude Sonnet (medium) writer, gated on Claude capacity. Proposals land in the review
 * queue; nothing is written to a repo without Luka's approval.
 */

export type FrictionKind = "correction" | "tool_error" | "repeat_failure" | "check_failed" | "run_error";

export interface FrictionSignal {
  /** Short id the models cite as a receipt, e.g. "s3". */
  id: string;
  kind: FrictionKind;
  messageId: string;
  summary: string;
}

export type LessonForm = "lesson" | "agents-rule";

export type RetroReceipt = { id: string; kind: FrictionKind | "message"; messageId: string; summary: string };

/** The ladder of ADR 0072: make the mistake impossible, else catch it, else write it down. */
export type ProposalRung = "design" | "check" | "prose";
export const CHECK_KINDS = ["hook", "lint", "test", "type", "preflight", "ci", "xctest", "git-hook"] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];

export interface ProposedCheck {
  kind: CheckKind;
  /** As the writer named it; it matched a scanned surface. */
  surface: string;
  /** The scanned surface it matched. */
  surfaceKind: CheckSurface["kind"];
  surfacePath: string;
  rule: string;
  /** What the agent reads when the check fires: the fix, not a ban. */
  message: string;
  plantedBug: { input: string; expect: string };
}

export interface RetroProposal {
  /** What went wrong, one line. */
  mistake: string;
  receipts: RetroReceipt[];
  rung: ProposalRung;
  check: ProposedCheck | null;
  design: { change: string } | null;
  whyNotDesign: string;
  whyNotCheck: string;
  /** Set when the writer asked for a stronger rung the parser could not keep. */
  demotedFrom: ProposalRung | null;
  /** The lesson line: the prose rung itself, or the "A lesson line instead" fallback. */
  lesson: { trigger: string; rule: string; why: string; form: LessonForm };
  /** An existing lesson line this check or design replaces (ADR 0025 decision 6). */
  replaces: string | null;
}

export const RETRO_MAX_LESSONS = 3;
export const RETRO_MAX_SIGNALS = 12;
/** Sonnet writes only while at least this share of Claude's 5h window is left. */
export const RETRO_MIN_CLAUDE_LEFT = 0.3;
export const RETRO_WRITER_MODEL = { model: "sonnet", effort: "medium" as const, label: "Sonnet 5.5 · medium" };

const CORRECTION_START =
  /^(no\b|nope\b|wrong\b|not (quite|that|what)\b|that'?s (not|wrong)\b|don'?t\b|do not\b|stop\b|undo\b|revert\b|actually\b|instead\b|wait\b|why did you\b|you (forgot|missed|broke|didn'?t)\b|i (said|told|asked|meant)\b|again\b|still\b)/i;
const CORRECTION_ANYWHERE =
  /\b(you forgot|you missed|you broke|i told you|i already (said|told|asked)|not what i (asked|meant|wanted)|that broke|still (doesn'?t|does not|isn'?t|not) work|still (broken|failing)|doesn'?t work|didn'?t work|please don'?t|stop doing|wrong file|wrong branch)\b/i;
const QUOTA_NOISE = /quota|rate.?limit|429|usage limit|exhausted|aborted|cancel/i;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function activityOf(message: MessageRecord): AgentActivityItem[] {
  const raw = message.metadata?.activity;
  return Array.isArray(raw) ? (raw as AgentActivityItem[]) : [];
}

/** True when a user message reads as Luka correcting the agent. */
export function isCorrection(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return CORRECTION_START.test(trimmed) || CORRECTION_ANYWHERE.test(trimmed);
}

/**
 * Deterministic, zero-quota friction extraction over a session's stored messages:
 * corrections, failed tool steps (folded into repeat failures when the same step fails
 * more than once), failed checks and run errors. Capped at {@link RETRO_MAX_SIGNALS}.
 */
export function extractFrictionSignals(messages: MessageRecord[]): FrictionSignal[] {
  const raw: Array<Omit<FrictionSignal, "id">> = [];
  const toolFailures = new Map<string, { messageId: string; count: number; summary: string }>();
  let sawAssistant = false;

  for (const m of messages) {
    if (m.role === "user") {
      // A paste is not Luka correcting anyone (ADR 0042 decision 12, `source_trust`).
      if (sawAssistant && !isThirdParty(m.provenance) && isCorrection(m.content)) {
        raw.push({ kind: "correction", messageId: m.id, summary: `Luka: "${clip(m.content, 180)}"` });
      }
      continue;
    }
    if (m.role !== "assistant") continue;
    sawAssistant = true;

    const error = typeof m.metadata?.error === "string" ? m.metadata.error : "";
    if (error && !QUOTA_NOISE.test(error)) {
      raw.push({ kind: "run_error", messageId: m.id, summary: `Run failed: ${clip(error, 160)}` });
    }

    const activity = activityOf(m);
    for (const item of activity) {
      if (item.kind !== "tool" || item.status !== "error") continue;
      const key = clip(item.title, 80).toLowerCase();
      const preview = item.outputPreview ? ` → ${clip(item.outputPreview, 120)}` : "";
      const prior = toolFailures.get(key);
      if (prior) {
        prior.count += 1;
      } else {
        toolFailures.set(key, { messageId: m.id, count: 1, summary: `${clip(item.title, 100)}${preview}` });
      }
    }
    for (const check of extractRunChecks(activity)) {
      if (check.status === "failed") {
        raw.push({ kind: "check_failed", messageId: m.id, summary: `${check.label} failed` });
      }
    }
  }

  for (const failure of toolFailures.values()) {
    raw.push(
      failure.count > 1
        ? { kind: "repeat_failure", messageId: failure.messageId, summary: `Failed ${failure.count}×: ${failure.summary}` }
        : { kind: "tool_error", messageId: failure.messageId, summary: `Tool failed: ${failure.summary}` }
    );
  }

  // Corrections and repeat failures carry the most signal; keep them when capping.
  const weight: Record<FrictionKind, number> = {
    correction: 0,
    repeat_failure: 1,
    check_failed: 2,
    run_error: 3,
    tool_error: 4
  };
  const order = new Map(messages.map((m, i) => [m.id, i]));
  return raw
    .sort((a, b) => weight[a.kind] - weight[b.kind] || (order.get(a.messageId) ?? 0) - (order.get(b.messageId) ?? 0))
    .slice(0, RETRO_MAX_SIGNALS)
    .sort((a, b) => (order.get(a.messageId) ?? 0) - (order.get(b.messageId) ?? 0))
    .map((s, i) => ({ id: `s${i + 1}`, ...s }));
}

/**
 * The free gate before any model runs. A session is worth a look when it had friction, or
 * was long enough that a working practice may have emerged.
 */
export function retroGate(messages: MessageRecord[], signals: FrictionSignal[]): { pass: boolean; reason: string } {
  const userTurns = messages.filter((m) => m.role === "user").length;
  if (userTurns < 2) return { pass: false, reason: "Too short to learn from (fewer than two requests)." };
  if (signals.length > 0) return { pass: true, reason: `${signals.length} friction signal(s).` };
  if (userTurns >= 4) return { pass: true, reason: `Long session (${userTurns} requests) with no friction.` };
  return { pass: false, reason: "Short session with no friction." };
}

function transcriptOf(messages: MessageRecord[], maxPer: number): string {
  return messages
    .map((m, i) => {
      const who = m.role === "user" ? userSpeakerLabel(m.provenance) : m.role === "assistant" ? `agent/${m.agent ?? "?"}` : "system";
      const files = Array.isArray(m.metadata?.changedFiles) ? ` (changed ${m.metadata.changedFiles.length} files)` : "";
      const text = m.role === "user" ? textForAutomatedWrite(m.content, m.provenance) : m.content;
      return `[m${i + 1}] ${who}${files}: ${clip(text, maxPer)}`;
    })
    .join("\n");
}

function signalsText(signals: FrictionSignal[], messages: MessageRecord[]): string {
  if (signals.length === 0) return "(none)";
  const idx = new Map(messages.map((m, i) => [m.id, i + 1]));
  return signals.map((s) => `- ${s.id} [${s.kind}, at m${idx.get(s.messageId) ?? "?"}]: ${s.summary}`).join("\n");
}

const PLAYBOOK_BAR = [
  "The bar is high. Every worktree is a small AI-native company; propose only practices that would go in its team playbook.",
  "A lesson must pass both tests: (1) a senior engineer at a top AI-native startup would add it to the team playbook; (2) it changes what an agent does in a FUTURE session of this project.",
  "Reject: task-specific trivia, one-off facts, generic advice (\"write tests\", \"be careful\"), and anything already covered by the existing lessons."
].join("\n");

export function buildTriagePrompt(opts: {
  workspaceName: string;
  messages: MessageRecord[];
  signals: FrictionSignal[];
}): string {
  return [
    `You triage a finished coding-agent session in workspace "${opts.workspaceName}". Decide whether it holds a lesson worth writing up.`,
    PLAYBOOK_BAR,
    "Most sessions do NOT qualify. Say yes only when the session shows a reusable practice: a correction that will recur, a repeated failure with a clear fix, or a workflow that clearly worked better.",
    'Return ONLY JSON: {"worthIt": true|false, "reason": "one short sentence", "focus": ["s1"]}',
    "",
    "Friction signals:",
    signalsText(opts.signals, opts.messages),
    "",
    "Session (condensed):",
    transcriptOf(opts.messages.slice(-24), 260)
  ].join("\n");
}

/** One worked example per rung, in the shape the writer returns (ADR 0072 slice 2). */
const PROPOSAL_EXAMPLE = {
  proposals: [
    {
      mistake: "Reset the branch onto a moved main; the next commit reverted another PR",
      receipts: ["s4", "s7"],
      rung: "check",
      check: {
        kind: "hook",
        surface: ".claude/settings.json + ops/hooks/bashGuard.mjs",
        rule: "deny `git reset --soft` onto main",
        message: "Reset to the branch's own base: git reset --soft $(git merge-base HEAD origin/main), then merge main as its own step.",
        plantedBug: { input: "git reset --soft origin/main", expect: "denied, message names merge-base" }
      },
      whyNotDesign: "The hub cannot stop git commands it does not run.",
      lesson: { trigger: "When squashing a branch", rule: "Reset to git merge-base HEAD origin/main, never onto main", why: "s4: the squash reverted PR 212.", form: "lesson" }
    }
  ]
};

export function buildWriterPrompt(opts: {
  workspaceName: string;
  isRepo: boolean;
  messages: MessageRecord[];
  signals: FrictionSignal[];
  triageReason?: string;
  existingLessons: Array<{ mistake: string; rule: string }>;
  blindedCases?: BlindedEvalCase[];
  /** The project's check surfaces from {@link scanCheckSurfaces}; a check must name one. */
  surfaces?: readonly CheckSurface[];
  today: string;
}): string {
  const existing =
    opts.existingLessons.length > 0
      ? opts.existingLessons.slice(0, 30).map((l) => `- ${l.mistake} → ${l.rule}`).join("\n")
      : "(none)";
  const blinded =
    opts.blindedCases && opts.blindedCases.length > 0
      ? opts.blindedCases.slice(0, 6).map((c) => `- [${c.journey}] ${c.title} (${c.symptom})`).join("\n")
      : "";
  const forms = opts.isRepo
    ? '"lesson" (a line in the repo\'s LESSONS.md, for situational know-how) or "agents-rule" (a standing rule in AGENTS.md that every agent reads at session start; use it only for rules that apply to almost every session)'
    : '"lesson"';
  return [
    `You write the retro for a finished coding-agent session in workspace "${opts.workspaceName}".`,
    PLAYBOOK_BAR,
    `Propose at most ${RETRO_MAX_LESSONS} mistakes worth preventing. Zero is the normal result; return {"proposals": []} when nothing clears the bar.`,
    "",
    "For each mistake, climb down this ladder and stop at the first rung you can defend (ADR 0072):",
    '1. "design": a change to the product or tooling that makes the mistake impossible. It becomes a kickoff for a later session, not built now.',
    '2. "check": a deterministic check (hook, lint rule, type, test, preflight step, CI step, XCTest) that catches the mistake. It MUST live on one of the project\'s existing check surfaces listed below; never a new tool. Its message names the root-cause fix, not a ban. It needs a planted bug: an input that is the mistake, and what the check does with it.',
    '3. "prose": a lesson line, only when neither a design change nor a check fits.',
    "Hooks run only in Claude Code; prefer lint, tests, preflight or CI when both fit, so every engine is covered.",
    "",
    "Each proposal:",
    '- "mistake": what went wrong, one line (under 120 characters)',
    '- "receipts": the ids it is based on: friction signal ids ("s2") or message ids ("m7"); at least one',
    '- "rung": "design", "check" or "prose"',
    '- "check" (rung check only): {"kind": one of ' + CHECK_KINDS.map((k) => `"${k}"`).join(", ") + ', "surface": the path of an existing surface from the list, "rule": what it detects, "message": the exact text the agent sees when it fires, "plantedBug": {"input": "", "expect": ""}}',
    '- "design" (rung design only): {"change": the design change in one or two sentences}',
    '- "whyNotDesign": required for a check: why the design cannot make this impossible',
    '- "whyNotCheck": required for prose: why no deterministic check on the surfaces below can catch it',
    `- "lesson": always, the lesson line to use if Luka picks a line instead: {"trigger": starts with "When" (under 100 characters), "rule": imperative and specific to this project (under 200 characters), "why": one sentence of evidence, "form": ${forms}}`,
    '- "replaces": optional, the exact text of an existing lesson below that this check or design makes unnecessary',
    "Return ONLY JSON in this shape:",
    JSON.stringify(PROPOSAL_EXAMPLE),
    opts.triageReason ? `\nTriage note: ${opts.triageReason}` : "",
    "",
    "Check surfaces this project already has:",
    formatCheckSurfaces(opts.surfaces ?? []),
    "",
    "Existing lessons (do not repeat):",
    existing,
    ...(blinded ? ["", "Historical friction patterns (blinded context; do not rely on unstated verdicts):", blinded] : []),
    "",
    "Friction signals:",
    signalsText(opts.signals, opts.messages),
    "",
    "Session:",
    transcriptOf(opts.messages, 1200)
  ].join("\n");
}

function asText(v: unknown): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function lessonKey(trigger: string, rule: string): string {
  return `${trigger.toLowerCase()}\u0000${rule.toLowerCase()}`;
}

function parseReceipts(raw: unknown, signals: FrictionSignal[], messages: MessageRecord[]): RetroReceipt[] {
  const bySignal = new Map(signals.map((s) => [s.id, s]));
  const receipts: RetroReceipt[] = [];
  for (const rawId of Array.isArray(raw) ? raw : []) {
    const id = asText(rawId).toLowerCase();
    const signal = bySignal.get(id);
    // A signal and its message are one receipt; the signal's summary says more.
    const dupe = receipts.findIndex((r) => r.messageId === (signal?.messageId ?? messages[Number(/^m(\d+)$/.exec(id)?.[1]) - 1]?.id));
    if (dupe !== -1) {
      if (signal && receipts[dupe]!.kind === "message") receipts[dupe] = { id, kind: signal.kind, messageId: signal.messageId, summary: signal.summary };
      continue;
    }
    if (signal) {
      receipts.push({ id, kind: signal.kind, messageId: signal.messageId, summary: signal.summary });
      continue;
    }
    const m = /^m(\d+)$/.exec(id);
    const message = m ? messages[Number(m[1]) - 1] : undefined;
    if (message) {
      receipts.push({
        id,
        kind: "message",
        messageId: message.id,
        summary: `${message.role === "user" ? "Luka" : "Agent"}: "${clip(message.content, 120)}"`
      });
    }
  }
  return receipts;
}

/** The check, if every field is there and its surface is one the project has; else why not. */
function parseCheck(raw: unknown, surfaces: readonly CheckSurface[]): { check: ProposedCheck } | { reason: string } {
  const obj = asRecord(raw);
  if (!obj) return { reason: "The writer named no check." };
  const kind = asText(obj.kind) as CheckKind;
  const surface = asText(obj.surface);
  const rule = asText(obj.rule);
  const message = asText(obj.message);
  const bug = asRecord(obj.plantedBug);
  const input = asText(bug?.input);
  const expect = asText(bug?.expect);
  if (!CHECK_KINDS.includes(kind)) return { reason: `"${clip(String(obj.kind ?? ""), 30)}" is not a check kind.` };
  if (!rule || !message || !input || !expect) return { reason: "The check lacked its rule, message or planted bug." };
  const matched = matchCheckSurface(surface, surfaces);
  if (!matched) return { reason: `"${clip(surface, 80)}" is not a check surface this project has.` };
  return {
    check: { kind, surface, surfaceKind: matched.kind, surfacePath: matched.path, rule, message, plantedBug: { input, expect } }
  };
}

/**
 * Parses the writer's proposals (ADR 0072). A proposal needs receipts and a lesson line. A check
 * keeps its rung only with a real surface, a message, a planted bug and a reason it is not a design
 * change; otherwise it drops to prose with the reason. Prose needs the writer's reason no check fits.
 * Duplicates of existing lessons are dropped; at most {@link RETRO_MAX_LESSONS}.
 */
export function parseRetroProposals(
  parsed: Record<string, unknown> | null,
  opts: {
    signals: FrictionSignal[];
    messages: MessageRecord[];
    existingLessons: Array<{ mistake: string; rule: string }>;
    isRepo: boolean;
    surfaces: readonly CheckSurface[];
  }
): RetroProposal[] {
  const list = parsed && Array.isArray(parsed.proposals) ? parsed.proposals : [];
  const seen = new Set(opts.existingLessons.map((l) => lessonKey(asText(l.mistake), asText(l.rule))));
  const existingTexts = new Map(
    opts.existingLessons.flatMap((l) => [asText(l.rule), asText(l.mistake)]).filter(Boolean).map((t) => [t.toLowerCase(), t])
  );
  const out: RetroProposal[] = [];
  for (const entry of list) {
    if (out.length >= RETRO_MAX_LESSONS) break;
    const obj = asRecord(entry);
    if (!obj) continue;
    const lessonObj = asRecord(obj.lesson) ?? {};
    const trigger = asText(lessonObj.trigger).replace(/→/g, "->");
    const rule = asText(lessonObj.rule).replace(/→/g, "->");
    if (!trigger || !rule) continue;
    const key = lessonKey(trigger, rule);
    if (seen.has(key)) continue;
    const receipts = parseReceipts(obj.receipts, opts.signals, opts.messages);
    if (receipts.length === 0) continue; // No receipt, no proposal.

    const asked: ProposalRung = obj.rung === "design" || obj.rung === "check" ? obj.rung : "prose";
    let rung: ProposalRung = asked;
    let check: ProposedCheck | null = null;
    let design: RetroProposal["design"] = null;
    let whyNotCheck = asText(obj.whyNotCheck);
    const whyNotDesign = asText(obj.whyNotDesign);
    if (asked === "design") {
      const change = asText(asRecord(obj.design)?.change);
      if (change) design = { change };
      else {
        rung = "prose";
        whyNotCheck = "The design change was not described.";
      }
    } else if (asked === "check") {
      const parsedCheck = parseCheck(obj.check, opts.surfaces);
      if ("check" in parsedCheck && whyNotDesign) check = parsedCheck.check;
      else {
        rung = "prose";
        whyNotCheck = "reason" in parsedCheck ? parsedCheck.reason : "The writer did not say why a design change cannot prevent it.";
      }
    } else if (!whyNotCheck) {
      continue; // Prose has to argue why no check fits.
    }

    seen.add(key);
    const replaces = existingTexts.get(asText(obj.replaces).toLowerCase()) ?? null;
    out.push({
      mistake: asText(obj.mistake) || trigger,
      receipts,
      rung,
      check,
      design,
      whyNotDesign: rung === "check" ? whyNotDesign : "",
      whyNotCheck: rung === "prose" ? whyNotCheck : "",
      demotedFrom: rung === asked ? null : asked,
      lesson: {
        trigger,
        rule,
        why: asText(lessonObj.why) || asText(obj.why),
        form: opts.isRepo && lessonObj.form === "agents-rule" ? "agents-rule" : "lesson"
      },
      replaces: rung === "prose" ? null : replaces
    });
  }
  return out;
}

export interface RunSessionRetroOptions {
  db: HubDatabase;
  store: LayeredContextStore;
  workspace: WorkspaceRecord;
  thread: ThreadRecord;
  adapterMap: Map<string, AgentAdapter>;
  accounts?: AccountsService;
  trigger: SessionRetroTrigger;
  now?: Date;
  timeoutMs?: number;
  logWarn?: (msg: string) => void;
}

export interface SessionRetroResult {
  retro: SessionRetroRecord;
  items: ReviewItemRecord[];
}

/** Messages after the last retro that finished (done or skipped) on this thread. */
export function messagesSinceLastRetro(db: HubDatabase, threadId: string): MessageRecord[] {
  const messages = db.listMessages(threadId);
  const last = db
    .listSessionRetros({ threadId })
    .find((r) => (r.status === "done" || r.status === "skipped") && r.lastMessageId);
  if (!last) return messages;
  const idx = messages.findIndex((m) => m.id === last.lastMessageId);
  return idx === -1 ? messages : messages.slice(idx + 1);
}

async function withTimeout<T>(
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error("timed out")), ms);
  try {
    return await fn(ac.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function triageSession(opts: RunSessionRetroOptions & {
  messages: MessageRecord[];
  signals: FrictionSignal[];
}): Promise<{ worthIt: boolean; reason: string; source: "hydrogen" | "rules"; model?: string }> {
  const rules = () => {
    const corrections = opts.signals.filter((s) => s.kind === "correction").length;
    const worthIt = corrections > 0 || opts.signals.some((s) => s.kind === "repeat_failure") || opts.signals.length >= 3;
    return {
      worthIt,
      reason: worthIt ? "Corrections or repeat failures in the session." : "No strong friction; triage model unavailable.",
      source: "rules" as const
    };
  };

  const adapter = opts.adapterMap.get("antigravity");
  if (!adapter || adapter.stub || opts.accounts?.guardHubTurn("antigravity", "retro").ok === false) return rules();
  try {
    if (!(await adapter.available())) return rules();
    const catalog: BtwModelCatalog | undefined = opts.accounts
      ? await opts.accounts.modelCatalog("antigravity").catch(() => undefined)
      : undefined;
    const flash = resolveFlashNarratorModel(catalog);
    const res = await withTimeout(opts.timeoutMs ?? 60_000, (signal) =>
      adapter.send({
        prompt: buildTriagePrompt({
          workspaceName: opts.workspace.name,
          messages: opts.messages,
          signals: opts.signals
        }),
        cwd: opts.workspace.path,
        executionMode: "ask",
        workspaceName: opts.workspace.name,
        sideQuestion: true,
        signal,
        ...(flash.model ? { model: flash.model } : {}),
        ...(flash.effort ? { effort: flash.effort } : {})
      })
    );
    opts.db.recordAgentUsage({
      agent: "antigravity",
      workspaceId: opts.workspace.id,
      threadId: opts.thread.id,
      model: flash.model ?? null,
      kind: "retro_triage",
      response: res
    });
    const parsed = !res.error ? extractJsonObject(res.text) : null;
    if (!parsed || typeof parsed.worthIt !== "boolean") return rules();
    return {
      worthIt: parsed.worthIt,
      reason: asText(parsed.reason) || (parsed.worthIt ? "Worth a retro." : "Nothing playbook-grade."),
      source: "hydrogen",
      ...(flash.model ? { model: flash.model } : {})
    };
  } catch (err) {
    opts.logWarn?.(`[retro] triage fell back to rules: ${err instanceof Error ? err.message : String(err)}`);
    return rules();
  }
}

const inflight = new Set<string>();

/**
 * Runs one session retro on the messages since the last finished retro, and records the
 * attempt. Never throws for model failures: they end as an `error` retro.
 */
export async function runSessionRetro(opts: RunSessionRetroOptions): Promise<SessionRetroResult> {
  const { db, thread, workspace } = opts;
  if (thread.autoRunId) {
    throw new CaptureHttpError(409, "Autonomous run threads are managed separately; retros do not run on them.");
  }
  if (inflight.has(thread.id)) {
    throw new CaptureHttpError(409, "A retro is already running for this thread.");
  }
  inflight.add(thread.id);
  try {
    const messages = messagesSinceLastRetro(db, thread.id);
    const lastMessageId = messages.at(-1)?.id ?? null;
    const base = { threadId: thread.id, workspaceId: workspace.id, trigger: opts.trigger, lastMessageId };
    const record = (input: Omit<Parameters<HubDatabase["addSessionRetro"]>[0], keyof typeof base>) =>
      db.addSessionRetro({ ...base, ...input });

    if (messages.length === 0) {
      const latest = db.latestSessionRetro(thread.id);
      if (latest) return { retro: latest, items: [] };
      return { retro: record({ status: "skipped", reason: "No messages yet." }), items: [] };
    }

    if (workspace.kind === "repo" && !thread.worktreePath) {
      return {
        retro: record({ status: "skipped", reason: "Ask-only thread: nothing shipped in a worktree, so there is nowhere to commit a lesson." }),
        items: []
      };
    }

    const signals = extractFrictionSignals(messages);
    for (const s of signals) {
      db.recordLearningSignal({
        workspaceId: workspace.id,
        kind: "friction",
        signature: `${s.kind}:${clip(s.summary, 60)}`
      });
    }
    const gate = retroGate(messages, signals);
    if (!gate.pass) {
      return { retro: record({ status: "skipped", reason: gate.reason, signals }), items: [] };
    }

    const triage = await triageSession({ ...opts, messages, signals });
    if (!triage.worthIt) {
      return { retro: record({ status: "skipped", reason: triage.reason, signals, triage }), items: [] };
    }

    const capacity = opts.accounts?.claudeFiveHourLeft(opts.now);
    if (capacity && capacity.left < RETRO_MIN_CLAUDE_LEFT) {
      return {
        retro: record({
          status: "waiting_capacity",
          reason: `Claude has ${Math.round(capacity.left * 100)}% of its 5-hour window left; the retro waits so it never takes quota from real work.`,
          signals,
          triage,
          retryAfter: capacity.resetsAt
        }),
        items: []
      };
    }

    const verdict = opts.accounts?.guardHubTurn("claude", "retro", opts.now);
    if (verdict && !verdict.ok) {
      return {
        retro: record({
          status: "waiting_capacity",
          reason: `${verdict.text} The retro waits.`,
          signals,
          triage,
          // Without a time the next sweep would pay for the triage again.
          retryAfter: verdict.retryAt ?? new Date((opts.now ?? new Date()).getTime() + 3_600_000).toISOString()
        }),
        items: []
      };
    }

    const writer = opts.adapterMap.get("claude");
    if (!writer || writer.stub || !(await writer.available().catch(() => false))) {
      return {
        retro: record({ status: "error", reason: "Claude Code is not available to write the retro.", signals, triage }),
        items: []
      };
    }

    const today = todayIsoDate(opts.now);
    const isRepo = workspace.kind === "repo";
    const existingLessons = await listWorkspaceLessons(opts.store, workspace).catch(() => []);
    // Candidate generation receives only blinded structural context (no verdicts or control expectations).
    const blindedCases = redactCasesForGeneration(db.lessonGovernance.collectFrozenCases(workspace.id)).slice(-6);
    const window = messages.slice(-30);
    // Zero quota: the places a check can live that this project already has (ADR 0072).
    const surfaces = isRepo ? await scanCheckSurfaces(workspace.path).catch(() => []) : [];
    const res = await withTimeout(opts.timeoutMs ?? 180_000, (signal) =>
      writer.send({
        prompt: buildWriterPrompt({
          workspaceName: workspace.name,
          isRepo,
          messages: window,
          signals,
          triageReason: triage.reason,
          existingLessons,
          blindedCases,
          surfaces,
          today
        }),
        cwd: workspace.path,
        executionMode: "ask",
        workspaceName: workspace.name,
        sideQuestion: true,
        signal,
        model: RETRO_WRITER_MODEL.model,
        effort: RETRO_WRITER_MODEL.effort
      })
    ).catch((err: unknown) => ({ text: "", usage: undefined, error: err instanceof Error ? err.message : String(err) }));
    if ("usage" in res && res.usage) {
      db.recordAgentUsage({
        agent: "claude",
        workspaceId: workspace.id,
        threadId: thread.id,
        model: RETRO_WRITER_MODEL.model,
        kind: "retro_write",
        response: res
      });
    }

    if (res.error) {
      return {
        retro: record({ status: "error", reason: `Writer failed: ${clip(res.error, 200)}`, signals, triage }),
        items: []
      };
    }

    const proposals = parseRetroProposals(extractJsonObject(res.text), {
      signals,
      messages: window,
      existingLessons,
      isRepo,
      surfaces
    });

    const retro = record({
      status: "done",
      reason: proposals.length === 0 ? "Nothing cleared the playbook bar." : null,
      signals,
      triage,
      lessonCount: proposals.length
    });

    const items = proposals.map((p) => {
      const d = p.lesson;
      const lesson: LessonLine = { date: today, mistake: d.trigger, rule: d.rule };
      const provenance = buildLessonProvenance({
        source: "retro",
        retroKey: `retro:${retro.id}:${d.trigger.slice(0, 40)}`,
        scope: "global",
        trigger: d.trigger,
        rule: d.rule,
        form: d.form
      });
      const evaluation = db.lessonGovernance.evaluateCandidate({
        workspaceId: workspace.id,
        trigger: d.trigger,
        rule: d.rule,
        form: d.form,
        provenance,
        now: opts.now
      });
      return db.addReviewItem({
        workspaceId: workspace.id,
        threadId: thread.id,
        kind: "lesson",
        origin: "distill",
        // A check or design card leads with the mistake; a lesson card with its situation.
        title: p.rung === "prose" ? d.trigger : p.mistake,
        payload: {
          source: "retro",
          retroId: retro.id,
          ...lesson,
          why: d.why,
          form: d.form,
          receipts: p.receipts,
          provenance,
          evaluation,
          scope: provenance.scope,
          lessonKey: provenance.lessonKey,
          line: d.form === "agents-rule" ? formatAgentsRuleLine(lesson) : formatLessonLine(lesson),
          rung: p.rung,
          whatWentWrong: p.mistake,
          check: p.check,
          design: p.design,
          whyNotDesign: p.whyNotDesign || null,
          whyNotCheck: p.whyNotCheck || null,
          demotedFrom: p.demotedFrom,
          replaces: p.replaces
        },
        proposedBy: `retro · ${RETRO_WRITER_MODEL.label}`
      });
    });

    return { retro, items };
  } finally {
    inflight.delete(thread.id);
  }
}

/** Whether the idle scheduler should start a retro for this thread now. */
export function isRetroDue(opts: {
  db: HubDatabase;
  thread: ThreadRecord;
  hasActiveRun: boolean;
  now: Date;
  idleMs: number;
  maxAgeMs: number;
}): boolean {
  if (opts.thread.autoRunId || opts.hasActiveRun || inflight.has(opts.thread.id)) return false;
  // Cheap pre-filter before touching messages: if the thread updated within idleMs, wait; if older than maxAgeMs + 1h, skip.
  const threadAgeMs = opts.now.getTime() - Date.parse(opts.thread.updatedAt);
  if (Number.isFinite(threadAgeMs) && threadAgeMs < opts.idleMs * 0.5) return false;
  const stats = opts.db.getThreadMessageStats(opts.thread.id);
  if (!stats.lastMessageId || stats.lastRole !== "assistant" || !stats.lastCreatedAt) return false;
  const age = opts.now.getTime() - Date.parse(stats.lastCreatedAt);
  if (!(age >= opts.idleMs) || age > opts.maxAgeMs) return false;

  const latest = opts.db.latestSessionRetro(opts.thread.id);
  if (!latest) return true;
  if (latest.status === "waiting_capacity") {
    return !latest.retryAfter || Date.parse(latest.retryAfter) <= opts.now.getTime();
  }
  // error, done or skipped: only when new messages arrived since.
  return latest.lastMessageId !== stats.lastMessageId;
}

/**
 * Idle scheduler: every `intervalMs`, starts at most one retro for a thread that went quiet
 * `idleMs` after a finished run (or whose capacity wait has passed). Returns a stop function.
 */
export function startRetroScheduler(opts: {
  db: HubDatabase;
  hasActiveRun: (threadId: string) => boolean;
  run: (thread: ThreadRecord) => Promise<unknown>;
  intervalMs?: number;
  idleMs?: number;
  maxAgeMs?: number;
  logWarn?: (msg: string) => void;
}): () => void {
  const intervalMs = opts.intervalMs ?? 5 * 60_000;
  const idleMs = opts.idleMs ?? 20 * 60_000;
  const maxAgeMs = opts.maxAgeMs ?? 24 * 60 * 60_000;
  let busy = false;
  const backoffUntil = new Map<string, number>();
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = new Date();
      const nowMs = now.getTime();
      const due = opts.db
        .listThreads()
        .find((thread) => {
          if (thread.autoRunId) return false;
          const retryAt = backoffUntil.get(thread.id);
          if (retryAt && retryAt > nowMs) return false;
          return isRetroDue({ db: opts.db, thread, hasActiveRun: opts.hasActiveRun(thread.id), now, idleMs, maxAgeMs });
        });
      if (due) {
        try {
          await opts.run(due);
        } catch (err) {
          backoffUntil.set(due.id, Date.now() + 60 * 60_000);
          opts.logWarn?.(`[retro] scheduled retro skipped for ${due.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } catch (err) {
      opts.logWarn?.(`[retro] scheduler tick failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

// ---- Auto-run outcome retro link (ADR 0032 slice 5, report R11) ----

export interface AutoRunRetroCandidate {
  key: string;
  findingId: number;
  runId: string;
  journey: string;
  regressionFixtureRef: string;
  trigger: string;
  rule: string;
  why: string;
  kind: "revert" | "repeat_hold" | "journey_hold";
  receiptSummary: string;
}

function holdRuleFor(outcomes: readonly FindingOutcomeRecord[], journey: string): string {
  const breach = outcomes.find((o) => o.breachStage);
  if (breach?.breachStage) {
    return `Narrow the fixer pack or split ${journey} work before retrying (hit ${breach.breachStage} ${breach.breachLimit ?? "budget"} ceiling).`;
  }
  if (outcomes.some((o) => /size|lines|files/i.test(o.holdReason ?? ""))) {
    return `Keep ${journey} fixes scoped to one invariant under 300 production lines before committing.`;
  }
  return `Add a deterministic reproduction fixture or clarify the ${journey} invariant before re-queueing.`;
}

/**
 * Inspects a finding's joined run history (plus cross-finding holds on the same journey)
 * and builds a candidate retro item for Luka when a change was reverted/disliked or hit
 * repeated holds/failures/breaches. Never edits rules or prompts automatically.
 */
export function detectAutoRunRetroCandidate(opts: {
  findingId: number;
  journey: string;
  title: string;
  findingOutcomes: readonly FindingOutcomeRecord[];
  allOutcomes?: readonly FindingOutcomeRecord[];
  runId?: string;
}): AutoRunRetroCandidate | null {
  const label = findingLabel(opts.findingId);
  const outcomes = opts.findingOutcomes;
  const target = (opts.runId ? outcomes.find((o) => o.runId === opts.runId) : outcomes[0]) ?? outcomes[0];
  if (!target) return null;

  const reversed = outcomes.find((o) => isReversedOutcome(o));
  if (reversed) {
    const what =
      reversed.revertStatus === "merged"
        ? `reverted (${reversed.revertCommit?.slice(0, 7) ?? reversed.revertPrUrl ?? "revert PR"})`
        : reversed.partialReversal
          ? "marked as a partial reversal"
          : "marked undo / dislike";
    const reason = reversed.reversalReason || reversed.verdictReason;
    return {
      key: `finding:${opts.findingId}:revert:${reversed.runId}`,
      findingId: opts.findingId,
      runId: reversed.runId,
      journey: opts.journey,
      regressionFixtureRef: `outcome:${reversed.runId}`,
      kind: "revert",
      trigger: clip(`When fixing ${label} on ${opts.journey}`, 95),
      rule: clip(
        reason
          ? `Verify ${opts.journey} against the user scenario and add a regression check before auto-merging (${reason})`
          : `Add a frozen regression check on ${opts.journey} covering why ${label} was reverted before auto-merging`,
        195
      ),
      why: clip(
        `Merged run ${reversed.runId} (${reversed.mergeCommit?.slice(0, 7) ?? reversed.prUrl ?? "PR"}) for ${label} ("${opts.title}") was ${what}${reason ? `: ${reason}` : "."}`,
        280
      ),
      receiptSummary: `${label} ${what} (${reversed.runId})`
    };
  }

  const isNoChangeOutcome = (o: FindingOutcomeRecord) => o.status === "held" && o.holdReason === NO_CHANGE_REASON && !o.breachStage && !o.prUrl;
  const failedOrHeld = outcomes.filter((o) => !isNoChangeOutcome(o) && (o.status === "held" || o.status === "failed" || Boolean(o.breachStage)));
  if (failedOrHeld.length >= 2) {
    const reasons = [...new Set(failedOrHeld.map((o) => o.breachWhy || o.holdReason || o.status).filter(Boolean))].slice(0, 2);
    return {
      key: `finding:${opts.findingId}:repeat-hold:${failedOrHeld.length}`,
      findingId: opts.findingId,
      runId: target.runId,
      journey: opts.journey,
      regressionFixtureRef: `outcome:${target.runId}`,
      kind: "repeat_hold",
      trigger: clip(`When ${label} on ${opts.journey} hits repeated holds or failures`, 95),
      rule: clip(holdRuleFor(failedOrHeld, opts.journey), 195),
      why: clip(
        `${failedOrHeld.length} auto-run attempts for ${label} held or failed${reasons.length ? `: ${reasons.join("; ")}` : "."}`,
        280
      ),
      receiptSummary: `${failedOrHeld.length}x held/failed on ${label}`
    };
  }

  const journeyHolds = (opts.allOutcomes ?? []).filter(
    (o) => !isNoChangeOutcome(o) && o.journey === opts.journey && (o.status === "held" || o.status === "failed" || Boolean(o.breachStage))
  );
  const distinctHeldFindings = new Set(journeyHolds.map((o) => o.findingId));
  if (distinctHeldFindings.size >= 2 && !isNoChangeOutcome(target) && (target.status === "held" || target.status === "failed" || Boolean(target.breachStage))) {
    return {
      key: `journey:${opts.journey}:repeat-hold:${distinctHeldFindings.size}`,
      findingId: opts.findingId,
      runId: target.runId,
      journey: opts.journey,
      regressionFixtureRef: `outcome:${target.runId}`,
      kind: "journey_hold",
      trigger: clip(`When auto-runs repeatedly hold on ${opts.journey}`, 95),
      rule: clip(holdRuleFor(journeyHolds, opts.journey), 195),
      why: clip(
        `${distinctHeldFindings.size} distinct findings on ${opts.journey} held or failed across ${journeyHolds.length} runs.`,
        280
      ),
      receiptSummary: `${distinctHeldFindings.size} findings held on ${opts.journey}`
    };
  }

  return null;
}

/**
 * Surfaces an auto-run outcome candidate into the existing review queue (`review_items`)
 * for Luka to Accept, Edit, or Drop. Idempotent by `autoRunKey`; never modifies repo files.
 */
export function queueAutoRunOutcomeRetro(opts: {
  db: HubDatabase;
  workspaceId: string;
  candidate: AutoRunRetroCandidate;
  now?: Date;
}): ReviewItemRecord | null {
  const existing = opts.db.listReviewItems({ workspaceId: opts.workspaceId, status: "all" });
  const duplicate = existing.some((item) => {
    if (item.payload?.autoRunKey === opts.candidate.key) return true;
    // Do not spam another pending hold card while an earlier repeat-hold or journey-hold item is still pending.
    if (item.status !== "pending") return false;
    if (opts.candidate.kind === "repeat_hold" && item.payload?.findingId === opts.candidate.findingId && item.payload?.retroKind === "repeat_hold") {
      return true;
    }
    if (opts.candidate.kind === "journey_hold" && item.payload?.retroKind === "journey_hold" && item.payload?.scope === opts.candidate.journey) {
      return true;
    }
    return false;
  });
  if (duplicate) return null;

  const today = todayIsoDate(opts.now);
  const thread = opts.db.getThreadByAutoRunId(opts.candidate.runId);
  const messages = thread ? opts.db.listMessages(thread.id) : [];
  const receiptMsg = [...messages].reverse().find((m) => (m.metadata as { autoRun?: { kind?: string } } | null)?.autoRun?.kind === "receipt") ?? messages.at(-1);
  const lesson: LessonLine = { date: today, mistake: opts.candidate.trigger, rule: opts.candidate.rule };
  const provenance = buildLessonProvenance({
    source: "auto-run-outcomes",
    findingId: opts.candidate.findingId,
    runId: opts.candidate.runId,
    retroKey: opts.candidate.key,
    regressionFixtureRef: opts.candidate.regressionFixtureRef,
    scope: opts.candidate.journey,
    trigger: opts.candidate.trigger,
    rule: opts.candidate.rule,
    form: "lesson",
    createdAt: (opts.now ?? new Date()).toISOString()
  });
  const evaluation = opts.db.lessonGovernance.evaluateCandidate({
    workspaceId: opts.workspaceId,
    trigger: opts.candidate.trigger,
    rule: opts.candidate.rule,
    form: "lesson",
    provenance,
    now: opts.now
  });

  const item = opts.db.addReviewItem({
    workspaceId: opts.workspaceId,
    threadId: thread?.id ?? null,
    kind: "lesson",
    origin: "distill",
    title: opts.candidate.trigger,
    payload: {
      source: "retro",
      autoRunOutcome: true,
      autoRunKey: opts.candidate.key,
      retroKind: opts.candidate.kind,
      findingId: opts.candidate.findingId,
      findingLabel: findingLabel(opts.candidate.findingId),
      runId: opts.candidate.runId,
      regressionFixtureRef: opts.candidate.regressionFixtureRef,
      scope: provenance.scope,
      lessonKey: provenance.lessonKey,
      provenance,
      evaluation,
      ...lesson,
      why: opts.candidate.why,
      form: "lesson",
      receipts: [
        {
          id: "o1",
          kind: opts.candidate.kind === "revert" ? "run_error" : "repeat_failure",
          messageId: receiptMsg?.id ?? "",
          summary: opts.candidate.receiptSummary
        }
      ],
      line: formatLessonLine(lesson)
    },
    proposedBy: "retro · auto-run outcomes"
  });

  opts.db.outcomes.setRetroCandidate(opts.candidate.runId, item.id);
  opts.db.recordLearningSignal({
    workspaceId: opts.workspaceId,
    kind: "friction",
    signature: `autorun:${opts.candidate.key}`.slice(0, 120)
  });
  return item;
}

/** Evaluates a finding's joined outcomes and surfaces a retro candidate if warranted. */
export function syncAutoRunOutcomeToRetro(opts: {
  db: HubDatabase;
  workspaceId: string;
  findingId: number;
  runId?: string;
  now?: Date;
}): ReviewItemRecord | null {
  const finding = opts.db.findings.get(opts.findingId);
  if (!finding) return null;
  const findingOutcomes = opts.db.outcomes.forFinding(opts.findingId);
  if (findingOutcomes.length === 0) return null;
  const latestTarget = (opts.runId ? findingOutcomes.find((o) => o.runId === opts.runId) : findingOutcomes[0]) ?? findingOutcomes[0];
  if (latestTarget) {
    const reversed = isReversedOutcome(latestTarget);
    const held = latestTarget.status === "held" || latestTarget.status === "failed" || Boolean(latestTarget.breachStage);
    if (reversed || held || latestTarget.verdict === "kept_noticed") {
      opts.db.lessonGovernance.recordOutcomeFeedback({
        workspaceId: opts.workspaceId,
        runId: latestTarget.runId,
        journey: finding.journey,
        reversed,
        held,
        reason: latestTarget.reversalReason || latestTarget.verdictReason || latestTarget.holdReason || undefined,
        now: opts.now
      });
    }
  }
  const allOutcomes = opts.db.outcomes.list(200);
  const candidate = detectAutoRunRetroCandidate({
    findingId: finding.id,
    journey: finding.journey,
    title: finding.title,
    findingOutcomes,
    allOutcomes,
    runId: opts.runId
  });
  if (!candidate) return null;
  return queueAutoRunOutcomeRetro({
    db: opts.db,
    workspaceId: opts.workspaceId,
    candidate,
    now: opts.now
  });
}
