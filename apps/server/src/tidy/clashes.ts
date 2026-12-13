/**
 * Clash chips (ADR 0061, slice 5): what he asks for against what the project already decided.
 * Code finds the decisions that share words with his sentences, the clean call says which of
 * them his request would break, and code checks that answer. A clash is only ever shown: it is
 * never settled for him and never written into the prompt.
 */
import type { TidyClashChip } from "@luka-ai-hub/core";
import type { TidyClashPick, TidyDecisionEntry } from "./cleanPrompt.js";
import { heSaid, tellingWords, tidyRefChip, typedAdrNumbers } from "./grounding.js";
import { splitSentences } from "./guard.js";
import type { TidyDecision, TidyIndex } from "./tidyIndex.js";

export const TIDY_DECISIONS_MAX = 8;
export const TIDY_CLASHES_MAX = 2;
const PER_SENTENCE = 4;
const SENTENCES_MAX = 24;

export interface TidyClashes {
  /** The lines of the `<decisions>` block. */
  decisions: TidyDecisionEntry[];
  /** The model's picks, checked. */
  resolve(picks: readonly TidyClashPick[]): TidyClashChip[];
}

/** "merging" and "merged" meet, "main" and "maintain" do not. */
const stem = (word: string) => (word.length > 4 ? word.slice(0, Math.max(4, word.length - 3)) : word);

function shares(terms: readonly string[], decision: TidyDecision): number {
  const there = new Set([...tellingWords(decision.text), ...tellingWords(decision.doc.title)].map(stem));
  return new Set(terms.map(stem).filter((t) => there.has(t))).size;
}

export function findTidyDecisions(index: TidyIndex, text: string): TidyDecision[] {
  const sentences = splitSentences(text)
    .map((s) => [...new Set(tellingWords(s))])
    .filter((terms) => terms.length >= 2)
    .slice(0, SENTENCES_MAX);
  const found = index.searchDecisions(sentences, 12).map((hits, i) => hits.filter((d) => shares(sentences[i], d) >= 2).slice(0, PER_SENTENCE));
  const out: TidyDecision[] = [];
  // The best of every sentence first, then the second best.
  for (let rank = 0; rank < PER_SENTENCE; rank += 1) {
    for (const hits of found) {
      const hit = hits[rank];
      if (hit && out.length < TIDY_DECISIONS_MAX && !out.some((d) => d.doc.path === hit.doc.path && d.text === hit.text)) out.push(hit);
    }
  }
  return out;
}

export function groundTidyClashes(index: TidyIndex, text: string): TidyClashes {
  const found = findTidyDecisions(index, text).map((d, i) => ({ id: `D${i + 1}`, ...d }));
  // A record he names himself is one he knows about, and a sentence that names one ("change ADR
  // 13 so that…") is about the decision, not against it.
  const named = new Set(typedAdrNumbers(text).map((a) => a.number));
  const aboutRecords = splitSentences(text).filter((s) => typedAdrNumbers(s).length > 0);
  return {
    decisions: found.map((d) => ({ id: d.id, record: d.doc.label, text: d.text })),
    resolve(picks) {
      const out: TidyClashChip[] = [];
      for (const pick of picks) {
        const decision = found.find((d) => d.id === pick.decision);
        if (!decision || !heSaid(pick.said, text)) continue;
        if (decision.doc.adr !== null && named.has(decision.doc.adr)) continue;
        if (aboutRecords.some((s) => heSaid(pick.said, s))) continue;
        if (out.some((c) => c.ref.path === decision.doc.path)) continue;
        out.push({ id: `c${out.length + 1}`, said: pick.said, ref: tidyRefChip(decision.doc), decision: decision.text });
        if (out.length >= TIDY_CLASHES_MAX) break;
      }
      return out;
    }
  };
}
