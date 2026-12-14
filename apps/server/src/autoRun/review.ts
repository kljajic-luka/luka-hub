import crypto from "node:crypto";
import type { ProofReceipt } from "./proof.js";
import type { QuotaReading } from "./quota.js";

/**
 * The fail-closed pre-merge review (ADR 0032, report R7). The runner splits the whole diff
 * into per-file chunks and builds the manifest; a file counts as covered only when the
 * runner delivered its chunk and the reviewer lists it, never because the model echoed a
 * path. The verdict is strict JSON. Anything but a clean approval of the whole diff
 * (an error, a timeout, bad JSON, missing coverage, inconclusive, no reviewer) does not
 * approve: the PR stays open for Luka. A block goes back to the run as a repair turn.
 */

export interface ReviewChunk {
  path: string;
  /** sha256 of the chunk text, as delivered. */
  hash: string;
  lines: number;
  text: string;
}

export interface ReviewFinding {
  path: string;
  hunk: string;
  consequence: string;
  evidence: string;
}

export interface ReviewVerdict {
  verdict: "approve" | "block" | "inconclusive";
  coveredFiles: string[];
  findings: ReviewFinding[];
  missing: string[];
  counterexampleChecked: string;
}

export interface ReviewerUsage {
  input: number;
  output: number;
  cacheRead?: number;
  durationMs?: number;
}

/** What the transport (Claude, or a fake in tests) answered. */
export interface ReviewerReply {
  text?: string;
  error?: string;
  timedOut?: boolean;
  /** Why it could not run at all: no adapter, quota too low, not signed in. */
  unavailable?: string;
  /** It could not run because the reviewer's plan is used up; `until` is when it comes back, if known. */
  limit?: { until?: string };
  usage?: ReviewerUsage;
  claudeQuota?: { before?: QuotaReading; after?: QuotaReading };
}

export type Reviewer = (req: { id: string; worktree: string; prompt: string; model?: string }) => Promise<ReviewerReply>;

/** Bound to the exact base, head and diff it approved. */
export interface ReviewApproval {
  base: string;
  head: string;
  /** sha256 over the delivered chunk hashes, in order. */
  manifestHash: string;
  coveredFiles: string[];
  counterexampleChecked: string;
  at: string;
}

export type ReviewOutcome =
  | { status: "approved"; approval: ReviewApproval; usage?: ReviewerUsage; claudeQuota?: { before?: QuotaReading; after?: QuotaReading } }
  | { status: "blocked"; findings: ReviewFinding[]; counterexampleChecked: string; usage?: ReviewerUsage; claudeQuota?: { before?: QuotaReading; after?: QuotaReading } }
  | { status: "not-run"; reason: string; usage?: ReviewerUsage; claudeQuota?: { before?: QuotaReading; after?: QuotaReading } };

/** The whole prompt, diff included, must fit this (about 60k tokens): over it, no approval. */
export const REVIEW_MAX_CHARS = 240_000;

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** `git diff` output → one chunk per file, in order. Text before the first file is dropped. */
export function splitDiff(diff: string): ReviewChunk[] {
  const chunks: ReviewChunk[] = [];
  const starts = [...diff.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)];
  starts.forEach((m, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index : diff.length;
    const text = diff.slice(m.index, end).replace(/\n+$/, "\n");
    chunks.push({ path: m[2], hash: sha256(text), lines: text.split("\n").length - 1, text });
  });
  return chunks;
}

export function manifestHash(chunks: readonly Pick<ReviewChunk, "hash">[]): string {
  return sha256(chunks.map((c) => c.hash).join("\n"));
}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

function exactKeys(o: Record<string, unknown>, keys: readonly string[]): string | null {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) return `unknown property ${extra.join(", ")}`;
  const missing = keys.filter((k) => !(k in o));
  if (missing.length) return `missing ${missing.join(", ")}`;
  return null;
}

/** Strict: the whole answer is one JSON object of exactly this shape, nothing around it. */
export function parseReviewVerdict(text: string): { verdict?: ReviewVerdict; error?: string } {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return { error: "the answer is not a bare JSON object" };
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return { error: "the answer is not valid JSON" };
  }
  if (!isObject(raw)) return { error: "the answer is not a JSON object" };
  const bad = exactKeys(raw, ["verdict", "coveredFiles", "findings", "missing", "counterexampleChecked"]);
  if (bad) return { error: bad };
  if (raw.verdict !== "approve" && raw.verdict !== "block" && raw.verdict !== "inconclusive") return { error: "verdict is not approve, block or inconclusive" };
  if (!isStrings(raw.coveredFiles)) return { error: "coveredFiles is not a list of paths" };
  if (!isStrings(raw.missing)) return { error: "missing is not a list of paths" };
  if (typeof raw.counterexampleChecked !== "string") return { error: "counterexampleChecked is not a string" };
  if (!Array.isArray(raw.findings)) return { error: "findings is not a list" };
  const findings: ReviewFinding[] = [];
  for (const f of raw.findings) {
    if (!isObject(f)) return { error: "a finding is not an object" };
    const wrong = exactKeys(f, ["path", "hunk", "consequence", "evidence"]);
    if (wrong) return { error: `a finding has ${wrong}` };
    if (![f.path, f.hunk, f.consequence, f.evidence].every((v) => typeof v === "string" && v.trim())) return { error: "a finding has an empty field" };
    findings.push({ path: f.path as string, hunk: f.hunk as string, consequence: f.consequence as string, evidence: f.evidence as string });
  }
  return { verdict: { verdict: raw.verdict, coveredFiles: raw.coveredFiles, findings, missing: raw.missing, counterexampleChecked: raw.counterexampleChecked } };
}

export interface ReviewInput {
  /** Who wrote the change, for the prompt (default Gemini). */
  author?: string;
  /** The Claude model that reviews it (default Sonnet). */
  reviewModel?: string;
  id: string;
  worktree: string;
  title: string;
  /** The PR body the agent wrote (its claim of the problem). */
  body: string;
  base: string;
  head: string;
  diff: string;
  receipt: ProofReceipt;
  /** The red test files as the red commit holds them. */
  redTests: { path: string; content: string }[];
}

export function buildReviewPrompt(input: Omit<ReviewInput, "diff" | "id" | "worktree">, chunks: readonly ReviewChunk[]): string {
  const r = input.receipt;
  const fence = (s: string) => {
    const ticks = "`".repeat(Math.max(3, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    return [ticks, s.replace(/\n$/, ""), ticks].join("\n");
  };
  return [
    `You are the independent pre-merge reviewer for an autonomous change to Luka Hub, written by another model (${input.author ?? "Gemini"}). It merges into main only if you approve. You can read the repository in your working directory; do not edit anything.`,
    "",
    `Change: "${input.title}" (base ${input.base.slice(0, 12)}, head ${input.head.slice(0, 12)}).`,
    "",
    "## What the agent claims (its PR body)",
    "",
    fence(input.body.slice(0, 6000)),
    "",
    "## The proof the runner verified",
    "",
    `Kind: ${r.kind}${r.routes?.length ? ` (routes: ${r.routes.join(", ")})` : ""}${r.runs && r.runs > 1 ? ` — ran ${r.runs} times on base and ${r.runs} times on head` : ""}`,
    `Invariant: ${r.invariant}`,
    `Failed on the base with: ${r.baseResult.map((t) => `"${t.name}": ${(t.message ?? "").split("\n")[0]}`).join("; ")}`,
    `Passes on head: ${r.headResult.map((t) => `"${t.name}"`).join(", ")}. Controls passed on both: ${r.controls.head.map((t) => `"${t.name}"`).join(", ")}.`,
    ...(r.audit
      ? [
          `Screenshot audit on head (${r.audit.routes.join(", ")}): ${r.audit.ok ? "clean" : "failed"} (${r.audit.consoleErrors} console error(s), ${r.audit.httpErrors} HTTP error(s), ${r.audit.overflowIssues} overflow issue(s), ${r.audit.contrastIssues} contrast issue(s)).`,
          `Screenshot files: ${r.audit.screenshots.length ? r.audit.screenshots.join(", ") : "(none)"}.`
        ]
      : []),
    "The same agent wrote the red test, so judge whether it really captures the claimed user problem or only something easier.",
    "",
    "## The red test (frozen since the red commit)",
    "",
    ...input.redTests.flatMap((t) => [`### ${t.path}`, "", fence(t.content.slice(0, 20_000)), ""]),
    "## The diff, one chunk per file",
    "",
    `Manifest (${chunks.length} file${chunks.length === 1 ? "" : "s"}): ${chunks.map((c) => c.path).join(", ")}`,
    "",
    ...chunks.flatMap((c) => [`### ${c.path}`, "", fence(c.text), ""]),
    "## How to review",
    "",
    "1. First name one plausible user-visible counterexample: a concrete thing a user does where this change would behave wrongly or break something that worked. Check it against the code.",
    "2. Then judge whether the red test captures the claimed problem.",
    "3. Then read every chunk for correctness, security and data-loss bugs. Style is not a reason to block.",
    "",
    "Answer with exactly one bare JSON object starting with { and ending with }, and nothing else (no markdown code fences, no prose):",
    '{"verdict":"approve|block|inconclusive","coveredFiles":["ONLY the exact paths listed in the Manifest above"],"findings":[{"path":"","hunk":"","consequence":"","evidence":""}],"missing":["paths from the Manifest you could not review"],"counterexampleChecked":"the counterexample and what the code does"}',
    "",
    "approve: no findings, coveredFiles lists ONLY the exact paths in the Manifest (never extra repository files you read for context), missing empty. block: at least one finding with the user-visible consequence and the evidence in the code. inconclusive: you cannot tell."
  ].join("\n");
}

/** Unwraps a single pure markdown code fence around a JSON reply, leaving stray prose rejected. */
export function stripSingleJsonFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  return match ? match[1].trim() : text;
}

function mergeReviewerUsage(a?: ReviewerUsage, b?: ReviewerUsage): ReviewerUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  const cacheRead = (a.cacheRead ?? 0) + (b.cacheRead ?? 0);
  const durationMs = (a.durationMs ?? 0) + (b.durationMs ?? 0);
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    ...(cacheRead > 0 ? { cacheRead } : {}),
    ...(durationMs > 0 ? { durationMs } : {})
  };
}

function buildReviewFormatRetryPrompt(originalPrompt: string, manifest: readonly string[], reason: string, previousReply: string): string {
  const correction = [
    "## Your previous reply could not be accepted",
    "",
    `Reason: ${reason}`,
    `Manifest (${manifest.length} file${manifest.length === 1 ? "" : "s"}): ${manifest.join(", ")}`,
    "",
    "Your previous reply (truncated):",
    previousReply.trim().slice(0, 1_500),
    "",
    "Reply again with ONLY one bare JSON object (starting with { and ending with }, no markdown code fence, no prose). coveredFiles MUST list ONLY exact paths from the Manifest above (never extra repository files read for context)."
  ].join("\n");
  const full = `${originalPrompt}\n\n${correction}`;
  return full.length <= REVIEW_MAX_CHARS ? full : correction;
}

/** Runs one review and judges it. Every path that is not a clean approval does not approve. */
export async function runReview(input: ReviewInput, reviewer: Reviewer | undefined, now: () => Date = () => new Date()): Promise<ReviewOutcome> {
  const notRun = (reason: string): ReviewOutcome => ({ status: "not-run", reason });
  if (!reviewer) return notRun("no reviewer is configured here");
  const chunks = splitDiff(input.diff);
  if (chunks.length === 0) return notRun("the diff is empty");
  const prompt = buildReviewPrompt(input, chunks);
  if (prompt.length > REVIEW_MAX_CHARS) return notRun(`the diff and its context do not fit one review (${prompt.length} characters, limit ${REVIEW_MAX_CHARS})`);
  // Everything in the prompt was delivered; the runner keeps the hashes, not the model.
  const delivered = new Map(chunks.map((c) => [c.path, c.hash]));
  const callReviewer = async (nextPrompt: string): Promise<{ reply?: ReviewerReply; error?: string }> => {
    try {
      return {
        reply: await reviewer({ id: input.id, worktree: input.worktree, prompt: nextPrompt, ...(input.reviewModel ? { model: input.reviewModel } : {}) })
      };
    } catch (err) {
      return { error: `the reviewer failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300) };
    }
  };
  const judgeText = (text: string): { outcome: ReviewOutcome; retryable?: string } => {
    const parsed = parseReviewVerdict(stripSingleJsonFence(text));
    if (!parsed.verdict) {
      const reason = `invalid verdict: ${parsed.error}`;
      return { outcome: notRun(reason), retryable: reason };
    }
    const v = parsed.verdict;
    const unknown = v.coveredFiles.filter((f) => !delivered.has(f));
    if (unknown.length) {
      const reason = `the reviewer named files that are not in the diff: ${unknown.slice(0, 3).join(", ")}`;
      return { outcome: notRun(reason), retryable: reason };
    }
    const covered = new Set(v.coveredFiles);
    // Covered = delivered by the runner and reviewed by the model; the model's word alone is not enough.
    const uncovered = chunks.filter((c) => !(delivered.has(c.path) && covered.has(c.path))).map((c) => c.path);
    if (v.verdict === "block") {
      if (v.findings.length === 0) return { outcome: notRun("the reviewer blocked without a finding") };
      return { outcome: { status: "blocked", findings: v.findings, counterexampleChecked: v.counterexampleChecked } };
    }
    if (v.verdict === "inconclusive") {
      return { outcome: notRun(`inconclusive${v.missing.length ? ` (could not review ${v.missing.slice(0, 3).join(", ")})` : ""}`) };
    }
    if (uncovered.length || v.missing.length) {
      return { outcome: notRun(`missing coverage: ${[...new Set([...uncovered, ...v.missing])].slice(0, 5).join(", ")}`) };
    }
    if (v.findings.length) return { outcome: notRun("the reviewer approved but listed findings") };
    if (!v.counterexampleChecked.trim()) return { outcome: notRun("the reviewer named no counterexample") };
    return {
      outcome: {
        status: "approved",
        approval: {
          base: input.base,
          head: input.head,
          manifestHash: manifestHash(chunks),
          coveredFiles: chunks.map((c) => c.path),
          counterexampleChecked: v.counterexampleChecked.slice(0, 600),
          at: now().toISOString()
        }
      }
    };
  };

  const first = await callReviewer(prompt);
  if (first.error) return notRun(first.error);
  let reply = first.reply!;
  let usage = reply.usage;
  let claudeQuota = reply.claudeQuota;
  const withMeta = (outcome: ReviewOutcome): ReviewOutcome => ({
    ...outcome,
    ...(usage ? { usage } : {}),
    ...(claudeQuota ? { claudeQuota } : {})
  });
  if (reply.unavailable) return withMeta(notRun(reply.unavailable));
  if (reply.timedOut) return withMeta(notRun("the reviewer timed out"));
  if (reply.error) return withMeta(notRun(`the reviewer failed: ${reply.error.slice(0, 240)}`));

  const judged = judgeText(reply.text ?? "");
  if (!judged.retryable) return withMeta(judged.outcome);

  // One format/manifest correction retry; still fails closed if attempt 2 is invalid.
  const retryPrompt = buildReviewFormatRetryPrompt(
    prompt,
    chunks.map((c) => c.path),
    judged.retryable,
    reply.text ?? ""
  );
  const second = await callReviewer(retryPrompt);
  if (second.error) return withMeta(notRun(second.error));
  reply = second.reply!;
  usage = mergeReviewerUsage(usage, reply.usage);
  claudeQuota = reply.claudeQuota ?? claudeQuota;
  if (reply.unavailable) return withMeta(notRun(reply.unavailable));
  if (reply.timedOut) return withMeta(notRun("the reviewer timed out"));
  if (reply.error) return withMeta(notRun(`the reviewer failed: ${reply.error.slice(0, 240)}`));
  return withMeta(judgeText(reply.text ?? "").outcome);
}

/** The findings as the repair turn shows them to the agent. */
export function formatFindings(findings: readonly ReviewFinding[]): string {
  return findings.map((f, i) => `${i + 1}. ${f.path} (${f.hunk})\n   Consequence: ${f.consequence}\n   Evidence: ${f.evidence}`).join("\n");
}
