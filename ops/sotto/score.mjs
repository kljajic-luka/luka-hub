/**
 * Counting for Sotto's bake-off (ADR 0083): word errors, technical terms, and whether the name
 * starts a sentence. Pure functions, tested in apps/server/test/sottoBakeoff.test.ts.
 *
 * Models differ in how they write the same sound ("Swift UI", "1,500", "third-party"). Those
 * are not errors for a prompt, so both sides are brought to one form before words are counted.
 */

const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const NUMBER_WORD = new Map([...UNITS.map((w, i) => [w, i]), ...TENS.map((w, i) => [w, i * 10]).filter(([w]) => w)]);

/** "fifteen hundred" → "1500", "twenty five" → "25". "one" alone stays a word ("one of them"). */
function numberWordsToDigits(words) {
  const out = [];
  let i = 0;
  while (i < words.length) {
    let j = i;
    let total = 0;
    let current = 0;
    let seen = 0;
    while (j < words.length) {
      const w = words[j];
      if (NUMBER_WORD.has(w)) {
        const v = NUMBER_WORD.get(w);
        // "fifteen seconds, fifteen hundred" must not merge two numbers: a ten can take a unit, nothing else adds.
        if (seen && !(current % 100 >= 20 && current % 10 === 0 && v < 10)) break;
        current += v;
      } else if (w === "hundred" && seen && current > 0 && current < 100) {
        current *= 100;
      } else if (w === "thousand" && seen && current > 0) {
        total += current * 1000;
        current = 0;
      } else break;
      seen++;
      j++;
    }
    const value = total + current;
    if (seen && !(seen === 1 && value < 10)) {
      out.push(String(value));
      i = j;
    } else {
      out.push(words[i]);
      i++;
    }
  }
  return out;
}

/** A term's parts: "SwiftUI" → swift, ui. "Luka Hub" → luka, hub. */
function termParts(term) {
  return term
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s-]+/)
    .filter(Boolean);
}

/** One token for a term however it was spaced: "swift ui", "swift-ui" and "swiftui" all become "swiftui". */
function joinTerms(text, terms) {
  let out = text;
  for (const term of terms) {
    const parts = termParts(term);
    if (parts.length < 2) continue;
    out = out.replace(new RegExp(`\\b${parts.join("[\\s-]?")}\\b`, "g"), parts.join(""));
  }
  return out;
}

/** The words of a text in the one form both sides are counted in. */
export function normalizeWords(text, terms = []) {
  const plain = String(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\s-]/g, " ");
  const joined = joinTerms(plain, terms).replace(/-/g, " ");
  return numberWordsToDigits(joined.split(/\s+/).filter(Boolean));
}

/** Word-level edit distance: the fewest swaps, drops and extras that turn `hyp` into `ref`. */
export function wordErrors(refWords, hypWords) {
  let prev = Array.from({ length: hypWords.length + 1 }, (_, j) => j);
  for (let i = 1; i <= refWords.length; i++) {
    const row = [i];
    for (let j = 1; j <= hypWords.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (refWords[i - 1] === hypWords[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[hypWords.length];
}

/** How many of a line's technical terms were written right, spacing and capitals aside. */
export function termHits(hypothesis, terms) {
  const words = new Set(normalizeWords(hypothesis, terms));
  return { hit: terms.filter((term) => words.has(termParts(term).join(""))).length, of: terms.length };
}

/** A text's sentences. A line break ends one too, since models put one between segments. */
export function sentences(text) {
  return String(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The accepted spelling that starts a sentence of `text`, or null. This is the rule of ADR 0083
 * decision 5: a name inside a sentence is text. Only one-word spellings can be accepted, so
 * "so to" never counts.
 */
export function nameAtSentenceStart(text, spellings) {
  const accepted = spellings.map((s) => s.toLowerCase()).filter((s) => /^[a-z]+$/.test(s));
  for (const sentence of sentences(text)) {
    const first = sentence.replace(/^[^A-Za-z0-9]+/, "").match(/^[A-Za-z]+/)?.[0]?.toLowerCase();
    if (first && accepted.includes(first)) return first;
  }
  return null;
}

/**
 * What a model wrote where the sheet has the name: the words between the name's neighbours.
 * Null when the neighbours are not there, so a line the model garbled is not guessed at.
 */
export function writtenAs(reference, hypothesis, name) {
  const plain = (t) => String(t).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const ref = plain(reference);
  const hyp = plain(hypothesis);
  const at = ref.indexOf(name.toLowerCase());
  if (at < 0) return null;
  const before = ref[at - 1];
  const after = ref[at + 1];
  let from = 0;
  if (before !== undefined) {
    // The neighbour nearest to where the name stands on the sheet.
    const places = hyp.flatMap((w, i) => (w === before ? [i] : []));
    if (!places.length) return null;
    from = places.reduce((best, i) => (Math.abs(i - (at - 1)) < Math.abs(best - (at - 1)) ? i : best)) + 1;
  }
  let to = hyp.length;
  if (after !== undefined) {
    to = hyp.indexOf(after, from);
    if (to < 0) return null;
  }
  const words = hyp.slice(from, to);
  return words.length && words.length <= 3 ? words.join(" ") : null;
}

/** The middle value and the largest of a list of numbers. */
export function medianAndMax(values) {
  if (!values.length) return { median: NaN, max: NaN };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return { median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2, max: sorted[sorted.length - 1] };
}

/**
 * One model's row from what it wrote for each line of the sheet.
 * `results` maps a line id to `{ text }`. Lines without a result count as missing, never as right.
 * `find(text, accept)` says whether a text holds a direction. The table passes the app's own
 * rule; the default is the simple rule above, for a Mac where Sotto is not built.
 */
export function scoreModel(sheet, results, { name, terms, accept, find = nameAtSentenceStart }) {
  const row = { lines: 0, missing: 0, refWords: 0, wordErrors: 0, termsHit: 0, termsOf: 0, nameHits: 0, nameOf: 0, falseHits: 0, falseOf: 0, openerHits: 0, openerOf: 0, spellings: {} };
  for (const line of sheet) {
    const got = results[line.id];
    if (line.kind === "direction") row.nameOf++;
    if (line.kind === "mention" || line.kind === "near") row.falseOf++;
    if (!got) {
      // The openers came after the first test: a set without them is not incomplete.
      if (line.kind !== "opener") row.missing++;
      continue;
    }
    row.lines++;
    if (line.kind === "tech") {
      const ref = normalizeWords(line.text, terms);
      row.refWords += ref.length;
      row.wordErrors += wordErrors(ref, normalizeWords(got.text, terms));
      const hits = termHits(got.text, line.terms);
      row.termsHit += hits.hit;
      row.termsOf += hits.of;
    }
    const found = find(got.text, accept);
    if (line.kind === "direction") {
      if (found) row.nameHits++;
      const spelling = writtenAs(line.text, got.text, name) ?? "(unclear)";
      row.spellings[spelling] = (row.spellings[spelling] ?? 0) + 1;
    } else if ((line.kind === "mention" || line.kind === "near") && found) {
      row.falseHits++;
    } else if (line.kind === "opener") {
      row.openerOf++;
      if (found) row.openerHits++;
    }
  }
  return row;
}

/** The one-word spellings the name was written with in the directions, most frequent first. */
export function oneWordSpellings(spellings) {
  return Object.entries(spellings)
    .filter(([s]) => /^[a-z]+$/.test(s))
    .sort((a, b) => b[1] - a[1])
    .map(([s]) => s);
}

/**
 * ADR 0083 decision 6: all ten directions found, none of the fifteen other lines. A recorded
 * "So, to" opener that reads as the name fails it too: that is a take sent by mistake.
 */
export function namePasses(row) {
  return row.missing === 0 && row.nameOf > 0 && row.nameHits === row.nameOf && row.falseHits === 0 && row.openerHits === 0;
}
