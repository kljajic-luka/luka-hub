export type UnseenUpdateKind = "review" | "stopped";

export interface UnseenUpdateView {
  kind: UnseenUpdateKind;
  headline: string;
}

const HEADLINE_MAX = 140;

function oneLine(text: string): string {
  const withoutFences = text.replace(/```[\s\S]*?```/g, " ");
  const collapsed = withoutFences
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (collapsed.length <= HEADLINE_MAX) return collapsed;
  return `${collapsed.slice(0, HEADLINE_MAX - 1).trimEnd()}…`;
}

function hasUnansweredQuestions(metadata: Record<string, unknown> | null): boolean {
  const questions = metadata?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return false;
  return metadata?.questionAnswers == null && !metadata?.questionSupersededBy;
}

function summaryText(metadata: Record<string, unknown> | null): string {
  const summary = metadata?.runSummary;
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) return "";
  const text = (summary as { summary?: unknown }).summary;
  return typeof text === "string" ? oneLine(text) : "";
}

/**
 * One line for Home when the latest assistant turn finished after the user last opened the thread.
 * Unanswered questions are omitted: Home already lists those as "Needs reply".
 */
export function describeUnseenUpdate(input: {
  content: string;
  metadata: Record<string, unknown> | null;
}): UnseenUpdateView | null {
  const metadata = input.metadata;
  if (hasUnansweredQuestions(metadata)) return null;

  const error = typeof metadata?.error === "string" ? oneLine(metadata.error) : "";
  if (error) return { kind: "stopped", headline: error };
  if (metadata?.interrupted === true) {
    return { kind: "stopped", headline: oneLine(input.content) || "Interrupted before it finished" };
  }
  if (metadata?.cancelled === true) {
    return { kind: "stopped", headline: "Stopped before it finished" };
  }

  const headline = summaryText(metadata) || oneLine(input.content) || "Finished";
  return { kind: "review", headline };
}
