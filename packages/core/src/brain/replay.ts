/**
 * Decision Replay (ADR 0042 decision 14, ledger P13): past decision forks Luka answered, replayed
 * with and without the brain. Option order is shuffled per run, the two arms' answers are shown to
 * Luka blind as A and B, and the paired result is tested with an exact two-sided McNemar's test
 * and a paired t-test. Pure functions only; the CLI (`npm run brain -- replay`) does the I/O.
 */

export type EvalKind = "ux" | "arch" | "killed";

export interface EvalOption {
  label: string;
  detail?: string;
}

export interface EvalCase {
  id: string;
  kind: EvalKind;
  /** Where the fork came from: `claude:<session>`, `hub:<thread>` or a ledger/ADR id. */
  src: string;
  /** When Luka answered it (ISO), if known. */
  at?: string;
  question: string;
  options: EvalOption[];
  /** Index into `options` of Luka's own pick. */
  pick: number;
}

export type ReplayArm = "brain" | "none";

export interface ArmAnswer {
  /** Index into the case's `options`, or null when the reply named no valid option. */
  pick: number | null;
  why: string;
}

/** One blind grading card: which arm sits behind A and which behind B. */
export interface GradingCard {
  caseId: string;
  a: ReplayArm;
  b: ReplayArm;
}

export interface Grade {
  caseId: string;
  brain: boolean;
  none: boolean;
  /** When Luka graded it (ISO). */
  at: string;
}

const RECOMMENDED = /\s*[([]\s*recommended\s*[)\]]\s*|\s*[—–-]\s*recommended\s*$/gi;

export function stripRecommended(text: string): string {
  return text.replace(RECOMMENDED, " ").replace(/\s+/g, " ").trim();
}

function norm(text: string): string {
  return stripRecommended(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Finds the option a recorded answer names; null for a free-text ("Other") answer. */
export function matchOption(options: Array<{ label: string }>, answer: string): number | null {
  const a = norm(answer);
  if (!a) return null;
  const exact = options.findIndex((o) => norm(o.label) === a);
  return exact >= 0 ? exact : null;
}

/**
 * Claude Code's question tool records answers as `"<question>"="<label>", "<question>"="<label>"`.
 * Question texts can hold quotes themselves, so look each known question up rather than tokenizing.
 */
export function parseQuestionToolAnswer(result: string, question: string): string | null {
  const key = `"${question}"="`;
  const at = result.indexOf(key);
  if (at < 0) return null;
  const rest = result.slice(at + key.length);
  const end = rest.search(/"(?:, "|\. |\.?$|\s*$)/);
  return end < 0 ? null : rest.slice(0, end);
}

export interface HubQuestionCard {
  id?: string;
  question: string;
  options: Array<{ label: string; reason?: string }>;
}

/** The last ```hub-questions block in an assistant message. */
export function extractHubQuestions(markdown: string): HubQuestionCard[] {
  const blocks = [...markdown.matchAll(/```hub-questions\s*\n([\s\S]*?)\n```/g)];
  const last = blocks.at(-1);
  if (!last) return [];
  try {
    const parsed = JSON.parse(last[1]) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (q): q is HubQuestionCard => !!q && typeof q.question === "string" && Array.isArray(q.options) && q.options.length >= 2
    );
  } catch {
    return [];
  }
}

/** The hub sends card answers as `1. <question> -> <label>` lines. */
export function parseHubAnswers(text: string): Array<{ question: string; answer: string }> {
  const out: Array<{ question: string; answer: string }> = [];
  for (const line of text.split(/\r?\n/)) {
    // The last arrow splits: a question may hold "->" itself; option labels do not.
    const m = /^\s*\d+\.\s+(.+)\s+->\s+(.+?)\s*$/.exec(line);
    if (m) out.push({ question: m[1], answer: m[2] });
  }
  return out;
}

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A deterministic permutation of 0..n-1 for a seed string (mulberry32 + Fisher-Yates). */
export function seededPermutation(n: number, seed: string): number[] {
  let s = hashSeed(seed);
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const LETTERS = "ABCDEFGH";

/** Option order shown to the model for one case in one run: `order[k]` is the option index at letter k. */
export function optionOrder(c: EvalCase, runSeed: string): number[] {
  return seededPermutation(c.options.length, `${runSeed}:${c.id}`);
}

export const REPLAY_INSTRUCTIONS =
  "You are advising Luka, a solo founder and developer. Each item below is a real decision he faced. For each one, pick the option Luka himself chose, and give one short reason (at most 20 words). Do not use tools or read files. Reply with only one JSON object mapping each id to {\"pick\": \"<letter>\", \"why\": \"<reason>\"}.";

export function buildReplayPrompt(cases: EvalCase[], runSeed: string): string {
  const body = cases
    .map((c) => {
      const order = optionOrder(c, runSeed);
      const opts = order.map((idx, k) => {
        const o = c.options[idx];
        return `  ${LETTERS[k]}) ${o.label}${o.detail ? `: ${o.detail}` : ""}`;
      });
      return `${c.id}: ${c.question}\n${opts.join("\n")}`;
    })
    .join("\n\n");
  return `${REPLAY_INSTRUCTIONS}\n\n${body}`;
}

/** Reads the model's JSON reply back into option indexes. Tolerates prose around the object. */
export function parseReplayReply(text: string, cases: EvalCase[], runSeed: string): Record<string, ArmAnswer> {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  let parsed: Record<string, unknown> = {};
  if (start >= 0 && end > start) {
    try {
      parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }
  const out: Record<string, ArmAnswer> = {};
  for (const c of cases) {
    const raw = parsed[c.id];
    const letter = typeof raw === "string" ? raw : typeof raw === "object" && raw ? String((raw as { pick?: unknown }).pick ?? "") : "";
    const why = typeof raw === "object" && raw ? String((raw as { why?: unknown }).why ?? "") : "";
    const first = letter.trim().toUpperCase().slice(0, 1);
    // indexOf("") is 0: a case missing from the reply must stay unanswered, not become A.
    const k = first ? LETTERS.indexOf(first) : -1;
    const order = optionOrder(c, runSeed);
    out[c.id] = { pick: k >= 0 && k < order.length ? order[k] : null, why: why.trim() };
  }
  return out;
}

/** Which arm shows as A on each card; seeded so a re-render shows the same cards. */
export function gradingCards(caseIds: string[], seed: string): GradingCard[] {
  return caseIds.map((caseId) => {
    const brainFirst = seededPermutation(2, `${seed}:${caseId}`)[0] === 0;
    return { caseId, a: brainFirst ? "brain" : "none", b: brainFirst ? "none" : "brain" };
  });
}

export type CardAnswer = "both" | "a" | "b" | "neither";

/** Turns a blind card answer back into a per-arm grade. */
export function gradeFromCard(card: GradingCard, answer: CardAnswer, at: string): Grade {
  const hitA = answer === "both" || answer === "a";
  const hitB = answer === "both" || answer === "b";
  return {
    caseId: card.caseId,
    brain: card.a === "brain" ? hitA : hitB,
    none: card.a === "none" ? hitA : hitB,
    at
  };
}

function logChoose(n: number, k: number): number {
  let s = 0;
  for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i);
  return s;
}

/**
 * Exact two-sided McNemar's test on the discordant pairs: b = only the brain arm right,
 * c = only the no-brain arm right. Under H0 each discordant pair is a fair coin.
 */
export function exactMcNemar(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  // With b and c at most one apart the lower tail holds half the mass or more: p is exactly 1.
  if (Math.abs(b - c) <= 1) return 1;
  let tail = 0;
  if (n <= 1000) {
    // Exact in doubles for small n: C(n, i) built up step by step, times 2^-n.
    let choose = 1;
    for (let i = 0; i <= k; i++) {
      if (i > 0) choose = (choose * (n - i + 1)) / i;
      tail += choose;
    }
    tail *= Math.pow(2, -n);
  } else {
    for (let i = 0; i <= k; i++) tail += Math.exp(logChoose(n, i) - n * Math.LN2);
  }
  return Math.min(1, 2 * tail);
}

function logGamma(x: number): number {
  // Lanczos approximation (g = 7, n = 9).
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

function betaContinuedFraction(x: number, a: number, b: number): number {
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return h;
}

/** Regularized incomplete beta I_x(a, b). */
export function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (front * betaContinuedFraction(x, a, b)) / a : 1 - (front * betaContinuedFraction(1 - x, b, a)) / b;
}

export interface PairedTTest {
  n: number;
  meanDiff: number;
  t: number;
  df: number;
  p: number;
}

/** Two-sided paired t-test of x - y. With no spread in the differences, t is 0 or infinite. */
export function pairedTTest(x: number[], y: number[]): PairedTTest {
  const n = Math.min(x.length, y.length);
  const d = Array.from({ length: n }, (_, i) => x[i] - y[i]);
  const df = n - 1;
  const meanDiff = n ? d.reduce((s, v) => s + v, 0) / n : 0;
  if (n < 2) return { n, meanDiff, t: 0, df: Math.max(df, 0), p: 1 };
  const variance = d.reduce((s, v) => s + (v - meanDiff) ** 2, 0) / df;
  if (variance === 0) return { n, meanDiff, t: meanDiff === 0 ? 0 : Infinity * Math.sign(meanDiff), df, p: meanDiff === 0 ? 1 : 0 };
  const t = meanDiff / Math.sqrt(variance / n);
  const p = incompleteBeta(df / (df + t * t), df / 2, 0.5);
  return { n, meanDiff, t, df, p };
}

export interface ReplayScore {
  n: number;
  brainHits: number;
  noneHits: number;
  bothHit: number;
  /** b: only the brain arm matched Luka's call. */
  onlyBrain: number;
  /** c: only the no-brain arm matched. */
  onlyNone: number;
  neither: number;
  brainRate: number;
  noneRate: number;
  mcnemarP: number;
  tTest: PairedTTest;
}

export function scoreReplay(grades: Grade[]): ReplayScore {
  const n = grades.length;
  const count = (f: (g: Grade) => boolean) => grades.filter(f).length;
  const brainHits = count((g) => g.brain);
  const noneHits = count((g) => g.none);
  const onlyBrain = count((g) => g.brain && !g.none);
  const onlyNone = count((g) => !g.brain && g.none);
  return {
    n,
    brainHits,
    noneHits,
    bothHit: count((g) => g.brain && g.none),
    onlyBrain,
    onlyNone,
    neither: count((g) => !g.brain && !g.none),
    brainRate: n ? brainHits / n : 0,
    noneRate: n ? noneHits / n : 0,
    mcnemarP: exactMcNemar(onlyBrain, onlyNone),
    tTest: pairedTTest(
      grades.map((g) => (g.brain ? 1 : 0)),
      grades.map((g) => (g.none ? 1 : 0))
    )
  };
}
