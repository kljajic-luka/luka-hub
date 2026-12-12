/**
 * Line comments in the Changes review (ADR 0048 D4, report 5.4): drafted on any diff line, kept
 * per thread until Luka presses ⌘↩, then sent to the agent as one message.
 */
import type { DiffLine } from "./diffParse.ts";

export interface ReviewComment {
  id: string;
  fingerprint?: string;
  path: string;
  /** The new-side line number, or the old side's for a deleted line. */
  line: number;
  side: "new" | "old";
  /** The diff line it was written on, with its sign, for context in the message. */
  quote: string;
  text: string;
}

export function commentAnchor(path: string, line: Pick<DiffLine, "kind" | "oldNo" | "newNo" | "text">) {
  const side: ReviewComment["side"] = line.kind === "del" ? "old" : "new";
  const no = (side === "old" ? line.oldNo : line.newNo) ?? 0;
  const sign = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ";
  return { key: `${path}:${side}:${no}`, path, line: no, side, quote: `${sign} ${line.text}`.trimEnd() };
}

/** The one message the agent gets: every comment, in file and line order, with its line. */
export function formatReviewComments(comments: readonly ReviewComment[]): string {
  const sorted = [...comments].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  const parts = sorted.map((c, i) => {
    const where = `${c.path}:${c.line}${c.side === "old" ? " (removed line)" : ""}`;
    const body = c.text.trim().split("\n").map((l) => `   ${l}`).join("\n");
    return `${i + 1}. ${where}\n   > ${c.quote}\n${body}`;
  });
  const n = sorted.length;
  return `Review comments on the diff (${n} ${n === 1 ? "comment" : "comments"}). Address each one, then reply with what you changed.\n\n${parts.join("\n\n")}`;
}

const KEY = "luka_hub_review_comments:";

export function readDraftComments(threadId: string | null | undefined): ReviewComment[] {
  if (!threadId) return [];
  try {
    const raw = localStorage.getItem(`${KEY}${threadId}`);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as ReviewComment[]) : [];
  } catch {
    return [];
  }
}

export function writeDraftComments(threadId: string | null | undefined, comments: readonly ReviewComment[]): void {
  if (!threadId) return;
  try {
    if (comments.length) localStorage.setItem(`${KEY}${threadId}`, JSON.stringify(comments));
    else localStorage.removeItem(`${KEY}${threadId}`);
  } catch {
    // Ignore storage errors in restricted contexts
  }
}
