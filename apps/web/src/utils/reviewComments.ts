/**
 * Line comments in the Changes review (ADR 0048 D4, ADR 0075 F51, iPhone audit 21):
 * - Drafted on any diff line or hunk block, kept per thread until ⌘↩ / Send to agent.
 * - Hunk-level Comment defaults to the first added line (falling back to removed only for deletions).
 * - Earlier-version comments are never silently retargeted; `matchCommentInHunks` locates shifted
 *   lines using quote + surrounding context and `resolveCommentRoute` reuses session 20's scope,
 *   rename, and protected-file matching to route back after a commit.
 */
import type { ChangesPublication } from "../types.ts";
import { ALL_SCOPES, SCOPE_LABELS, blockedRowInfo, findFileInScopes, type ChangesScope } from "./changesReview.ts";
import type { DiffHunk, DiffLine, DiffLineKind } from "./diffParse.ts";

export interface ReviewComment {
  id: string;
  fingerprint?: string;
  /** The review comparison where the comment was created (for earlier-version routing). */
  scope?: ChangesScope;
  /** Checkout identifier so comments never silently cross between worktree and main folder. */
  checkout?: string;
  path: string;
  /** The new-side line number, or the old side's for a deleted line. */
  line: number;
  /** Optional inclusive end line when commenting on a hunk/block range. */
  endLine?: number;
  side: "new" | "old";
  /** Original diff line kind when created (`add`, `del`, `ctx`). */
  lineKind?: Exclude<DiffLineKind, "note">;
  /** The diff line it was written on, with its sign, for context in the message. */
  quote: string;
  /** Neighboring same-side line texts captured at creation to relocate shifted lines accurately. */
  contextBefore?: string;
  contextAfter?: string;
  text: string;
}

export interface CommentSideBadge {
  symbol: "+" | "−" | "=";
  label: "Added" | "Removed" | "Context";
  short: "Added" | "Removed" | "Line";
}

export function commentSideBadge(
  side: ReviewComment["side"],
  lineKind?: Exclude<DiffLineKind, "note">,
  quote?: string
): CommentSideBadge {
  if (side === "old" || lineKind === "del" || quote?.startsWith("-")) {
    return { symbol: "−", label: "Removed", short: "Removed" };
  }
  if (lineKind === "add" || quote?.startsWith("+")) {
    return { symbol: "+", label: "Added", short: "Added" };
  }
  return { symbol: "=", label: "Context", short: "Line" };
}

export function commentAnchor(path: string, line: Pick<DiffLine, "kind" | "oldNo" | "newNo" | "text">) {
  const side: ReviewComment["side"] = line.kind === "del" ? "old" : "new";
  const no = (side === "old" ? line.oldNo : line.newNo) ?? 0;
  const sign = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ";
  return { key: `${path}:${side}:${no}`, path, line: no, side, quote: `${sign} ${line.text}`.trimEnd() };
}

/**
 * Default target line for a hunk-level Comment button (S15): prefer the first added line so
 * modified code comments land on the new code, falling back to removed only for pure deletions.
 */
export function defaultCommentLine(hunk: DiffHunk): DiffLine | undefined {
  return hunk.lines.find((l) => l.kind === "add") ?? hunk.lines.find((l) => l.kind === "del");
}

/**
 * Finds the corresponding line on the opposite side within the same contiguous `-.../+...` run
 * so the comment editor can let users flip between Removed and Added with one tap (F51, S15).
 */
export function pairedSideLine(hunk: DiffHunk, line: DiffLine): DiffLine | null {
  if (line.kind !== "add" && line.kind !== "del") return null;
  const idx = hunk.lines.indexOf(line);
  if (idx < 0) return null;
  let start = idx;
  while (start > 0 && (hunk.lines[start - 1]!.kind === "del" || hunk.lines[start - 1]!.kind === "add")) {
    start -= 1;
  }
  let end = idx;
  while (end + 1 < hunk.lines.length && (hunk.lines[end + 1]!.kind === "del" || hunk.lines[end + 1]!.kind === "add")) {
    end += 1;
  }
  const run = hunk.lines.slice(start, end + 1);
  const dels = run.filter((l) => l.kind === "del");
  const adds = run.filter((l) => l.kind === "add");
  if (line.kind === "del") {
    if (!adds.length) return null;
    const offset = dels.indexOf(line);
    return adds[Math.min(offset, adds.length - 1)] ?? null;
  }
  if (!dels.length) return null;
  const offset = adds.indexOf(line);
  return dels[Math.min(offset, dels.length - 1)] ?? null;
}

/** First and last line number on the target line's side for block-scope commenting. */
export function hunkLineRange(hunk: DiffHunk, side: "new" | "old"): { start: number; end: number } | null {
  const nums = hunk.lines
    .map((l) => (side === "old" ? l.oldNo : l.newNo))
    .filter((n): n is number => n !== null);
  if (!nums.length) return null;
  return { start: nums[0]!, end: nums[nums.length - 1]! };
}

const CONTEXT_MAX = 160;
const trimCtx = (text: string): string => text.trim().slice(0, CONTEXT_MAX);

/** Reads nearest non-empty neighbor line texts on the same side of the diff. */
function neighborContext(lines: readonly DiffLine[], idx: number, side: "new" | "old"): { contextBefore?: string; contextAfter?: string } {
  const sameSide = (l: DiffLine) => l.kind !== "note" && (side === "old" ? l.oldNo !== null : l.newNo !== null);
  const scan = (step: -1 | 1) => {
    for (let i = idx + step; i >= 0 && i < lines.length; i += step) {
      const cand = lines[i]!;
      if (sameSide(cand) && cand.text.trim()) return trimCtx(cand.text);
    }
    return undefined;
  };
  const contextBefore = scan(-1);
  const contextAfter = scan(1);
  return {
    ...(contextBefore ? { contextBefore } : {}),
    ...(contextAfter ? { contextAfter } : {})
  };
}

/** Captures nearest neighboring lines on the same side of the diff for shift-resilient matching. */
export function captureLineContext(hunk: DiffHunk, line: DiffLine): { contextBefore?: string; contextAfter?: string } {
  const idx = hunk.lines.indexOf(line);
  if (idx < 0) return {};
  return neighborContext(hunk.lines, idx, line.kind === "del" ? "old" : "new");
}

function stripQuotePrefix(quote: string): string {
  if (/^[+-− ] /.test(quote)) return quote.slice(2);
  if (quote.startsWith("+") || quote.startsWith("-") || quote.startsWith("−") || quote.startsWith(" ")) {
    return quote.slice(1);
  }
  return quote;
}

interface CommentMatchCandidate {
  hunk: DiffHunk;
  line: DiffLine;
  lineNo: number;
  side: "new" | "old";
}

export type CommentMatchResult =
  | {
      status: "matched";
      confidence: "exact" | "context" | "unique";
      hunk: DiffHunk;
      line: DiffLine;
      lineNo: number;
      side: "new" | "old";
      note?: string;
    }
  | {
      status: "ambiguous";
      candidates: CommentMatchCandidate[];
    }
  | {
      status: "missing";
    };

/**
 * Locates an earlier-version comment inside a freshly loaded diff without mutating the comment.
 * Duplicate identical lines are disambiguated using captured surrounding context; when context
 * cannot distinguish them, returns `ambiguous` instead of silently guessing a wrong line.
 */
export function matchCommentInHunks(comment: ReviewComment, hunks: readonly DiffHunk[]): CommentMatchResult {
  const targetExact = stripQuotePrefix(comment.quote).trimEnd();
  const targetTrim = targetExact.trim();
  if (!targetTrim && !comment.contextBefore && !comment.contextAfter) return { status: "missing" };

  const gather = (allowOppositeSide: boolean, ignoreIndent: boolean) => {
    const hits: Array<CommentMatchCandidate & { score: number; beforeOk: boolean; afterOk: boolean; dist: number; sideFlipped: boolean }> = [];
    for (const hunk of hunks) {
      for (let i = 0; i < hunk.lines.length; i += 1) {
        const line = hunk.lines[i]!;
        if (line.kind === "note") continue;
        const matchedText = ignoreIndent ? line.text.trim() === targetTrim : line.text.trimEnd() === targetExact;
        if (!matchedText) continue;
        const side: "new" | "old" = line.kind === "del" ? "old" : "new";
        const sideFlipped = side !== comment.side;
        if (sideFlipped && !allowOppositeSide) continue;
        const lineNo = (side === "old" ? line.oldNo : line.newNo) ?? 0;
        const { contextBefore: before = "", contextAfter: after = "" } = neighborContext(hunk.lines, i, side);
        const beforeOk = Boolean(comment.contextBefore && before === comment.contextBefore);
        const afterOk = Boolean(comment.contextAfter && after === comment.contextAfter);
        const score = (beforeOk ? 4 : 0) + (afterOk ? 4 : 0) + (comment.lineKind && line.kind === comment.lineKind ? 1 : 0);
        hits.push({ hunk, line, lineNo, side, score, beforeOk, afterOk, dist: Math.abs(lineNo - comment.line), sideFlipped });
      }
    }
    return hits;
  };

  let hits = gather(false, false);
  if (!hits.length) hits = gather(false, true);
  if (!hits.length) {
    // After commit or revert, a removed or added line may appear on the opposite side.
    hits = gather(true, false);
    if (!hits.length) hits = gather(true, true);
  }
  if (!hits.length) return { status: "missing" };

  const toMatched = (hit: (typeof hits)[number]): CommentMatchResult => ({
    status: "matched",
    confidence: hit.beforeOk && hit.afterOk ? "exact" : hit.beforeOk || hit.afterOk ? "context" : "unique",
    hunk: hit.hunk,
    line: hit.line,
    lineNo: hit.lineNo,
    side: hit.side,
    ...(hit.sideFlipped ? { note: `Moved from ${comment.side === "old" ? "removed" : "added"} side` } : {})
  });

  if (hits.length === 1) return toMatched(hits[0]!);

  const maxScore = Math.max(...hits.map((h) => h.score));
  const best = hits.filter((h) => h.score === maxScore);
  if (best.length === 1 && maxScore >= 4) return toMatched(best[0]!);

  return {
    status: "ambiguous",
    candidates: hits
      .sort((a, b) => a.lineNo - b.lineNo)
      .map(({ hunk, line, lineNo, side }) => ({ hunk, line, lineNo, side }))
  };
}

/** Explicit user-confirmed re-anchor: preserves id and text and moves to the chosen line. */
export function reanchorComment(
  comment: ReviewComment,
  file: { path: string; fingerprint: string; scope?: ChangesScope; checkout?: string },
  hunk: DiffHunk,
  line: DiffLine
): ReviewComment {
  const anchor = commentAnchor(file.path, line);
  const ctx = captureLineContext(hunk, line);
  return {
    id: comment.id,
    fingerprint: file.fingerprint,
    ...(file.scope ? { scope: file.scope } : {}),
    ...(file.checkout ? { checkout: file.checkout } : {}),
    path: anchor.path,
    line: anchor.line,
    side: anchor.side,
    ...(line.kind !== "note" ? { lineKind: line.kind } : {}),
    quote: anchor.quote,
    ...ctx,
    text: comment.text
  };
}

export type CommentRoute =
  | {
      kind: "open";
      scope: ChangesScope;
      path: string;
      renamedFrom: string | null;
      label: string;
    }
  | {
      kind: "blocked";
      scope: ChangesScope;
      path: string;
      renamedFrom: string | null;
      label: "Protected" | "Too large";
      reason: string;
    }
  | {
      kind: "other-folder";
      reason: string;
    }
  | {
      kind: "absent";
      reason: string;
    };

/**
 * Resolves where an earlier-version comment can be reopened (for example, from Uncommitted to
 * This thread after a commit). Reuses session 20's `findFileInScopes` exact/rename matching and
 * refuses to bypass protected files or silently cross into a different checkout.
 */
export function resolveCommentRoute(
  comment: ReviewComment,
  changes: ChangesPublication | null,
  currentScope: ChangesScope,
  main: boolean,
  currentCheckout?: string | null
): CommentRoute {
  if (comment.checkout && currentCheckout && comment.checkout !== currentCheckout) {
    return {
      kind: "other-folder",
      reason: main
        ? "Written in this thread's folder. Switch back to open it."
        : "Written in another folder. Switch folders to open it."
    };
  }
  if (!changes) return { kind: "absent", reason: "Loading current changes…" };

  const ordered: ChangesScope[] = [];
  const push = (s: ChangesScope | undefined) => {
    if (s && !ordered.includes(s)) ordered.push(s);
  };
  push(comment.scope);
  push(currentScope);
  for (const s of ALL_SCOPES) push(s);

  const found = findFileInScopes(comment.path, changes, ordered);
  if (!found) {
    if (comment.scope === "uncommitted" && changes.uncommitted?.files.length === 0 && !changes.branch) {
      return {
        kind: "open",
        scope: "branch",
        path: comment.path,
        renamedFrom: null,
        label: "Check Branch"
      };
    }
    return { kind: "absent", reason: "Not in current changes" };
  }
  const blocked = blockedRowInfo(found.row);
  if (blocked) {
    return {
      kind: "blocked",
      scope: found.scope,
      path: found.row.path,
      renamedFrom: found.renamedFrom,
      ...blocked
    };
  }
  const scopeName = SCOPE_LABELS[found.scope];
  return {
    kind: "open",
    scope: found.scope,
    path: found.row.path,
    renamedFrom: found.renamedFrom,
    label: found.renamedFrom ? `Open renamed file in ${scopeName}` : `Open in ${scopeName}`
  };
}

/** The one message the agent gets: every comment, in file and line order, with its line. */
export function formatReviewComments(
  comments: readonly ReviewComment[],
  options?: { earlierIds?: ReadonlySet<string> }
): string {
  const earlierIds = options?.earlierIds;
  const sorted = [...comments].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  const parts = sorted.map((c, i) => {
    const isRange = typeof c.endLine === "number" && c.endLine !== c.line;
    const range = isRange ? `${c.line}-${c.endLine}` : `${c.line}`;
    const tags: string[] = [];
    if (c.side === "old") tags.push(isRange ? "removed lines" : "removed line");
    if (earlierIds?.has(c.id)) {
      tags.push(c.scope ? `earlier version, from ${SCOPE_LABELS[c.scope]}` : "earlier version");
    }
    const suffix = tags.length ? ` (${tags.join("; ")})` : "";
    const where = `${c.path}:${range}${suffix}`;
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
