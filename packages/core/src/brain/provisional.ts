import fs from "node:fs/promises";
import path from "node:path";
import { parseFrontmatter } from "../store/frontmatter.js";
import { BRAIN_PRIVATE_DIR, BRAIN_TOPICS_DIR, vetBrainText, type BrainIssue } from "./brainCore.js";
import type { RecordType, Sensitivity, VerifiedCandidate } from "./capture.js";

/**
 * Provisional records (ADR 0042 decision 8, ledger P05): what a walk files without a click.
 * One Markdown file per record, so filing and reverting are each one small git commit.
 *
 *   topics/provisional/<id>.md     cloud-safe: in `brain_fts`, never in the core or its topic index
 *   private/provisional/<id>.md    local_only: under `private/`, which nothing sends anywhere
 *
 * Each expires 21 days after filing unless Luka confirms it (the Sunday digest, Slice 3).
 */

export const PROVISIONAL_DIR = "provisional";
/** Where a record goes once Luka accepts it in the Sunday digest (Slice 3): no expiry. */
export const CONFIRMED_DIR = "records";
export const PROVISIONAL_TTL_DAYS = 21;
export const ARCHIVE_EXPIRED_DIR = "archive/expired";

export type RecordStatus = "provisional" | "confirmed";

/** Stage 5 (BELIEFMEM, ADR 0042 decision 8): how a new record relates to what the brain holds. */
export type ResolutionClass = "EXP" | "REV" | "DUP" | "CON" | "TENSION" | "DROP";
export const RESOLUTION_CLASSES: readonly ResolutionClass[] = ["EXP", "REV", "DUP", "CON", "TENSION", "DROP"];

export interface RecordResolution {
  class: ResolutionClass;
  /** The record it revises, repeats, contradicts or sits in tension with (a core id or a record id). */
  target?: string;
  reason: string;
  /** A cloud-safe clash with `core.md` that `claude -p` may check again (not wired yet). */
  escalate?: boolean;
}

export interface ProvisionalRecord {
  id: string;
  /** Absent on records written before Slice 3: those are provisional. */
  status?: RecordStatus;
  /** Path inside the brain, e.g. `topics/provisional/pv-20261212-ship-small.md`. */
  relPath: string;
  type: RecordType;
  stance: "confirmed" | "exploring";
  title: string;
  statement: string;
  yes?: string;
  no?: string;
  quote: string;
  created: string;
  expires: string;
  sensitivity: Sensitivity;
  sourceThread: string;
  sourceTurn: string;
  confidence: number;
  quoteMatch: number;
  resolution?: RecordResolution;
  /** Set when an accepted record replaced a core line or another record. */
  supersedes?: string;
}

export function confirmedDir(sensitivity: Sensitivity): string {
  return sensitivity === "local_only" ? `${BRAIN_PRIVATE_DIR}/${CONFIRMED_DIR}` : `${BRAIN_TOPICS_DIR}/${CONFIRMED_DIR}`;
}

export function provisionalDir(sensitivity: Sensitivity): string {
  return sensitivity === "local_only" ? `${BRAIN_PRIVATE_DIR}/${PROVISIONAL_DIR}` : `${BRAIN_TOPICS_DIR}/${PROVISIONAL_DIR}`;
}

/** `YYYY-MM-DD` in UTC. */
export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function provisionalExpiry(created: Date, days = PROVISIONAL_TTL_DAYS): string {
  return isoDay(new Date(created.getTime() + days * 24 * 60 * 60 * 1000));
}

/** Expired on the day after `expires`: a record filed on the 1st lives through the 22nd. */
export function isProvisionalExpired(expires: string, now: Date): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(expires) && isoDay(now) > expires;
}

export function provisionalSlug(title: string): string {
  return (
    title
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48)
      .replace(/-$/, "") || "record"
  );
}

function flat(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function provisionalFromCandidate(
  c: VerifiedCandidate,
  opts: { threadId: string; now: Date; taken?: Set<string> }
): ProvisionalRecord {
  const day = isoDay(opts.now).replace(/-/g, "");
  let id = `pv-${day}-${provisionalSlug(c.title)}`;
  for (let n = 2; opts.taken?.has(id); n++) id = `pv-${day}-${provisionalSlug(c.title)}-${n}`;
  opts.taken?.add(id);
  return {
    id,
    status: "provisional",
    relPath: `${provisionalDir(c.sensitivity)}/${id}.md`,
    type: c.type,
    stance: c.stance,
    title: flat(c.title),
    statement: flat(c.statement),
    ...(c.yes ? { yes: flat(c.yes) } : {}),
    ...(c.no ? { no: flat(c.no) } : {}),
    quote: c.matchedQuote,
    created: isoDay(opts.now),
    expires: provisionalExpiry(opts.now),
    sensitivity: c.sensitivity,
    sourceThread: opts.threadId,
    sourceTurn: c.turnId,
    confidence: c.confidence,
    quoteMatch: c.matchScore
  };
}

function yamlScalar(v: string | number): string {
  if (typeof v === "number") return String(v);
  return /^[\w./-]+$/.test(v) ? v : JSON.stringify(v);
}

const TYPE_LABEL: Record<RecordType, string> = {
  principle: "Principle",
  decision: "Decision",
  killed_idea: "Killed idea",
  goal: "Goal",
  open_question: "Open question"
};

export function renderProvisionalRecord(r: ProvisionalRecord): string {
  const status = r.status ?? "provisional";
  const meta: Array<[string, string | number]> = [
    ["id", r.id],
    ["type", r.type],
    ["status", status],
    ["stance", r.stance],
    ["title", r.title],
    ["created", r.created],
    ...(status === "provisional" ? ([["expires", r.expires]] as Array<[string, string]>) : []),
    ["sensitivity", r.sensitivity],
    ["source_thread", r.sourceThread],
    ["source_turn", r.sourceTurn],
    ["confidence", r.confidence],
    ["quote_match", r.quoteMatch],
    ...(r.resolution
      ? ([
          ["resolution", r.resolution.class],
          ...(r.resolution.target ? [["resolves", r.resolution.target]] : []),
          ["resolution_reason", flat(r.resolution.reason).slice(0, 200)]
        ] as Array<[string, string]>)
      : []),
    ...(r.supersedes ? ([["supersedes", r.supersedes]] as Array<[string, string]>) : []),
    ["tags", `${status}, ${r.type.replace("_", "-")}`]
  ];
  const lines = ["---", ...meta.map(([k, v]) => `${k}: ${yamlScalar(v)}`), "---", "", `# ${TYPE_LABEL[r.type]}: ${r.title}`, "", r.statement];
  const examples = [r.yes ? `- Yes: ${r.yes}` : "", r.no ? `- No: ${r.no}` : ""].filter(Boolean);
  if (examples.length) lines.push("", ...examples);
  lines.push("", `> "${r.quote.replace(/"/g, "'")}" (Luka, voice, ${r.created})`, "");
  return lines.join("\n");
}

function num(v: string | null | undefined): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function parseProvisionalRecord(relPath: string, text: string): ProvisionalRecord | null {
  const { meta, body } = parseFrontmatter(text);
  if ((meta.status !== "provisional" && meta.status !== "confirmed") || !meta.id || !meta.type) return null;
  const resolutionClass = meta.resolution as ResolutionClass | undefined;
  const statement = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#") && !l.startsWith(">") && !l.startsWith("- "));
  const quote = /^>\s*"([\s\S]*?)"\s*\(/m.exec(body)?.[1] ?? "";
  return {
    id: meta.id,
    relPath,
    type: meta.type as RecordType,
    stance: meta.stance === "exploring" ? "exploring" : "confirmed",
    title: meta.title ?? meta.id,
    statement: statement ?? "",
    ...(/^- Yes: (.+)$/m.exec(body) ? { yes: /^- Yes: (.+)$/m.exec(body)![1] } : {}),
    ...(/^- No: (.+)$/m.exec(body) ? { no: /^- No: (.+)$/m.exec(body)![1] } : {}),
    quote,
    created: meta.created ?? "",
    expires: meta.expires ?? "",
    sensitivity: meta.sensitivity === "local_only" ? "local_only" : "cloud_safe",
    sourceThread: meta.source_thread ?? "",
    sourceTurn: meta.source_turn ?? "",
    confidence: num(meta.confidence),
    quoteMatch: num(meta.quote_match),
    status: meta.status === "confirmed" ? "confirmed" : "provisional",
    ...(resolutionClass && RESOLUTION_CLASSES.includes(resolutionClass)
      ? { resolution: { class: resolutionClass, ...(meta.resolves ? { target: meta.resolves } : {}), reason: meta.resolution_reason ?? "" } }
      : {}),
    ...(meta.supersedes ? { supersedes: meta.supersedes } : {})
  };
}

export interface ProvisionalListing {
  records: Array<ProvisionalRecord & { body: string }>;
  issues: BrainIssue[];
}

/**
 * Reads the provisional records in one folder. The compile calls it for `topics/provisional/`
 * only; `private/provisional/` is read by the server for the Say-Back card and expiry, never
 * by anything that builds what an engine sees.
 */
export async function listProvisionalRecords(brainDir: string, sensitivity: Sensitivity = "cloud_safe"): Promise<ProvisionalListing> {
  return listRecordsIn(brainDir, provisionalDir(sensitivity), sensitivity, "provisional");
}

/** Records Luka accepted in a Sunday digest (`topics/records/`, or `private/records/`). */
export async function listConfirmedRecords(brainDir: string, sensitivity: Sensitivity = "cloud_safe"): Promise<ProvisionalListing> {
  return listRecordsIn(brainDir, confirmedDir(sensitivity), sensitivity, "confirmed");
}

/** Provisional and confirmed records together, for the compile, the resolver and the lint. */
export async function listBrainRecords(brainDir: string, sensitivity: Sensitivity = "cloud_safe"): Promise<ProvisionalListing> {
  const [p, c] = await Promise.all([listProvisionalRecords(brainDir, sensitivity), listConfirmedRecords(brainDir, sensitivity)]);
  return { records: [...p.records, ...c.records], issues: [...p.issues, ...c.issues] };
}

async function listRecordsIn(brainDir: string, rel: string, sensitivity: Sensitivity, status: RecordStatus): Promise<ProvisionalListing> {
  let entries: string[];
  try {
    entries = await fs.readdir(path.join(brainDir, rel));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { records: [], issues: [] };
    throw err;
  }
  const records: ProvisionalListing["records"] = [];
  const issues: BrainIssue[] = [];
  for (const filename of entries.filter((f) => f.endsWith(".md")).sort()) {
    const relPath = `${rel}/${filename}`;
    const vetted = vetBrainText(relPath, await fs.readFile(path.join(brainDir, relPath), "utf8"));
    if (vetted.issue) {
      issues.push(vetted.issue);
      continue;
    }
    const record = parseProvisionalRecord(relPath, vetted.text);
    // A cloud-safe folder holding a record marked local_only is skipped, not sent.
    if (!record || (sensitivity === "cloud_safe" && record.sensitivity !== "cloud_safe")) continue;
    // A file's folder decides its status; a stray status line never moves a record between tiers.
    if ((record.status ?? "provisional") !== status) continue;
    records.push({ ...record, body: parseFrontmatter(vetted.text).body.trim() });
  }
  return { records, issues };
}
