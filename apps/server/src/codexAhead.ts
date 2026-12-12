import { isAccountAgent } from "./accounts.js";

/**
 * When the hub starts a thread's next Codex child ahead of time (ADR 0057, agents plan slice
 * b2). Pure: the server calls it when a thread opens and after each turn.
 *
 * - The thread is on Codex: its next turn runs there.
 * - The last reply holds an open question card on another engine: the card's Send menu lists
 *   Codex ("Send and continue on Codex"), the same rule the page uses to show the menu.
 *
 * Auto-run and archived threads never get one.
 */
export interface CodexAheadThread {
  activeAgent: string;
  autoRunId?: string | null;
  archivedAt?: string | null;
}

export interface CodexAheadMessage {
  role: string;
  metadata?: Record<string, unknown> | null;
}

export function wantsCodexAhead(thread: CodexAheadThread, messages: readonly CodexAheadMessage[]): boolean {
  if (thread.autoRunId || thread.archivedAt) return false;
  if (thread.activeAgent === "codex") return true;
  if (!isAccountAgent(thread.activeAgent)) return false;
  const last = [...messages].reverse().find((m) => m.role === "assistant");
  return hasOpenQuestionCard(last?.metadata);
}

function hasOpenQuestionCard(meta: Record<string, unknown> | null | undefined): boolean {
  if (!meta || !Array.isArray(meta.questions) || meta.questions.length === 0) return false;
  if (meta.questionSupersededBy) return false;
  const answers = meta.questionAnswers;
  return !(answers && typeof answers === "object" && Object.keys(answers).length > 0);
}
