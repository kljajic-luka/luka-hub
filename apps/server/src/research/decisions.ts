import fs from "node:fs";
import path from "node:path";
import type { InteractiveQuestion } from "../distill.js";
import type { ClaimsFile } from "./contract.js";
import { parseAreaTable } from "./service.js";
import type { ResearchRunRecord } from "./store.js";

/**
 * Decision cards, ledger updates, and first-report library README helpers (ADR 0044,
 * decisions 7 & 9).
 */

export const MAX_DECISION_CARDS = 5;

export interface DecisionCandidate {
  ledgerId: string;
  reportClaimId?: string;
  text: string;
  kind: string;
  confidence: string;
}

interface ParsedLedgerRow {
  id: string;
  recommendation: string;
  status: string;
  evidence: string;
}

function splitCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
}

function escapeCell(text: string): string {
  return text.replace(/\s*\r?\n\s*/g, " ").replace(/\|/g, "\\|").trim();
}

function parseLedgerRows(ledgerText: string): ParsedLedgerRow[] {
  const rows: ParsedLedgerRow[] = [];
  let inClaims = false;
  for (const line of ledgerText.split(/\r?\n/)) {
    const h = /^##\s+(.+)$/.exec(line.trim());
    if (h) {
      inClaims = h[1].trim().toLowerCase() === "claims";
      continue;
    }
    if (!inClaims || !line.trim().startsWith("|")) continue;
    if (/^\|?[\s:|-]+\|?$/.test(line.trim())) continue;
    const cols = splitCells(line);
    if (cols.length < 4 || cols[0].toLowerCase() === "id") continue;
    rows.push({ id: cols[0], recommendation: cols[1], status: cols[2], evidence: cols[3] });
  }
  return rows;
}

/**
 * Picks up to 5 top recommendations from a landed folder, mapped to their exact ledger IDs
 * (`<prefix>01`...). Ranked recommendations come first, then remaining `recommendation` claims.
 */
export function topRecommendationsForDecision(stagedDir: string): DecisionCandidate[] {
  const claimsPath = path.join(stagedDir, "claims.json");
  const ledgerPath = path.join(stagedDir, "ledger.md");
  const ledgerText = fs.existsSync(ledgerPath) ? fs.readFileSync(ledgerPath, "utf8") : "";
  const ledgerRows = parseLedgerRows(ledgerText);

  if (!fs.existsSync(claimsPath)) {
    return ledgerRows.slice(0, MAX_DECISION_CARDS).map((r) => ({
      ledgerId: r.id,
      text: r.recommendation,
      kind: "recommendation",
      confidence: "medium"
    }));
  }

  let claimsData: ClaimsFile;
  try {
    claimsData = JSON.parse(fs.readFileSync(claimsPath, "utf8")) as ClaimsFile;
  } catch {
    return [];
  }

  const reportIdToLedger = new Map<string, ParsedLedgerRow>();
  for (const row of ledgerRows) {
    const m = /\bReport\s+([A-Z]{1,2}\d{1,3})\s*:/i.exec(row.evidence);
    if (m) reportIdToLedger.set(m[1].toUpperCase(), row);
  }

  const picked: DecisionCandidate[] = [];
  const seenLedgerIds = new Set<string>();
  const addCandidate = (candidate: DecisionCandidate) => {
    if (picked.length >= MAX_DECISION_CARDS || seenLedgerIds.has(candidate.ledgerId)) return;
    seenLedgerIds.add(candidate.ledgerId);
    picked.push(candidate);
  };

  for (const rec of claimsData.recommendations ?? []) {
    const claimId = rec.claimIds?.[0]?.toUpperCase();
    const byId = claimId ? reportIdToLedger.get(claimId) : undefined;
    const claimMeta = claimId ? claimsData.claims.find((c) => c.id.toUpperCase() === claimId) : undefined;
    if (byId) {
      addCandidate({
        ledgerId: byId.id,
        reportClaimId: claimId,
        text: rec.text,
        kind: claimMeta?.kind ?? "recommendation",
        confidence: claimMeta?.confidence ?? "medium"
      });
    }
  }

  for (const claim of claimsData.claims ?? []) {
    if (claim.kind !== "recommendation") continue;
    const row = reportIdToLedger.get(claim.id.toUpperCase());
    if (!row) continue;
    addCandidate({
      ledgerId: row.id,
      reportClaimId: claim.id,
      text: claim.text,
      kind: claim.kind,
      confidence: claim.confidence
    });
  }

  if (picked.length === 0) {
    for (const claim of claimsData.claims ?? []) {
      const row = reportIdToLedger.get(claim.id.toUpperCase());
      if (!row) continue;
      addCandidate({
        ledgerId: row.id,
        reportClaimId: claim.id,
        text: claim.text,
        kind: claim.kind,
        confidence: claim.confidence
      });
    }
  }

  return picked;
}

export function buildDecisionCardsPrompt(input: {
  run: ResearchRunRecord;
  stagedDir: string;
  needsRepoReadme: boolean;
  repoName: string;
  topRecs: readonly DecisionCandidate[];
}): string {
  const reportFile = path.join(input.stagedDir, "report.md");
  const lines: string[] = [
    `Deep Research report landed: "${input.run.title}"`,
    `Staged folder: ${input.stagedDir}`,
    `Report file: ${reportFile}`,
    ""
  ];

  if (input.topRecs.length > 0) {
    lines.push("Top recommendations from the report (use these exact ledger IDs as question `id` values):");
    for (const rec of input.topRecs) {
      lines.push(`- ${rec.ledgerId}${rec.reportClaimId ? ` (report ${rec.reportClaimId})` : ""} [${rec.confidence}]: ${rec.text}`);
    }
    lines.push("");
    lines.push("Write a concise 3–5 bullet summary of the report for Luka, then end with a single `hub-questions` block containing one decision card per recommendation above (at most 5), with Adopt / Park / Reject:");
    lines.push("```hub-questions");
    lines.push("[");
    lines.push("  {");
    lines.push(`    "id": "${input.topRecs[0].ledgerId}",`);
    lines.push(`    "question": "[${input.topRecs[0].ledgerId}] Concise summary of the recommendation?",`);
    lines.push('    "multiSelect": false,');
    lines.push('    "options": [');
    lines.push('      { "label": "Adopt", "reason": "Why this is worth adopting now", "recommended": true },');
    lines.push('      { "label": "Park (Reopen when: <concrete trigger>)", "reason": "Reopen when: <concrete trigger>" },');
    lines.push('      { "label": "Reject", "reason": "Concrete reason to skip" }');
    lines.push("    ]");
    lines.push("  }");
    lines.push("]");
    lines.push("```");
    lines.push("Rules: keep the exact ledger ID (`P01`, etc.) as each question's `id`; put the strongest option first with `recommended: true`; propose a concrete reopen trigger on every `Park` option.");
  } else {
    lines.push("The claims table in the report did not parse automatically.");
    lines.push("Read `report.md` at the path above, draft a concise summary for Luka, and:");
    lines.push(`1. Output a \`hub-research-ledger\` fenced block with 4-column Markdown rows using prefix \`${input.run.ledgerPrefix ?? "R"}\` (\`${input.run.ledgerPrefix ?? "R"}01\`, \`${input.run.ledgerPrefix ?? "R"}02\`, ...):`);
    lines.push("```hub-research-ledger");
    lines.push(`| ${input.run.ledgerPrefix ?? "R"}01 | <recommendation> | open | Drafted from report. Not checked against the code yet. |`);
    lines.push("```");
    lines.push("2. End with a `hub-questions` block of up to 5 Adopt / Park / Reject cards whose `id` values match those ledger IDs.");
  }

  if (input.needsRepoReadme) {
    lines.push("");
    lines.push(
      `This is the first report in \`${input.repoName}\` (\`docs/research/README.md\` does not exist yet). Include a \`hub-research-readme\` fenced block containing a complete \`docs/research/README.md\` with a repo-appropriate \`| Area | What goes there |\` table (it MUST include \`\` \`${input.run.area}\` \`\`) and the \`| Report | Date | Area | Depth | About |\` report index header so the hub can commit it in the same docs PR.`
    );
  }

  return lines.join("\n");
}

/** Extracts and strips optional `hub-research-readme` and `hub-research-ledger` blocks. */
export function extractResearchLandingBlocks(text: string): {
  cleanedText: string;
  readmeMarkdown: string | null;
  ledgerRowsMarkdown: string | null;
} {
  let readmeMarkdown: string | null = null;
  let ledgerRowsMarkdown: string | null = null;
  let cleanedText = text;

  const extractBlock = (tag: string, onFound: (inner: string) => void) => {
    const re = new RegExp(`(\`{3,})${tag}[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n\\1[ \\t]*`, "gi");
    cleanedText = cleanedText.replace(re, (_match, _fence, inner: string) => {
      onFound(inner.trim());
      return "";
    });
  };

  extractBlock("hub-research-readme", (inner) => {
    if (inner) readmeMarkdown = `${inner}\n`;
  });
  extractBlock("hub-research-ledger", (inner) => {
    if (inner) ledgerRowsMarkdown = inner;
  });

  cleanedText = cleanedText.replace(/\n{3,}/g, "\n\n").trim();
  return { cleanedText, readmeMarkdown, ledgerRowsMarkdown };
}

/** Checks that a drafted `docs/research/README.md` has the index header and the run's area. */
export function validateRepoResearchReadme(readme: string, requiredArea: string): boolean {
  const hasIndex = /^\|\s*Report\s*\|/m.test(readme);
  const areas = parseAreaTable(readme);
  return hasIndex && areas.includes(requiredArea);
}

export function buildDefaultRepoResearchReadme(repoName: string, areas: readonly string[]): string {
  const uniqueAreas = [...new Set(areas)].filter((a) => /^[a-z]+$/.test(a));
  const areaRows = (uniqueAreas.length > 0 ? uniqueAreas : ["strategy", "ux", "infra"]).map(
    (area) => `| \`${area}\` | Research reports for ${area} in ${repoName} |`
  );
  return [
    `# Research Library — ${repoName}`,
    "",
    "| Report | Date | Area | Depth | About |",
    "|---|---|---|---|---|",
    "",
    "## Areas (ADR 0044)",
    "",
    "| Area | What goes there |",
    "|---|---|",
    ...areaRows,
    "",
    "## Statuses",
    "",
    "| Status | Meaning |",
    "|---|---|",
    "| `open` | Suggested, waiting for decision or implementation |",
    "| `built` | Implemented in code and verified |",
    "| `partial` | Partially implemented (`Missing:` explains the gap) |",
    "| `parked` | Deferred (`Reopen when:` gives the trigger) |",
    "| `rejected` | Declined with rationale |",
    ""
  ].join("\n");
}

/** Inserts agent-drafted 4-column claim rows into an empty fallback `ledger.md`. */
export function populateFallbackLedgerRows(ledgerText: string, rowsMarkdown: string): string {
  const parsedRows = rowsMarkdown
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|") && !/^\|?[\s:|-]+\|?$/.test(l))
    .map(splitCells)
    .filter((cols) => cols.length >= 4 && /^[A-Z]{1,2}\d{2}$/.test(cols[0].toUpperCase()));

  if (parsedRows.length === 0) return ledgerText;

  const formatted = parsedRows.map(
    ([id, claim, status, evidence]) =>
      `| ${id.toUpperCase()} | ${escapeCell(claim)} | ${["built", "partial", "open", "parked", "rejected"].includes(status.toLowerCase()) ? status.toLowerCase() : "open"} | ${escapeCell(evidence || "Drafted from report.")} |`
  );

  const lines = ledgerText.split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => /^\|\s*ID\s*\|\s*Recommendation\s*\|/i.test(l.trim()));
  if (headerIdx < 0 || headerIdx + 1 >= lines.length) return ledgerText;

  // Replace only when no claim rows exist yet.
  let endIdx = headerIdx + 2;
  while (endIdx < lines.length && lines[endIdx].trim().startsWith("|")) endIdx += 1;
  if (endIdx > headerIdx + 2) return ledgerText;

  lines.splice(headerIdx + 2, 0, ...formatted);
  return lines.join("\n");
}

export type ParsedDecision =
  | { choice: "adopt" }
  | { choice: "park"; trigger: string }
  | { choice: "reject"; reason: string };

export function parseDecisionAnswer(answerText: string, question?: InteractiveQuestion): ParsedDecision | null {
  const raw = answerText.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const matchedOpt = question?.options.find((o) => o.label.trim().toLowerCase() === lower);
  const optReason = matchedOpt?.reason?.trim();

  if (lower === "adopt" || /^adopt\b/.test(lower)) {
    return { choice: "adopt" };
  }

  if (lower === "park" || /^park\b/.test(lower)) {
    const fromLabel = /reopen when\s*:\s*([^)]+)/i.exec(raw)?.[1]?.trim();
    const fromReason = optReason ? optReason.replace(/^reopen when\s*:\s*/i, "").trim() : undefined;
    const trigger = fromLabel || fromReason || "priority shifts";
    return { choice: "park", trigger };
  }

  if (lower === "reject" || /^reject\b/.test(lower)) {
    const fromLabel = /^reject\s*[:\-–(]\s*([^)]+)\)?$/i.exec(raw)?.[1]?.trim();
    const reason = fromLabel || (optReason && optReason.length >= 10 ? optReason : "") || "Declined by Luka during report review";
    return { choice: "reject", reason };
  }

  return null;
}

/**
 * Updates `ledger.md` rows matching Luka's Adopt / Park / Reject taps (ADR 0044 decision 7):
 * - Adopt → stays `open`, evidence notes `Adopted <date>, not built.`
 * - Park → `parked`, evidence notes `Reopen when: <trigger>.`
 * - Reject → `rejected`, evidence notes `Rejected <date>: <reason>.`
 */
export function applyResearchDecisionsToLedger(
  ledgerText: string,
  input: {
    questions: readonly InteractiveQuestion[];
    answers: Record<string, string | string[]>;
    date: string;
  }
): { updatedText: string; changedIds: string[]; adoptedIds: string[] } {
  const byId = new Map<string, ParsedDecision>();
  for (const q of input.questions) {
    const ans = input.answers[q.id];
    const text = Array.isArray(ans) ? ans[0] ?? "" : ans ?? "";
    const parsed = parseDecisionAnswer(text, q);
    if (parsed) byId.set(q.id.toUpperCase(), parsed);
  }
  if (byId.size === 0) return { updatedText: ledgerText, changedIds: [], adoptedIds: [] };

  const changedIds: string[] = [];
  const adoptedIds: string[] = [];
  let inClaims = false;
  const lines = ledgerText.split(/\r?\n/);

  const out = lines.map((line) => {
    const h = /^##\s+(.+)$/.exec(line.trim());
    if (h) {
      inClaims = h[1].trim().toLowerCase() === "claims";
      return line;
    }
    if (!inClaims || !line.trim().startsWith("|") || /^\|?[\s:|-]+\|?$/.test(line.trim())) {
      return line;
    }
    const cols = splitCells(line);
    if (cols.length < 4) return line;
    const id = cols[0].toUpperCase();
    const decision = byId.get(id);
    if (!decision) return line;

    const cleanPrev = cols[3]
      .replace(/^Adopted \d{4}-\d{2}-\d{2}, not built\.\s*/i, "")
      .replace(/^Reopen when:[^.]+\.\s*/i, "")
      .replace(/^Rejected \d{4}-\d{2}-\d{2}:[^.]+\.\s*/i, "")
      .trim();

    let nextStatus = cols[2];
    let nextEvidence = cols[3];
    if (decision.choice === "adopt") {
      nextStatus = "open";
      nextEvidence = cleanPrev ? `Adopted ${input.date}, not built. ${cleanPrev}` : `Adopted ${input.date}, not built.`;
      adoptedIds.push(id);
    } else if (decision.choice === "park") {
      nextStatus = "parked";
      nextEvidence = cleanPrev ? `Reopen when: ${decision.trigger}. ${cleanPrev}` : `Reopen when: ${decision.trigger}.`;
    } else {
      nextStatus = "rejected";
      nextEvidence = cleanPrev ? `Rejected ${input.date}: ${decision.reason}. ${cleanPrev}` : `Rejected ${input.date}: ${decision.reason}.`;
    }
    changedIds.push(id);
    return `| ${cols[0]} | ${escapeCell(cols[1])} | ${nextStatus} | ${escapeCell(nextEvidence)} |`;
  });

  return { updatedText: out.join("\n"), changedIds, adoptedIds };
}
