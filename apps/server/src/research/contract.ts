/**
 * The output contract (ADR 0044): the hub appends it to every prompt, so Gemini writes a
 * report agents can use directly, and `parseClaims` reads its claims table back.
 */

export const CONTRACT_HEADING = "Report format (required)";
export const BRIEF_HEADING = "What earlier research already settled";

export const OUTPUT_CONTRACT = `## ${CONTRACT_HEADING}

Write the report with exactly these headings, in this order:

1. **Summary**: at most 10 lines.
2. **Findings**
3. **Recommendations**: a numbered list, most valuable first. Each item is one sentence, then why.
4. **Risks and unknowns**
5. **What would change these conclusions**
6. **Claims**: one Markdown table with exactly these columns:

   | ID | Claim or recommendation | Kind | Confidence | Sources |
   |---|---|---|---|---|
   | C01 | ... | recommendation | high | 3, 7 |

   \`Kind\` is \`fact\`, \`recommendation\` or \`risk\`. \`Confidence\` is \`high\`, \`medium\` or \`low\`. \`Sources\` are numbers from the source list. Every ranked recommendation appears in this table.
7. **Sources**: a numbered list with the title, URL and date of each source.

Put charts in as images with a caption.`;

/**
 * The exact text sent to Gemini: the approved prompt, the library brief under its own
 * heading when the repo has ledgers, then the contract.
 */
export function composeResearchPrompt(prompt: string, brief?: string | null): string {
  const parts = [prompt.trim()];
  if (brief?.trim()) parts.push(`## ${BRIEF_HEADING}\n\n${brief.trim()}`);
  parts.push(OUTPUT_CONTRACT);
  return `${parts.join("\n\n")}\n`;
}

/**
 * `buildBrief` from `ops/research/research.mjs` ends with its own "How to report back"
 * section, which the contract replaces; its top-level title goes too. So does its
 * "What to research" section: with no question it asks for "the next improvements worth
 * making to the system", which would compete with the prompt Luka approved above it.
 */
export function briefForPrompt(brief: string): string {
  return brief
    .replace(/^# .*\n+/, "")
    .replace(/^## What to research\n[\s\S]*?(?=^## )/m, "")
    .replace(/\n## How to report back[\s\S]*$/, "")
    .replace(/^## /gm, "### ")
    .trim();
}

export const CLAIM_KINDS = ["fact", "recommendation", "risk"] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];
export const CLAIM_CONFIDENCE = ["high", "medium", "low"] as const;
export type ClaimConfidence = (typeof CLAIM_CONFIDENCE)[number];

export interface ResearchClaim {
  id: string;
  text: string;
  kind: ClaimKind;
  confidence: ClaimConfidence;
  sources: number[];
}

export interface RankedRecommendation {
  rank: number;
  text: string;
  /** Claim IDs named in the item, e.g. "(C03)". */
  claimIds: string[];
}

export interface ClaimsFile {
  claims: ResearchClaim[];
  recommendations: RankedRecommendation[];
  /** Table rows that were left out, with the reason. */
  skipped: string[];
}

export type ClaimsParse = ({ ok: true } & ClaimsFile) | { ok: false; reason: string; recommendations: RankedRecommendation[] };

const EXPECTED_HEADER = ["id", "claim or recommendation", "kind", "confidence", "sources"];
const MAX_CLAIMS = 99;

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** Header text without Markdown emphasis, lowercased. */
function plain(cell: string): string {
  return cell.replace(/[*_`]/g, "").trim().toLowerCase();
}

function isSeparator(line: string): boolean {
  return /^\|?[\s:|-]+\|?$/.test(line.trim()) && line.includes("-");
}

/** The numbered list under the Recommendations heading. */
export function parseRecommendations(report: string): RankedRecommendation[] {
  const lines = report.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6}\s*(?:\d+\.\s*)?\**\s*recommendations\b/i.test(l.trim()));
  if (start < 0) return [];
  const out: RankedRecommendation[] = [];
  let current: RankedRecommendation | null = null;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line.trim())) break;
    const item = /^\s{0,3}(\d+)[.)]\s+(.+)$/.exec(line);
    if (item) {
      current = { rank: out.length + 1, text: item[2].trim(), claimIds: [] };
      out.push(current);
    } else if (current && line.trim() && /^\s{2,}\S/.test(line)) {
      current.text = `${current.text} ${line.trim()}`;
    } else if (!line.trim()) {
      current = null;
    }
  }
  for (const rec of out) {
    rec.claimIds = [...new Set([...rec.text.matchAll(/\b([A-Z]\d{2,3})\b/g)].map((m) => m[1]))];
  }
  return out;
}

/**
 * Reads the claims table: the first table whose header is exactly the contract's columns.
 * A missing table or wrong columns is a clear miss; bad rows are skipped and listed.
 */
export function parseClaims(report: string): ClaimsParse {
  const recommendations = parseRecommendations(report);
  const lines = report.split(/\r?\n/);
  let header = -1;
  for (let i = 0; i < lines.length - 1; i += 1) {
    if (!lines[i].trim().startsWith("|") || !isSeparator(lines[i + 1])) continue;
    const head = cells(lines[i]).map(plain);
    if (head[0] === "id" && head.some((h) => h.startsWith("claim"))) {
      if (head.length !== EXPECTED_HEADER.length || head.some((h, n) => h !== EXPECTED_HEADER[n])) {
        return {
          ok: false,
          reason: `the claims table has the columns "${head.join(" | ")}", not "${EXPECTED_HEADER.join(" | ")}"`,
          recommendations
        };
      }
      header = i;
      break;
    }
  }
  if (header < 0) return { ok: false, reason: "the report has no claims table", recommendations };

  const claims: ResearchClaim[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(header + 2)) {
    if (!line.trim().startsWith("|")) break;
    const row = cells(line);
    const id = plain(row[0] ?? "").toUpperCase();
    const where = id || `row ${claims.length + skipped.length + 1}`;
    if (row.length !== EXPECTED_HEADER.length) {
      skipped.push(`${where}: ${row.length} columns instead of ${EXPECTED_HEADER.length}`);
      continue;
    }
    const text = row[1].replace(/\s+/g, " ").trim();
    const kind = plain(row[2]);
    const confidence = plain(row[3]);
    const sources = [...row[4].matchAll(/\d+/g)].map((m) => Number(m[0]));
    if (!/^[A-Z]{0,2}\d{1,3}$/.test(id)) skipped.push(`${where}: the ID is not like C01`);
    else if (seen.has(id)) skipped.push(`${where}: the ID is used twice`);
    else if (!text) skipped.push(`${where}: no claim text`);
    else if (!(CLAIM_KINDS as readonly string[]).includes(kind)) skipped.push(`${where}: kind "${kind}" is not fact, recommendation or risk`);
    else if (!(CLAIM_CONFIDENCE as readonly string[]).includes(confidence)) skipped.push(`${where}: confidence "${confidence}" is not high, medium or low`);
    else {
      seen.add(id);
      claims.push({ id, text, kind: kind as ClaimKind, confidence: confidence as ClaimConfidence, sources });
    }
  }
  if (claims.length === 0) {
    return { ok: false, reason: skipped.length ? `no readable rows in the claims table (${skipped[0]})` : "the claims table is empty", recommendations };
  }
  if (claims.length > MAX_CLAIMS) {
    skipped.push(`${claims.length - MAX_CLAIMS} rows after the first ${MAX_CLAIMS} were left out`);
    claims.length = MAX_CLAIMS;
  }
  return { ok: true, claims, recommendations, skipped };
}

/** The Sources section of the report, for `sources.md` when the bot did not save one. */
export function extractSourcesSection(report: string): string | null {
  const m = /^#{1,6}\s*(?:\d+\.\s*)?\**\s*sources\b.*$/im.exec(report);
  if (!m) return null;
  const rest = report.slice(m.index + m[0].length);
  const next = /^#{1,6}\s/m.exec(rest);
  const body = (next ? rest.slice(0, next.index) : rest).trim();
  return body ? `# Sources\n\n${body}\n` : null;
}
