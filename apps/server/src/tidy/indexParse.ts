/**
 * What the Tidy up index (ADR 0061 decision 3) reads out of one file: the title, the record
 * number, the status line, the first paragraph, and whether a later record replaced it. No
 * hand-written frontmatter or aliases: this works on the files as they are.
 */

/** Zero-width, soft-hyphen and bidi characters: they can hide text from him but not from a model. */
const INVISIBLE = /\u034F|[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;

export function stripInvisible(text: string): string {
  return text.replace(INVISIBLE, "");
}

export interface ParsedRecord {
  /** Set for one record inside a decision log: "ADR-032" as the heading writes it. */
  anchor?: string;
  title: string;
  adr: number | null;
  /** The status line's text, or "". */
  status: string;
  /** The record says itself that all of it was replaced. */
  superseded: boolean;
  /** The number of the record that replaced it, when its own status names one. */
  supersededBy: number | null;
  /** Records this one replaces as a whole ("Supersedes ADR 0056 and …"). */
  supersedes: number[];
  paragraph: string;
  /** What it decided, one statement each. Empty for a record that is not in force. */
  decisions: ParsedDecision[];
  /** Single decisions of other records this one changes ("Amends ADR 0047 decisions 6, 7 and 9"). */
  changes: { adr: number; decisions: string[] }[];
}

export interface ParsedDecision {
  /** Its number in the record's own list or table, or "" when it has none. */
  n: string;
  text: string;
}

const PARAGRAPH_MAX = 400;
const TITLE_MAX = 160;
const STATUS_MAX = 300;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Markdown syntax off a line of prose. */
function plain(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** "0061. Tidy up" and "ADR 0038 — Tidy up" are both titled "Tidy up". */
function bareTitle(heading: string): string {
  const title = plain(heading).replace(/^(?:ADR[- ]?)?0*\d{1,4}\s*(?:[.:]|\s[—–-])\s*/i, "");
  return clip(title, TITLE_MAX);
}

const STATUS_LINE = /^\s*(?:[-*]\s+)?\*{0,2}status\*{0,2}\s*:\*{0,2}\s*(.+)$/i;
/** An ADR header that states its status in a sentence: "Accepted 2026-12-10 by Luka …". */
const STATUS_SENTENCE = /^(?:accepted|proposed|rejected|superseded|deprecated)\b.*$/i;

/**
 * True only when the whole record was replaced. "Decision 1 superseded by ADR 0013" and
 * "partially superseded by" leave it current, so a clause has to start with the verb.
 */
export function supersededByStatus(status: string): { superseded: boolean; by: number | null } {
  const text = plain(status);
  for (const clause of text.split(/[.;()]|\s[—–]\s/)) {
    const m = /^\s*(?:accepted,?\s+)?(superseded|replaced|deprecated|withdrawn)\b(.*)$/i.exec(clause);
    if (!m) continue;
    const by = /\bby\s+(?:ADR[- ]?)?0*(\d{1,4})\b/i.exec(m[2]);
    return { superseded: true, by: by ? Number(by[1]) : null };
  }
  return { superseded: false, by: null };
}

/**
 * The records a header replaces as a whole: the number follows the verb directly and nothing
 * narrows it. "Supersedes the dispatch … in ADR 0055" and "supersedes ADR 0047 decision 6"
 * leave the old record current.
 */
export function supersedesWhole(header: string): number[] {
  const out: number[] = [];
  const text = header.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]+/g, "");
  const re = /\b(?:supersedes|replaces)\s+ADR[- ]?0*(\d{1,4})(?=\s*(?:[.;,)]|$|and\b|entirely\b|in full\b))/gim;
  for (const m of text.matchAll(re)) out.push(Number(m[1]));
  return [...new Set(out)];
}

/** The first paragraph of prose: no heading, table, list, quote or code. */
function firstParagraph(lines: readonly string[]): string {
  let fenced = false;
  let comment = false;
  const found: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (/^(```|~~~)/.test(t)) {
      fenced = !fenced;
      if (found.length) break;
      continue;
    }
    if (fenced) continue;
    if (t.startsWith("<!--")) comment = !t.includes("-->");
    else if (comment) comment = !t.includes("-->");
    else if (!t) {
      if (found.length) break;
    } else if (/^(#|\||>|---|===|<)/.test(t) || STATUS_LINE.test(t) || /^(?:[-*+]|\d+\.)\s/.test(t) || STATUS_SENTENCE.test(t)) {
      if (found.length) break;
    } else found.push(t);
  }
  return clip(plain(found.join(" ")), PARAGRAPH_MAX);
}

function statusOf(header: readonly string[]): string {
  for (const line of header) {
    const m = STATUS_LINE.exec(line);
    if (m) return clip(plain(m[1]), STATUS_MAX);
  }
  for (const line of header.slice(0, 12)) {
    const t = line.trim();
    if (STATUS_SENTENCE.test(t)) return clip(plain(t), STATUS_MAX);
  }
  return "";
}

const DECISION_HEADING = /^#{2,4}\s.*\bdecisions?\b/i;
/** Sections that only sound like one: what was left open or weighed is not decided. */
const NOT_DECIDED = /\b(open|parked|pending|considered|alternatives?|options?|questions?)\b/i;
const IN_FORCE = /^(?:\*{0,2})(?:accepted|active|extended|amended|approved)\b/i;
const DECISION_MAX = 320;
const DECISIONS_MAX = 80;

const numbersIn = (text: string) => text.match(/\b\d{1,2}[a-z]?\b/g) ?? [];

/** "decisions 6, 7 and 9", "Decision 4b": the numbers, as written. */
const DECISION_LIST = String.raw`decisions?\s+((?:\d{1,2}[a-z]?)(?:\s*(?:,|and|&|to)\s*\d{1,2}[a-z]?)*)`;

/** The decisions of this record its own header says a later one changed. */
function changedByStatus(header: string): string[] {
  const out: string[] = [];
  for (const clause of plain(header).split(/[.;()](?=\s|$)/)) {
    if (!/\b(superseded|replaced|amended|reversed|withdrawn)\b/i.test(clause) || /\b(supersedes|replaces|amends|reverses)\b/i.test(clause)) continue;
    const own = new RegExp(`^[^A-Z]*\\b${DECISION_LIST}`, "i").exec(clause);
    if (own) out.push(...numbersIn(own[1]));
  }
  return [...new Set(out)];
}

/** "Amends: ADR 0047 decisions 6, 7 and 9", "Reverses ADR 0014 decision 7". */
export function changesDecisions(header: string): ParsedRecord["changes"] {
  const out: ParsedRecord["changes"] = [];
  for (const line of header.split("\n").map(plain)) {
    if (!/\b(amends?|supersedes|replaces|reverses)\b/i.test(line)) continue;
    for (const m of line.matchAll(new RegExp(String.raw`\bADR[- ]?0*(\d{1,4})(?:'s)?\s*\(?\s*` + DECISION_LIST, "gi"))) {
      out.push({ adr: Number(m[1]), decisions: numbersIn(m[2]) });
    }
  }
  return out;
}

/** A long statement in pieces of a few sentences, so a search finds the one that matters. */
function pieces(text: string): string[] {
  const out: string[] = [];
  for (const sentence of plain(text).split(/(?<=[.;!?])\s+(?=\S)/)) {
    const last = out[out.length - 1];
    if (last !== undefined && last.length + sentence.length < DECISION_MAX) out[out.length - 1] = `${last} ${sentence}`;
    else out.push(clip(sentence, DECISION_MAX));
  }
  return out.filter((p) => p.length > 15);
}

/** The statements under a record's decision headings: table rows, list items and paragraphs. */
export function decisionsOf(lines: readonly string[]): ParsedDecision[] {
  const items: { n: string; text: string }[] = [];
  let inside = 0;
  let fenced = false;
  let current: { n: string; text: string } | null = null;
  // Inside the "**Decision:**" bullet of a record in a log, with its own numbered points.
  let bullet = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const heading = /^(#{1,6})\s/.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (DECISION_HEADING.test(line) && !NOT_DECIDED.test(line)) inside = level;
      else if (level <= inside) inside = 0;
      current = null;
      bullet = false;
      continue;
    }
    const log = /^[-*]\s+\*\*Decisions?\b[^*]*\*\*:?\s*(.*)$/i.exec(line);
    if (log) {
      bullet = true;
      current = null;
      if (log[1]) items.push((current = { n: "", text: log[1] }));
      continue;
    }
    if (bullet || !inside) {
      if (!/^\s{2,}\S/.test(line)) bullet = false;
      else if (bullet) {
        const point = /^\s{2,3}(?:(\d{1,2})\.|[-*])\s+(.+)$/.exec(line);
        if (point) items.push((current = { n: point[1] ?? "", text: point[2] }));
        else if (current) current.text += ` ${line.trim().replace(/^[-*]\s+/, "")}`;
      }
      if (bullet || !inside) continue;
    }
    const t = line.trim();
    if (!t) {
      if (current && !/^\d/.test(current.n)) current = null;
      continue;
    }
    if (t.startsWith("|")) {
      const cells = t.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      current = null;
      if (/^:?-+:?$/.test(cells[0]) || /^(#|id|topic|area)$/i.test(cells[0]) || cells.length < 2) continue;
      const numbered = /^[A-Z]?\d{1,2}[a-z]?$/i.test(cells[0]);
      const [topic, ...said] = numbered ? cells.slice(1) : cells;
      items.push({ n: numbered ? cells[0] : "", text: said.length ? `${topic}: ${said[0]}` : topic });
      continue;
    }
    const item = /^(?:(\d{1,2})\.|[-*])\s+(.+)$/.exec(t);
    const nested = /^\s{2,}/.test(line) && current !== null;
    if (item && !nested) {
      // The header lines of a record ("- Status: …") are not decisions.
      if (/^\*{0,2}(date|status|deciders?|plan|report|amends|builds on|related)\b.{0,3}:/i.test(item[2])) continue;
      items.push((current = { n: item[1] ?? "", text: item[2] }));
    } else if (current) current.text += ` ${t.replace(/^[-*]\s+/, "")}`;
    else items.push((current = { n: "", text: t }));
  }
  // "_Superseded by ADR 0013: …_" written behind the point itself.
  const inForce = items.filter(({ text }) => !/(?<![a-z])(?:superseded|replaced|reversed|amended)\s+by\W{0,3}ADR\b/i.test(text));
  return inForce.flatMap(({ n, text }) => pieces(text).map((piece) => ({ n, text: piece }))).slice(0, DECISIONS_MAX);
}

function record(title: string, adr: number | null, body: readonly string[], header: readonly string[]): ParsedRecord {
  const status = statusOf(header);
  const own = supersededByStatus(status);
  const changed = new Set(changedByStatus(header.join("\n")));
  // No status line at all is how some accepted records are written; "Proposed" is not in force.
  const decided = adr !== null && !own.superseded && (!status || IN_FORCE.test(status));
  return {
    title,
    adr,
    status,
    superseded: own.superseded,
    supersededBy: own.by,
    supersedes: supersedesWhole(header.join("\n")),
    paragraph: firstParagraph(body),
    decisions: decided ? decisionsOf(body).filter((d) => !d.n || !changed.has(d.n)) : [],
    changes: adr !== null ? changesDecisions(header.join("\n")) : []
  };
}

/** The record number a path carries: `docs/adr/0061-…md`, `decisions/12-x.md`, `ADR-007.md`. */
export function adrNumberOfPath(file: string): number | null {
  const m = /(?:^|\/)(?:adr|adrs|decisions)\/0*(\d{1,4})[-_.]/i.exec(file) ?? /(?:^|\/)adr[-_ ]?0*(\d{1,4})\b[^/]*\.mdx?$/i.exec(file);
  return m ? Number(m[1]) : null;
}

const LOG_HEADING = /^(#{2,4})\s+(ADR[- ]?0*(\d{1,4}))\s*(?:[:.]|\s[—–-])\s*(.+)$/i;

/** A Markdown file as records: the file itself first, then each record of a decision log. */
export function parseMarkdown(file: string, content: string): ParsedRecord[] {
  const lines = stripInvisible(content).split(/\r?\n/);
  let fenced = false;
  let h1 = "";
  const sections: { at: number; level: number; anchor: string; adr: number; title: string }[] = [];
  const headings: { at: number; level: number }[] = [];
  lines.forEach((line, at) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) return;
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (!heading) return;
    headings.push({ at, level: heading[1].length });
    if (heading[1].length === 1 && !h1) h1 = heading[2];
    const log = LOG_HEADING.exec(line);
    if (log) sections.push({ at, level: log[1].length, anchor: log[2], adr: Number(log[3]), title: bareTitle(log[4]) });
  });
  const firstSection = headings.find((h) => h.level >= 2)?.at ?? lines.length;
  const header = lines.slice(0, Math.min(firstSection, 40));
  const title = h1 ? bareTitle(h1) : (file.split("/").pop() ?? file).replace(/\.mdx?$/i, "");
  const out = [record(title, adrNumberOfPath(file), lines, header)];
  // One heading that starts with "ADR 7" is a note about it; two or more make a log.
  if (sections.length >= 2) {
    for (const s of sections) {
      const end = headings.find((h) => h.at > s.at && h.level <= s.level)?.at ?? lines.length;
      const body = lines.slice(s.at + 1, end);
      out.push({ ...record(s.title, s.adr, body, body.slice(0, 12)), anchor: s.anchor });
    }
  }
  return out;
}
