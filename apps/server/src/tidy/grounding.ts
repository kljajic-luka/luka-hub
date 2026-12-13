/**
 * Grounding for Tidy up (ADR 0061 decision 3): code shortlists, the same call confirms. An ADR
 * number or a file name he typed is an exact hit. Anything vaguer goes to the index for a
 * shortlist of 8, the model names which of those he meant, and code checks every pick: it must
 * be on the shortlist, exist, be current, and answer words he really said.
 */
import fs from "node:fs";
import path from "node:path";
import type { TidyRefChip, TidyRefChoice, TidyRefs, TidySupersededChip } from "@luka-ai-hub/core";
import { extractPaths } from "../promptTidy.js";
import { TIDY_SHORTLIST_MAX, type TidyRef, type TidyShortlistEntry } from "./cleanPrompt.js";
import type { TidyDoc, TidyIndex } from "./tidyIndex.js";

export const TIDY_REFS_MAX = 6;
export const TIDY_CHOICE_OPTIONS_MAX = 3;
const TIDY_CHOICES_MAX = 2;
const TIDY_SUPERSEDED_MAX = 3;
const MENTIONS_MAX = 8;

export interface TidyGrounding {
  /** Hits code found by itself, shown before the model has answered. */
  exact: TidyRefs;
  shortlist: TidyShortlistEntry[];
  /** The model's picks, checked, added to the exact hits. */
  resolve(picks: readonly TidyRef[]): TidyRefs;
}

export const emptyTidyRefs = (): TidyRefs => ({ refs: [], choices: [], superseded: [] });

export function hasTidyRefs(refs: TidyRefs): boolean {
  return refs.refs.length + refs.choices.length + refs.superseded.length > 0;
}

const STOPWORDS = new Set(
  (
    // English function words, the verbs every request has, and spoken fillers.
    "a about above after again all also am an and any are as at be because been before being below between both but by can could did do does doing done down during each few for from further get gets got had has have having he her here hers him his how i if in into is it its just let lets like make makes making me more most my need needs new no nor not now of off on once one only or other our out over own please put same she should so some such take than that the their them then there these they thing things think this those through to too under until up us use used very want wants was way we well were what when where which while who why will with would yes you your check checks did say said says " +
    "um uh yeah okay ok really maybe actually basically kind sort something anything stuff sure right look see show tell give go going " +
    // Serbian.
    "i u na je da se za od do su si sam smo ste li ne bi ce ću ćemo da li kao ali ili pa samo još vec već ovo to ono taj ta te ovaj ova znači znaci ovde tamo kako sta šta koji koja koje nesto nešto malo treba hoću hocu mozda možda"
  ).split(/\s+/)
);

const words = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const content = (list: readonly string[]) => list.filter((w) => w.length > 1 && !STOPWORDS.has(w));

/** The words of a text that say what it is about: no function words, no spoken fillers. */
export const tellingWords = (text: string): string[] => content(words(text));

/** What a word like "ADR" or "ledger" says about which files he can mean. */
const KINDS: { trigger: RegExp; keep: (d: TidyDoc) => boolean; adds?: string }[] = [
  { trigger: /^(adrs?|decisions?)$/, keep: (d) => d.adr !== null },
  { trigger: /^ledgers?$/, keep: (d) => /ledger/i.test(d.file), adds: "ledger" },
  { trigger: /^reports?$/, keep: (d) => /report/i.test(d.file), adds: "report" },
  { trigger: /^(plans?|ideas?|kickoffs?|handoffs?|proposals?)$/, keep: (d) => d.markdown && /ideas?\/|plans?\/|plan|kickoff|handoff/i.test(d.file) },
  { trigger: /^(research|audits?)$/, keep: (d) => /research|audit/i.test(d.file) },
  { trigger: /^(docs?|documents?|spec|specs|notes?|guide|readme)$/, keep: (d) => d.markdown }
];

/** "the reading edge ADR", "the ledger for tidy up": the words around a naming word. */
export function mentionPhrases(text: string): { kind: (typeof KINDS)[number]; terms: string[] }[] {
  const out: { kind: (typeof KINDS)[number]; terms: string[] }[] = [];
  for (const sentence of text.split(/(?<=[.!?;:\n])\s+|\n+/)) {
    const list = words(sentence);
    for (let i = 0; i < list.length && out.length < MENTIONS_MAX; i++) {
      const kind = KINDS.find((k) => k.trigger.test(list[i]));
      if (!kind) continue;
      // Up to four telling words before it, and after "about", "on" or "for".
      const before = content(list.slice(Math.max(0, i - 6), i)).slice(-4);
      const after = /^(about|on|for|of)$/.test(list[i + 1] ?? "") ? content(list.slice(i + 2, i + 8)).slice(0, 4) : [];
      const terms = [...before, ...after].filter((t) => !KINDS.some((k) => k.trigger.test(t)));
      if (terms.length) out.push({ kind, terms: kind.adds ? [...terms, kind.adds] : terms });
    }
  }
  return out;
}

export function tidyRefChip(doc: TidyDoc): TidyRefChip {
  return { path: doc.path, label: doc.label, title: doc.title };
}

function supersededChip(index: TidyIndex, doc: TidyDoc): TidySupersededChip {
  const newer = doc.replacedBy ? index.get(doc.replacedBy) : null;
  return { ...tidyRefChip(doc), by: newer && !newer.superseded ? tidyRefChip(newer) : null };
}

/** What the shortlist says about a record: enough to tell current from replaced. */
function shortStatus(index: TidyIndex, doc: TidyDoc): string {
  if (doc.superseded) {
    const newer = doc.replacedBy ? index.get(doc.replacedBy) : null;
    return newer ? `superseded by ${newer.label}` : "superseded";
  }
  return /^(accepted|active|proposed|rejected|draft)\b/i.exec(doc.status)?.[1] ?? "";
}

/** ADR numbers he typed: "ADR 61", "ADR-0061", "ADRs 24 and 25". */
export function typedAdrNumbers(text: string): { said: string; number: number }[] {
  const out: { said: string; number: number }[] = [];
  const add = (said: string, number: number) => {
    if (!out.some((a) => a.number === number)) out.push({ said, number });
  };
  for (const m of text.matchAll(/\bADRs?[- #]?0*(\d{1,4})\b((?:\s*(?:,|and|&|i)\s*0*\d{1,4}\b)*)/gi)) {
    add(m[0], Number(m[1]));
    if (/^ADRs/i.test(m[0])) for (const n of m[2].match(/\d+/g) ?? []) add(`ADR ${n}`, Number(n));
  }
  return out;
}

/** `TidyRow`, `promptTidy`: a name with a capital inside is meant as a name. */
function typedIdentifiers(text: string): string[] {
  return [...new Set(text.match(/\b[A-Za-z][a-z0-9]+(?:[A-Z][A-Za-z0-9]*)+\b/g) ?? [])];
}

function scoreOrder(index: TidyIndex, docs: TidyDoc[], terms: readonly string[]): TidyDoc[] {
  if (docs.length < 2) return docs;
  const paths = new Set(docs.map((d) => d.path));
  const scores = new Map(index.search(terms, { limit: docs.length, where: (d) => paths.has(d.path) }).map((h) => [h.doc.path, h.score]));
  return [...docs].sort((a, b) => (scores.get(b.path) ?? 0) - (scores.get(a.path) ?? 0) || a.path.split("/").length - b.path.split("/").length);
}

function exactHits(index: TidyIndex, text: string, terms: readonly string[]): TidyRefs {
  const found: { said: string; docs: TidyDoc[] }[] = [];
  for (const a of typedAdrNumbers(text)) found.push({ said: a.said, docs: index.byAdr(a.number) });
  const typedPaths = extractPaths(text);
  for (const token of typedPaths) found.push({ said: token, docs: index.byName(token) });
  for (const id of typedIdentifiers(text)) {
    // "promptTidy.ts" was already looked up as the path it is.
    if (typedPaths.some((p) => p.includes(id))) continue;
    found.push({ said: id, docs: index.byStem(id) });
  }

  const out = emptyTidyRefs();
  const seen = new Set<string>();
  for (const { said, docs } of found) {
    const fresh = docs.filter((d) => !seen.has(d.path));
    if (!fresh.length) continue;
    for (const d of fresh) seen.add(d.path);
    const current = fresh.filter((d) => !d.superseded);
    if (!current.length) {
      if (out.superseded.length < TIDY_SUPERSEDED_MAX) out.superseded.push(supersededChip(index, fresh[0]));
    } else if (current.length === 1) {
      if (out.refs.length < TIDY_REFS_MAX) out.refs.push(tidyRefChip(current[0]));
    } else if (out.choices.length < TIDY_CHOICES_MAX) {
      out.choices.push({ id: `r${out.choices.length + 1}`, said, options: scoreOrder(index, current, terms).slice(0, TIDY_CHOICE_OPTIONS_MAX).map(tidyRefChip) });
    }
  }
  return out;
}

function pathsIn(refs: TidyRefs): Set<string> {
  return new Set([...refs.refs.map((r) => r.path), ...refs.superseded.map((r) => r.path), ...refs.choices.flatMap((c) => c.options.map((o) => o.path))]);
}

function shortlistFor(index: TidyIndex, text: string, terms: readonly string[], exclude: ReadonlySet<string>): TidyShortlistEntry[] {
  const picked = new Map<string, TidyDoc>();
  const add = (doc: TidyDoc | undefined) => {
    if (doc && picked.size < TIDY_SHORTLIST_MAX && !exclude.has(doc.path) && !picked.has(doc.path)) picked.set(doc.path, doc);
  };
  // What he named comes first, a line each in turn; the rest of the message fills up.
  const named = mentionPhrases(text).map((p) => index.search(p.terms, { limit: 3, where: p.kind.keep }));
  for (let rank = 0; rank < 3; rank++) for (const hits of named) add(hits[rank]?.doc);
  for (const hit of index.search(terms, { limit: TIDY_SHORTLIST_MAX * 2 })) add(hit.doc);
  return [...picked.values()].map((doc) => {
    const status = shortStatus(index, doc);
    return { path: doc.path, title: doc.title, ...(status ? { status } : {}) };
  });
}

/** Most of what the model says he said has to be in his message. */
export function heSaid(said: string, text: string | ReadonlySet<string>): boolean {
  const message = typeof text === "string" ? new Set(words(text)) : text;
  const all = words(said);
  const telling = content(all);
  const check = telling.length ? telling : all;
  return check.length > 0 && check.filter((w) => message.has(w)).length * 2 >= check.length;
}

/** Every word of `said` is part of `request`: no word of its own, such as "decision" or "ADR". */
export function saidWithin(said: string, request: string): boolean {
  const inside = new Set(words(request));
  return words(said).every((w) => inside.has(w));
}

export function groundTidy(index: TidyIndex, text: string): TidyGrounding {
  const terms = [...new Set(content(words(text)))].slice(0, 60);
  const exact = exactHits(index, text, terms);
  const exclude = pathsIn(exact);
  const message = new Set(words(text));
  const exactAdrs = new Set(typedAdrNumbers(text).map((a) => a.number));

  return {
    exact,
    shortlist: shortlistFor(index, text, terms, exclude),
    resolve(picks) {
      const out: TidyRefs = { refs: [...exact.refs], choices: [...exact.choices], superseded: [...exact.superseded] };
      const bySaid = new Map<string, { said: string; docs: TidyDoc[] }>();
      const taken = pathsIn(exact);
      for (const pick of picks) {
        const doc = index.get(pick.path);
        if (!doc || taken.has(doc.path) || !heSaid(pick.said, message)) continue;
        // A number he typed was looked up; the model does not get to read it differently.
        if (typedAdrNumbers(pick.said).some((a) => exactAdrs.has(a.number))) continue;
        if (!fs.existsSync(path.join(index.root, doc.file))) continue;
        taken.add(doc.path);
        const key = words(pick.said).join(" ");
        const group = bySaid.get(key) ?? { said: pick.said, docs: [] };
        group.docs.push(doc);
        bySaid.set(key, group);
      }
      for (const { said, docs } of bySaid.values()) {
        const current = docs.filter((d) => !d.superseded);
        if (!current.length) {
          if (out.superseded.length < TIDY_SUPERSEDED_MAX) out.superseded.push(supersededChip(index, docs[0]));
        } else if (current.length === 1) {
          if (out.refs.length < TIDY_REFS_MAX) out.refs.push(tidyRefChip(current[0]));
        } else if (out.choices.length < TIDY_CHOICES_MAX) {
          out.choices.push({ id: `r${out.choices.length + 1}`, said, options: current.slice(0, TIDY_CHOICE_OPTIONS_MAX).map(tidyRefChip) });
        }
      }
      return out;
    }
  };
}

/** The references of a send: only paths the index knows, that exist and are current. */
export function resolveTidyRefPaths(index: TidyIndex, paths: readonly string[]): TidyRefChip[] {
  const out: TidyRefChip[] = [];
  for (const p of paths) {
    const doc = index.get(p);
    if (!doc || doc.superseded || out.some((r) => r.path === p) || !fs.existsSync(path.join(index.root, doc.file))) continue;
    out.push(tidyRefChip(doc));
    if (out.length >= TIDY_REFS_MAX + TIDY_CHOICES_MAX) break;
  }
  return out;
}

export type { TidyRefChip, TidyRefChoice, TidyRefs, TidySupersededChip };
