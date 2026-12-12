import { checkCoreCap, CORE_MAX_CHARS, CORE_MAX_LINES, CORE_MAX_TOKENS, type BrainTopic } from "./brainCore.js";
import { quoteWords } from "./capture.js";
import { isProvisionalExpired, isoDay, type ProvisionalRecord } from "./provisional.js";
import { parseCoreRecords } from "./resolver.js";

/**
 * The Sunday read-only lint (ADR 0042 decision 10, ledger P12): one report of what needs a look,
 * written to `review/lint-report.md`. It never edits a record; Luka acts in the digest or by hand.
 * No model: every check is plain code, so the same brain gives the same report.
 *
 *   contradictions       records classed CON or TENSION still waiting, and ids used twice
 *   stale                claims older than 90 days with no newer verification
 *   expired              provisional records past their 21 days still in place
 *   caps                 core.md over its cap, or within 10% of it
 *   promotions           the same lesson in 2 repos within 14 days: a global candidate
 */

export const STALE_AFTER_DAYS = 90;
export const PROMOTION_WINDOW_DAYS = 14;
export const PROMOTION_MIN_REPOS = 2;
export const PROMOTION_SIMILARITY = 0.35;
/** Warn before the cap, so a growing core is seen before it is refused. */
export const CORE_NEAR_CAP = 0.9;

export interface RepoLesson {
  repo: string;
  /** `YYYY-MM-DD`. */
  date: string;
  text: string;
}

export interface LintInput {
  now: Date;
  core: string;
  topics: Array<Pick<BrainTopic, "relPath" | "title" | "meta">>;
  /** Provisional and confirmed records, cloud-safe and local-only. */
  records: ProvisionalRecord[];
  repoLessons?: RepoLesson[];
}

export interface LintFinding {
  check: "contradiction" | "stale" | "expired" | "cap" | "promotion";
  /** Record id, core id or file path. */
  ref: string;
  line: string;
  /** Local-only records are named by id only; their words stay out of the report. */
  localOnly?: boolean;
}

export interface LintReport {
  generatedAt: string;
  findings: LintFinding[];
  counts: Record<LintFinding["check"], number>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The last day a `YYYY-MM` or `YYYY-MM-DD` date covers, as a Date (UTC). */
export function dateEnd(date: string): Date | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return new Date(`${date}T00:00:00Z`);
  const m = /^(\d{4})-(\d{2})$/.exec(date);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]), 0));
}

function ageDays(date: string, now: Date): number | null {
  const d = dateEnd(date);
  return d ? Math.floor((now.getTime() - d.getTime()) / DAY_MS) : null;
}

/** `core.md`'s own `last verified YYYY-MM-DD` header, when it has one. */
export function coreLastVerified(core: string): string | undefined {
  return /last verified (\d{4}-\d{2}-\d{2})/i.exec(core)?.[1];
}

function laterDate(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return (dateEnd(a)?.getTime() ?? 0) >= (dateEnd(b)?.getTime() ?? 0) ? a : b;
}

function contentWords(text: string): Set<string> {
  return new Set(quoteWords(text).filter((w) => w.length > 3));
}

function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both);
}

function short(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Reads `- YYYY-MM-DD: text` lines from a `docs/LESSONS.md`. */
export function parseLessons(repo: string, text: string): RepoLesson[] {
  const out: RepoLesson[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^-\s*(\d{4}-\d{2}-\d{2}):\s*(.+)$/.exec(line.trim());
    if (m) out.push({ repo, date: m[1], text: m[2] });
  }
  return out;
}

export function lintBrain(input: LintInput): LintReport {
  const { now } = input;
  const findings: LintFinding[] = [];
  const name = (r: ProvisionalRecord) => (r.sensitivity === "local_only" ? r.id : `${r.id} "${short(r.title, 60)}"`);
  const local = (r: ProvisionalRecord) => (r.sensitivity === "local_only" ? { localOnly: true } : {});

  // Contradictions: what the resolver flagged and Luka has not settled yet.
  for (const r of input.records) {
    const cls = r.resolution?.class;
    if ((r.status ?? "provisional") === "provisional" && (cls === "CON" || cls === "TENSION")) {
      findings.push({
        check: "contradiction",
        ref: r.id,
        line: `${name(r)} ${cls === "CON" ? "contradicts" : "pulls against"} ${r.resolution?.target ?? "a record"}; waiting in the digest.`,
        ...local(r)
      });
    }
  }
  const coreRecords = parseCoreRecords(input.core).filter((c) => c.labeled);
  const ids = new Map<string, number>();
  for (const id of [...coreRecords.map((c) => c.id), ...input.records.map((r) => r.id)]) ids.set(id, (ids.get(id) ?? 0) + 1);
  for (const [id, n] of ids) {
    if (n > 1) findings.push({ check: "contradiction", ref: id, line: `The id ${id} is used ${n} times; one of them is out of date.` });
  }

  // Stale: older than 90 days with nothing newer saying it still holds.
  const verified = coreLastVerified(input.core);
  for (const c of coreRecords) {
    const age = ageDays(laterDate(c.date, verified) ?? c.date, now);
    if (age !== null && age > STALE_AFTER_DAYS) {
      findings.push({ check: "stale", ref: c.id, line: `core.md ${c.id} (${c.date}) has not been verified for ${age} days: still true?` });
    }
  }
  for (const t of input.topics) {
    const reviewBy = t.meta.review_by ?? undefined;
    if (reviewBy && /^\d{4}-\d{2}-\d{2}$/.test(reviewBy) && isoDay(now) > reviewBy) {
      findings.push({ check: "stale", ref: t.relPath, line: `${t.relPath} was due for review on ${reviewBy}.` });
      continue;
    }
    const since = laterDate(t.meta.last_verified ?? undefined, t.meta.valid_from ?? undefined);
    const age = since ? ageDays(since, now) : null;
    if (age !== null && age > STALE_AFTER_DAYS) {
      findings.push({ check: "stale", ref: t.relPath, line: `${t.relPath} has not been verified for ${age} days.` });
    }
  }
  for (const r of input.records) {
    if (r.status !== "confirmed") continue;
    const age = ageDays(r.created, now);
    if (age !== null && age > STALE_AFTER_DAYS) {
      findings.push({ check: "stale", ref: r.id, line: `${name(r)} was confirmed from a walk ${age} days ago: still true?`, ...local(r) });
    }
  }

  // Expired: the expiry job should have moved these; they still sit with the live records.
  for (const r of input.records) {
    if ((r.status ?? "provisional") === "provisional" && isProvisionalExpired(r.expires, now)) {
      findings.push({ check: "expired", ref: r.id, line: `${name(r)} expired on ${r.expires} but is still filed.`, ...local(r) });
    }
  }

  // Caps.
  const cap = checkCoreCap(input.core);
  const ratio = Math.max(cap.chars / CORE_MAX_CHARS, cap.lines / CORE_MAX_LINES, cap.tokens / CORE_MAX_TOKENS);
  if (cap.overCap) {
    findings.push({
      check: "cap",
      ref: "core.md",
      line: `core.md is over its cap (${cap.chars}/${CORE_MAX_CHARS} chars, ${cap.lines}/${CORE_MAX_LINES} lines, ~${cap.tokens}/${CORE_MAX_TOKENS} tokens) and is not being sent.`
    });
  } else if (ratio >= CORE_NEAR_CAP) {
    findings.push({ check: "cap", ref: "core.md", line: `core.md is at ${Math.round(ratio * 100)}% of its cap; trim before adding.` });
  }

  // Promotions: the same lesson in two repos within 14 days belongs in the global brain.
  const recent = (input.repoLessons ?? []).filter((l) => {
    const age = ageDays(l.date, now);
    return age !== null && age >= 0 && age <= PROMOTION_WINDOW_DAYS;
  });
  const words = recent.map((l) => contentWords(l.text));
  const used = new Set<number>();
  for (let i = 0; i < recent.length; i++) {
    if (used.has(i)) continue;
    const group = [i];
    for (let j = i + 1; j < recent.length; j++) {
      if (used.has(j) || recent[j].repo === recent[i].repo) continue;
      if (similarity(words[i], words[j]) >= PROMOTION_SIMILARITY) group.push(j);
    }
    const repos = new Set(group.map((g) => recent[g].repo));
    if (repos.size >= PROMOTION_MIN_REPOS) {
      group.forEach((g) => used.add(g));
      findings.push({
        check: "promotion",
        ref: [...repos].sort().join(" + "),
        line: `Same lesson in ${[...repos].sort().join(" and ")} within ${PROMOTION_WINDOW_DAYS} days: "${short(recent[i].text)}". Promote to the global brain?`
      });
    }
  }

  const counts = { contradiction: 0, stale: 0, expired: 0, cap: 0, promotion: 0 } satisfies LintReport["counts"];
  for (const f of findings) counts[f.check]++;
  return { generatedAt: now.toISOString(), findings, counts };
}

const SECTION_TITLE: Record<LintFinding["check"], string> = {
  contradiction: "Contradictions",
  stale: "Older than 90 days, not verified",
  expired: "Expired provisional records",
  cap: "Cap breaches",
  promotion: "Promotion candidates (2 repos, 14 days)"
};

export function renderLintReport(report: LintReport): string {
  const total = report.findings.length;
  const lines = [
    "# Brain lint report",
    "",
    `Generated ${report.generatedAt.slice(0, 16).replace("T", " ")} UTC by the hub's Sunday lint (read-only; ADR 0042 decision 10). ${
      total === 0 ? "Nothing to look at." : `${total} finding${total === 1 ? "" : "s"}.`
    }`,
    ""
  ];
  for (const check of Object.keys(SECTION_TITLE) as Array<LintFinding["check"]>) {
    const items = report.findings.filter((f) => f.check === check);
    lines.push(`## ${SECTION_TITLE[check]} (${items.length})`, "");
    if (items.length === 0) lines.push("- None.");
    for (const f of items) lines.push(`- ${f.line}${f.localOnly ? " (local only)" : ""}`);
    lines.push("");
  }
  return lines.join("\n");
}
