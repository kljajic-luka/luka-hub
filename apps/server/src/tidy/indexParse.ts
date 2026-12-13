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

function record(title: string, adr: number | null, body: readonly string[], header: readonly string[]): ParsedRecord {
  const status = statusOf(header);
  const own = supersededByStatus(status);
  return {
    title,
    adr,
    status,
    superseded: own.superseded,
    supersededBy: own.by,
    supersedes: supersedesWhole(header.join("\n")),
    paragraph: firstParagraph(body)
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
