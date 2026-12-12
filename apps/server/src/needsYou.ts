/**
 * The Needs-you list for native surfaces (ADR 0048 B2/B3): the Mac Dock badge and menu bar
 * read `GET /api/needs-you` directly, so they stay right with the window closed. Same source
 * as the web sidebar: the hub's five-state status (`thread_status`), never a second rule.
 */
import type { InteractiveQuestion } from "./distill.js";
import type { ThreadStatusView } from "./threadStatusStore.js";

/**
 * A one-click answer for the menu bar (ADR 0048 B3). Luka's rule: plan approval, and a single
 * single-choice question with two or three options. Anything else only gets Open.
 */
export interface QuickChoice {
  /** `approve` for a plan, otherwise the option label. */
  id: string;
  label: string;
  recommended?: boolean;
}

/** The parts of the waiting assistant message the menu bar needs. */
export interface WaitingMessage {
  id: string;
  metadata?: Record<string, unknown> | null;
}

const MAX_QUICK_OPTIONS = 3;

function unansweredQuestions(meta: Record<string, unknown>): InteractiveQuestion[] {
  if (meta.questionAnswers) return [];
  const qs = meta.questions;
  return Array.isArray(qs) ? (qs as InteractiveQuestion[]) : [];
}

/** The one-click choices for a waiting message, or [] when it needs the app. */
export function quickChoices(message: WaitingMessage | null, opts: { repo: boolean }): QuickChoice[] {
  const meta = message?.metadata ?? null;
  if (!meta || meta.questionSupersededBy) return [];
  const questions = unansweredQuestions(meta);
  if (questions.length > 0) {
    if (questions.length !== 1) return [];
    const q = questions[0]!;
    const labels = (q.options ?? []).map((o) => o.label?.trim()).filter(Boolean);
    if (q.multiSelect || labels.length < 2 || labels.length > MAX_QUICK_OPTIONS) return [];
    if (new Set(labels).size !== labels.length) return [];
    return q.options.map((o) => ({ id: o.label.trim(), label: o.label.trim(), ...(o.recommended ? { recommended: true } : {}) }));
  }
  // "Start building" exists only for repo projects, as in the app.
  if (meta.kickoffPlan && typeof meta.kickoffPlan === "object" && opts.repo) {
    return [{ id: "approve", label: "Approve plan", recommended: true }];
  }
  return [];
}

export interface KickoffPlanLike {
  v1Summary?: string | null;
  startingStep?: string | null;
}

/** Same text as the app's "Start building" (`apps/web/src/utils/dayOne.ts` buildKickoffBuildPrompt). */
export function kickoffBuildPrompt(
  plan: KickoffPlanLike,
  answeredDecisions: ReadonlyArray<{ question: string; answer: string }> = []
): string {
  const lines: string[] = [
    plan.startingStep
      ? `Let's build the first step now: ${plan.startingStep}`
      : `Let's start building the first version${plan.v1Summary ? `: ${plan.v1Summary}` : "."}`
  ];
  if (plan.v1Summary && plan.startingStep) lines.push("", `First version goal: ${plan.v1Summary}`);
  if (answeredDecisions.length > 0) {
    lines.push("", "Decisions:", ...answeredDecisions.map((d) => `- ${d.question} -> ${d.answer}`));
  }
  lines.push("", "Make the smallest working change first, verify it, and update STATE.md as you move forward.");
  return lines.join("\n");
}

/** What the hub sends as Luka's turn for a one-click answer. */
export type MenuAnswerTurn =
  | { kind: "question"; prompt: string; answers: Record<string, string> }
  | { kind: "plan"; prompt: string };

/** Turns a menu choice into the reply turn, or null when the choice is not offered. */
export function menuAnswerTurn(message: WaitingMessage, choiceId: string, opts: { repo: boolean }): MenuAnswerTurn | null {
  const choice = quickChoices(message, opts).find((c) => c.id === choiceId);
  if (!choice) return null;
  const meta = message.metadata ?? {};
  if (choice.id === "approve" && unansweredQuestions(meta).length === 0) {
    const plan = meta.kickoffPlan as KickoffPlanLike;
    const asked = Array.isArray(meta.questions) ? (meta.questions as InteractiveQuestion[]) : [];
    const given = (meta.questionAnswers ?? {}) as Record<string, string | string[]>;
    const decisions = asked.flatMap((q) => {
      const a = given[q.id];
      const answer = Array.isArray(a) ? a.join(", ").trim() : typeof a === "string" ? a.trim() : "";
      return answer ? [{ question: q.question, answer }] : [];
    });
    return { kind: "plan", prompt: kickoffBuildPrompt(plan, decisions) };
  }
  const q = unansweredQuestions(meta)[0]!;
  // Same wording as the question card in the app.
  return { kind: "question", prompt: `My choice for "${q.question}": ${choice.label}`, answers: { [q.id]: choice.label } };
}

export interface NeedsYouItem {
  threadId: string;
  title: string;
  workspaceId: string;
  workspaceName: string;
  /** What the agent waits for. */
  wait: "question" | "plan";
  /** One line: the question, or "Plan waiting for your approval". */
  line: string;
  /** When the wait began (ISO). */
  since: string;
  /** The waiting assistant message, for a one-click answer. */
  messageId: string | null;
  /** One-click answers; empty means Open only. */
  choices: QuickChoice[];
}

export interface NeedsYouSources {
  statuses: readonly ThreadStatusView[];
  thread: (id: string) => { id: string; title: string; workspaceId: string; autoRunId?: string | null; archivedAt?: string | null } | null;
  workspaceName: (id: string) => string | undefined;
  questions: ReadonlyMap<string, string>;
  /** The thread's latest assistant message. */
  lastAssistant?: (threadId: string) => WaitingMessage | null;
  isRepo?: (workspaceId: string) => boolean;
}

/** Threads waiting on Luka, oldest wait first (the order ⌘⌥A visits them). */
export function listNeedsYou(src: NeedsYouSources): NeedsYouItem[] {
  const items: NeedsYouItem[] = [];
  for (const s of src.statuses) {
    if (s.status !== "needs-you") continue;
    const t = src.thread(s.threadId);
    if (!t || t.autoRunId || t.archivedAt) continue;
    const wait = s.reason === "plan" ? "plan" : "question";
    const question = src.questions.get(t.id);
    const message = src.lastAssistant?.(t.id) ?? null;
    items.push({
      threadId: t.id,
      title: t.title,
      workspaceId: t.workspaceId,
      workspaceName: src.workspaceName(t.workspaceId) ?? "",
      wait,
      line: wait === "plan" ? "Plan waiting for your approval" : question ? `Asks: ${question}` : "Asks you a question",
      since: s.since,
      messageId: message?.id ?? null,
      choices: quickChoices(message, { repo: src.isRepo?.(t.workspaceId) ?? false })
    });
  }
  return items.sort((a, b) => a.since.localeCompare(b.since) || a.threadId.localeCompare(b.threadId));
}
