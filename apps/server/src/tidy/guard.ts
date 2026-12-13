/**
 * The meaning guard of Tidy up v3 (ADR 0061 decision 5). It runs in code when the stream
 * ends and compares the cleaned text with Luka's own: a lost literal, a lost negation, a
 * text cut too short or a path nobody named becomes a hit the composer shows as a chip.
 * There is no repair call; a hit carries the original sentence so one tap can put it back.
 */
import { checkTidyResult, extractPaths } from "../promptTidy.js";
import { missingPlaceholders, type MaskedText } from "./mask.js";

/** Below this share of the original length the text was "shortened a lot". */
export const TIDY_LENGTH_FLOOR = 0.6;
/** The floor only means something on a text long enough to have filler to lose. */
export const TIDY_LENGTH_FLOOR_MIN_CHARS = 120;

export interface TidyRestore {
  /** His original sentence, to put back. */
  sentence: string;
  /** The cleaned sentence it most likely became, to replace. Null when none is close enough. */
  replaces: string | null;
}

export type TidyGuardHit =
  | ({ kind: "literal"; token: string } & TidyRestore)
  | ({ kind: "negation"; token: string; missing: number } & TidyRestore)
  | { kind: "shortened"; ratio: number }
  | { kind: "unknown_path"; token: string };

const ABBREVIATIONS = /(?:\b(?:e\.g|i\.e|etc|vs|approx|np[rR]?|tj|itd|sl)\.|(?:^|\s)\d{1,2}\.)$/;

/** A short line ending in a colon. */
export const HEADING = /^(?:#+\s*)?(?:\S+\s+){0,3}\S+:$/;

/** Sentences and lines of a text, in order, without the whitespace between them. */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\n+/)) {
    let current = "";
    for (const piece of line.split(/(?<=[.!?…])\s+/)) {
      current = current ? `${current} ${piece}` : piece;
      if (ABBREVIATIONS.test(current)) continue;
      if (current.trim()) out.push(current.trim());
      current = "";
    }
    if (current.trim()) out.push(current.trim());
  }
  return out;
}

const WORD = String.raw`[\p{L}\p{N}_]`;
const word = (alternatives: string) => new RegExp(`(?<!${WORD}|')(?:${alternatives})(?!${WORD}|['’]${WORD})`, "giu");
/** "No, wait" and "ne, ne" are how a spoken correction starts, not a negation of the request. */
const interjection = (alternatives: string) =>
  new RegExp(`(?<!${WORD}|')(?:${alternatives})(?!${WORD}|['’]${WORD})(?!\\s*(?:[,.!?;:…-]|$|wait\\b|actually\\b|sorry\\b|i mean\\b|no\\b|ne\\b|čekaj|cekaj|mislim))`, "giu");

/**
 * Negation words by family (ADR 0061: not, never, don't, no, without, avoid, stop, and the
 * Serbian ne, nikad, nemoj, bez). Forms that mean the same count together, so "do not"
 * becoming "don't" is not a loss.
 */
export const NEGATION_FAMILIES: readonly { id: string; re: RegExp }[] = [
  { id: "not", re: word(String.raw`not|cannot|\p{L}+n['’]t`) },
  { id: "never", re: word("never") },
  { id: "no", re: interjection("no") },
  { id: "without", re: word("without") },
  { id: "avoid", re: word("avoid(?:s|ed|ing)?") },
  { id: "stop", re: word("stop(?:s|ped|ping)?") },
  {
    id: "ne",
    re: interjection("ne")
  },
  {
    id: "nije",
    re: word("nije|nisam|nisi|nismo|niste|nisu|ne[ćc]u|ne[ćc]e[šs]?|ne[ćc]emo|ne[ćc]ete|nemam|nema[šs]?|nemamo|nemate|nemaju")
  },
  { id: "nikad", re: word("nikada?") },
  { id: "nemoj", re: word("nemoj(?:te|mo)?") },
  { id: "bez", re: word("bez") }
];

function normalizeQuotes(text: string): string {
  return text.replace(/[‘’ʼ]/g, "'");
}

/** "don't, don't log it" is one negation said twice in a row: a stutter, not two requests. */
const STUTTER = new RegExp(`(?<!${WORD}|')(${WORD}+(?:'${WORD}+)?)(?:[\\s,…-]+\\1(?!${WORD}|'))+`, "giu");

/** The negation words of each family found in a text, as written. */
export function findNegations(text: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const t = normalizeQuotes(text).replace(STUTTER, "$1");
  for (const { id, re } of NEGATION_FAMILIES) {
    re.lastIndex = 0;
    const hits = [...t.matchAll(re)].map((m) => m[0]);
    if (hits.length > 0) found.set(id, hits);
  }
  return found;
}

function wordSet(text: string): Set<string> {
  return new Set(normalizeQuotes(text).toLowerCase().match(/[\p{L}\p{N}_']+/gu) ?? []);
}

/** The cleaned sentence that shares the most words with an original one, if it shares enough. */
export function closestSentence(sentence: string, candidates: readonly string[]): string | null {
  const words = wordSet(sentence);
  if (words.size === 0) return null;
  let best: string | null = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    const other = wordSet(candidate);
    let shared = 0;
    for (const w of words) if (other.has(w)) shared += 1;
    const score = shared / Math.max(1, Math.min(words.size, other.size));
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return bestScore >= 0.5 ? best : null;
}

/**
 * Every negation of a sentence still stands before the same words somewhere in the result. Long
 * spoken sentences get split, and a short piece can then pass for the whole; the piece that
 * carries the "without" is the one that counts.
 */
function negationsHold(sentence: string, family: (typeof NEGATION_FAMILIES)[number], candidates: readonly string[]): boolean {
  const said = normalizeQuotes(sentence).replace(STUTTER, "$1");
  const carriers = candidates.filter((c) => familyCount(c, family.id) > 0).map(wordSet);
  family.re.lastIndex = 0;
  return [...said.matchAll(family.re)].every((m) => {
    const rest = said.slice(m.index + m[0].length).toLowerCase().match(/[\p{L}\p{N}_']{3,}/gu) ?? [];
    const governed = [...new Set(rest)].slice(0, 4);
    return governed.length >= 2 && carriers.some((words) => governed.filter((w) => words.has(w)).length / governed.length >= 0.75);
  });
}

function familyCount(text: string, familyId: string): number {
  return findNegations(text).get(familyId)?.length ?? 0;
}

function adrIds(text: string): { label: string; number: number }[] {
  const out: { label: string; number: number }[] = [];
  for (const m of text.matchAll(/\bADR[- ]?0*(\d{1,4})\b/gi)) {
    const number = Number(m[1]);
    if (!out.some((a) => a.number === number)) out.push({ label: m[0], number });
  }
  return out;
}

/**
 * Compares the cleaned text with the original. Both are the masked texts (secrets as
 * placeholders), so no secret can end up in a hit's token; pass `mask` to also check that
 * every placeholder survived.
 */
export function guardTidy(opts: {
  original: string;
  cleaned: string;
  repoFiles?: readonly string[];
  repoRoot?: string;
  mask?: Pick<MaskedText, "values" | "tag">;
  /**
   * The reply may say a repeated point once (Restructure). A negation is then lost only when
   * a sentence of his has no sentence left that still says it, not when there are fewer words.
   */
  merged?: boolean;
}): TidyGuardHit[] {
  const { original, cleaned } = opts;
  const hits: TidyGuardHit[] = [];
  const originalSentences = splitSentences(original);
  // A heading Restructure added ("Streak:") shares its one word with many of his sentences and
  // would pass for any of them: it is never taken as what a sentence became.
  const cleanedSentences = splitSentences(cleaned).filter((s) => !opts.merged || !HEADING.test(s));
  const cleanedLower = cleaned.toLowerCase();
  const restoreFor = (find: (sentence: string) => boolean): TidyRestore => {
    const sentence = originalSentences.find(find) ?? "";
    return { sentence, replaces: sentence ? closestSentence(sentence, cleanedSentences) : null };
  };

  const check = checkTidyResult({
    original,
    output: cleaned,
    repoFiles: [...(opts.repoFiles ?? [])],
    ...(opts.repoRoot ? { repoRoot: opts.repoRoot } : {})
  });
  const literals = new Set(check.dropped);
  for (const p of extractPaths(original)) if (!cleanedLower.includes(p.toLowerCase())) literals.add(p);
  for (const adr of adrIds(original)) {
    if (!adrIds(cleaned).some((a) => a.number === adr.number)) literals.add(adr.label);
  }
  // A number that is only part of a lost path or ADR id is one loss, not two.
  const tokens = [...literals].filter((t) => ![...literals].some((other) => other !== t && other.length > t.length && other.includes(t)));
  for (const token of tokens) {
    const lower = token.toLowerCase();
    hits.push({ kind: "literal", token, ...restoreFor((s) => s.toLowerCase().includes(lower)) });
  }
  if (opts.mask) {
    for (const key of missingPlaceholders(cleaned, opts.mask)) {
      hits.push({ kind: "literal", token: key, ...restoreFor((s) => s.includes(key)) });
    }
  }

  const before = findNegations(original);
  const after = findNegations(cleaned);
  for (const [family, words] of before) {
    // The sentences that lost it: those whose closest cleaned sentence has fewer.
    const holders = originalSentences.filter((s) => familyCount(s, family) > 0);
    const short = holders.filter((s) => {
      const twin = closestSentence(s, cleanedSentences);
      if (twin && familyCount(twin, family) >= familyCount(s, family)) return false;
      return !(opts.merged && negationsHold(s, NEGATION_FAMILIES.find((f) => f.id === family)!, cleanedSentences));
    });
    const missing = opts.merged ? short.length : words.length - (after.get(family)?.length ?? 0);
    if (missing <= 0) continue;
    const lost = short[0] ?? holders[0] ?? "";
    const token = findNegations(lost).get(family)?.[0] ?? words[0];
    hits.push({ kind: "negation", token, missing, sentence: lost, replaces: lost ? closestSentence(lost, cleanedSentences) : null });
  }

  const originalLength = original.trim().length;
  if (originalLength >= TIDY_LENGTH_FLOOR_MIN_CHARS) {
    const ratio = cleaned.trim().length / originalLength;
    if (ratio < TIDY_LENGTH_FLOOR) hits.push({ kind: "shortened", ratio: Math.round(ratio * 100) / 100 });
  }

  for (const token of check.invented) hits.push({ kind: "unknown_path", token });
  return hits;
}
