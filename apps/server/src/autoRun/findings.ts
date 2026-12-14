import type { DatabaseSync } from "node:sqlite";
import { END_RULES, endOf, type AutoRunEnd, type AutoRunEndKind, type FindingEffect } from "./endings.js";
import type { AutoRunStatus } from "./ledger.js";
import { clipWords } from "./prompt.js";

/**
 * The finding queue (ADR 0032, slice 2): auto-runs stop choosing their own topic. Each run
 * claims one real, de-duplicated finding, and the merge gate from slice 1 still decides
 * whether its fix is proved.
 *
 * A finding is identified by its canonical key (journey, normalized action, state class,
 * invariant family) with a unique index, so a second sighting adds an observation instead
 * of a new finding. Resolved, declined and reverted findings stay as tombstones: a sighting
 * that matches one never re-queues it. The lanes run in parallel, so a
 * claim is one `queued -> claimed` transition in a write transaction, with a lease and a
 * fencing token the runner checks before it pushes or merges.
 */

export const FINDING_STATUSES = ["queued", "claimed", "building", "resolved", "declined", "reverted", "needs-luka"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];
/** Statuses a finding never leaves on its own: a new sighting only adds an observation. */
export const TOMBSTONES: readonly FindingStatus[] = ["resolved", "declined", "reverted"];

/** `vitest` and `browser` (`qa-script`) findings are both claimable since slice 4. */
export type ProofKind = "vitest" | "browser";
export type FindingSource = "luka" | "qa-kit";

/** Explicit agent/model/effort override picked by Luka for one job (ADR 0065). */
export interface JobPick {
  agent: "claude" | "antigravity" | "codex";
  model?: string;
  effort?: "low" | "medium" | "high";
}

const PICK_AGENTS = new Set(["claude", "antigravity", "codex"]);
const PICK_EFFORTS = new Set(["low", "medium", "high"]);

/** Validates and normalizes an optional per-job pick payload. */
export function parseJobPick(raw: unknown): JobPick | null | { error: string } {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return { error: "pick must be an object." };
  const r = raw as Record<string, unknown>;
  const agent = typeof r.agent === "string" ? r.agent.trim().toLowerCase() : "";
  if (!PICK_AGENTS.has(agent)) return { error: "pick.agent must be claude, antigravity, or codex." };
  let model: string | undefined;
  if (r.model !== undefined && r.model !== null) {
    if (typeof r.model !== "string" || !r.model.trim() || r.model.trim().length > 80) {
      return { error: "pick.model must be a non-empty string (at most 80 characters)." };
    }
    model = r.model.trim();
  }
  let effort: JobPick["effort"];
  if (r.effort !== undefined && r.effort !== null) {
    const e = typeof r.effort === "string" ? r.effort.trim().toLowerCase() : "";
    if (!PICK_EFFORTS.has(e)) return { error: "pick.effort must be low, medium, or high." };
    effort = e as JobPick["effort"];
  }
  return {
    agent: agent as JobPick["agent"],
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {})
  };
}
/** Changes an agent never decides alone: these go to Luka instead of the queue. */
export type LukaCategory = "control" | "default" | "destructive" | "semantics" | "taste";

const LUKA_CATEGORY_WORDS: Record<LukaCategory, string> = {
  control: "adds a permanent control",
  default: "changes a default",
  destructive: "deletes or overwrites data",
  semantics: "changes what a feature means",
  taste: "is a matter of taste"
};

/** How long a claim holds without the runner renewing it. Renewed on every run update. */
export const FINDING_LEASE_MS = 3 * 60 * 60_000;
/** Runs that ended without a verdict (failed or stopped) before the finding goes to Luka. */
export const MAX_FINDING_ATTEMPTS = 3;
const MAX_OBSERVATIONS_KEPT = 50;
/** Luka's note can be this long, and all of it reaches the agent (ADR 0065). */
export const MAX_NOTE = 4000;
/** The note, plus the screen, route and width lines around it. */
const MAX_EVIDENCE = MAX_NOTE + 1000;
/** A job's short title: what the card shows (ADR 0065). */
export const SHORT_TITLE_MAX = 40;

export interface FindingKey {
  /** Where it happens: a route such as `/` or `/thread/:id`. */
  journey: string;
  /** What the user (or the QA kit) was doing, normalized. */
  action: string;
  /** The state it shows in: `any`, `phone`, `desktop`, `dark`... */
  stateClass: string;
  /** Which invariant breaks: `console-error`, `http-4xx`, `contrast-aa`, `friction`... */
  invariant: string;
}

export interface FindingInput extends FindingKey {
  source: FindingSource;
  title: string;
  route?: string;
  evidence: string;
  proofKind: ProofKind;
  /** 1-5: how much it hurts when it happens. */
  impact: number;
  /** 1-5: how sure the source is that it is real. */
  confidence: number;
  /** 1-5: how much work the fix probably is. */
  effort: number;
  /** A hint for the test: the invariant in one sentence. */
  invariantHint?: string;
  /** The fix would need one of Luka's calls: route to Luka, not the queue. */
  lukaCategory?: LukaCategory;
  /** This finding asks for the opposite of another one (scout or Luka said so). */
  reverses?: number;
  /** Optional explicit agent/model/effort pick for this job (ADR 0065). */
  pick?: JobPick | null;
}

export interface Finding extends FindingKey {
  id: number;
  title: string;
  route: string | null;
  source: FindingSource;
  status: FindingStatus;
  proofKind: ProofKind;
  impact: number;
  frequency: number;
  confidence: number;
  effort: number;
  score: number;
  invariantHint: string | null;
  /** Why it waits for Luka, or how it ended (one line). */
  outcome: string | null;
  /** How the job's last run ended (ADR 0065); null while it is queued or running, and on rows from before. */
  end: AutoRunEndKind | null;
  /** At most 40 characters, for the card. Null until one is written; `jobTitle` falls back to the title. */
  shortTitle: string | null;
  /** Tries count from here: when Luka added it, or last asked for another try. */
  triesFrom: string;
  /** Explicit agent/model/effort pick for this job (ADR 0065). */
  pick: JobPick | null;
  /** True when eligible for automatic dispatch (`qa-kit` findings stay false until Luka approves). */
  autoStart: boolean;
  claimRunId: string | null;
  claimSlot: number | null;
  /** Grows by one on every claim; a run publishes only while it holds the latest one. */
  fence: number;
  leaseUntil: string | null;
  attempts: number;
  lastRunId: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface FindingObservation {
  findingId: number;
  source: FindingSource;
  route: string | null;
  observedAt: string;
  evidence: string;
}

/** What a run holds: the finding and its fencing token. */
export interface FindingClaim {
  id: number;
  fence: number;
}

export type ObserveResult = { finding: Finding; created: boolean };

/** Budget stops can raise a finding's effort past the 1-5 a source starts with. */
export const MAX_FINDING_EFFORT = 9;

/** `F12`: how Luka, the PR and the board name a finding. */
export function findingLabel(id: number): string {
  return `F${id}`;
}

/** Ranking (R8): impact x frequency x confidence / effort. Frequency counts up to 10 sightings. */
export function findingScore(f: { impact: number; frequency: number; confidence: number; effort: number }): number {
  const freq = Math.min(Math.max(f.frequency, 1), 10);
  return Math.round(((f.impact * freq * f.confidence) / Math.max(f.effort, 1)) * 100) / 100;
}

/** Text for a key: lower case, no ids, numbers, quotes or punctuation, one space. */
export function normalizeText(text: string, max = 80): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/[^\s)]+/g, (u) => normalizePath(u))
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/g, ":id")
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/g, ":id")
    .replace(/\d+(\.\d+)?/g, "n")
    .replace(/["'`“”‘’]/g, "")
    .replace(/[^a-z0-9:/_.\- ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .replace(/^[\s.:_/-]+|[\s.:_/-]+$/g, "");
}

/** A URL or route as a journey: path only, ids replaced, no query or host. */
export function normalizePath(raw: string): string {
  let p = raw.trim();
  try {
    p = new URL(p, "http://hub.local").pathname;
  } catch {
    p = p.split(/[?#]/)[0] ?? p;
  }
  const parts = p
    .split("/")
    .filter(Boolean)
    // Numbers, hashes, UUIDs and run ids (`a1-20261209-1f8180`) are ids, not places.
    .map((s) => (/^\d+$/.test(s) || (s.length >= 7 && /\d/.test(s) && /^[0-9a-z_-]+$/i.test(s)) ? ":id" : s.toLowerCase()));
  return `/${parts.join("/")}`.slice(0, 120);
}

export function viewportClass(width: number | undefined): string {
  if (!width) return "any";
  return width < 700 ? "phone" : "desktop";
}

function clampScore(n: unknown, fallback: number): number {
  const v = Math.round(Number(n));
  return Number.isFinite(v) && v >= 1 && v <= 5 ? v : fallback;
}

// ---- Sources ----

/** Luka's one tap: "this got in my way", where it happened. */
export interface FrictionInput {
  note: string;
  /** `location.pathname + location.search` when he tapped. */
  route: string;
  /** What was on screen: "Home", "Thread: Login form", "Auto-runs". */
  view?: string;
  width?: number;
  theme?: string;
  /** The thread message the note was queued from ("Queue as Auto Run"). */
  threadId?: string;
  messageId?: string;
  /** Explicit agent/model/effort pick for this job (ADR 0065). */
  pick?: JobPick | null;
  /** Luka wrote it on the page of a finished job: which run, and what that run did. */
  follows?: { runId: string; text: string };
}

/** A hub id as it may appear in evidence: no spaces, no control characters, short. */
function evidenceId(value: string | undefined): string {
  return (value ?? "").replace(/[^\w.:-]/g, "").slice(0, 80);
}

export function frictionFinding(input: FrictionInput): FindingInput | { error: string } {
  const note = input.note.replace(/\s+/g, " ").trim();
  if (note.length < 3) return { error: "Say in a few words what got in your way." };
  if (note.length > MAX_NOTE) return { error: `Keep it under ${MAX_NOTE.toLocaleString("en-US")} characters.` };
  const journey = normalizePath(input.route || "/");
  const view = input.view?.replace(/\s+/g, " ").trim().slice(0, 120);
  const words = normalizeText(note);
  if (!words) return { error: "Say in a few words what got in your way." };
  // "Make it bigger" after two different fixes is two problems.
  const follows = input.follows ? evidenceId(input.follows.runId) : "";
  const action = follows ? `${words} after ${follows}` : words;
  const threadId = evidenceId(input.threadId);
  const messageId = evidenceId(input.messageId);
  const origin = threadId ? `From thread ${threadId}${messageId ? `, message ${messageId}` : ""}` : "";
  return {
    source: "luka",
    journey,
    action,
    // Luka's words name the problem, whatever device he was on: the same note from the
    // phone and the Mac is one finding (the width stays in the evidence).
    stateClass: "any",
    invariant: "friction",
    title: clipWords(note, 120),
    route: (input.route || "/").slice(0, 300),
    evidence: [`Luka: ${note}`, input.follows ? `Follow-up to a finished job: ${clipWords(input.follows.text.replace(/\s+/g, " "), 500)}` : "", view ? `On screen: ${view}` : "", `Route: ${input.route || "/"}`, input.width ? `Width: ${input.width}px${input.theme ? `, ${input.theme}` : ""}` : "", origin]
      .filter(Boolean)
      .join("\n"),
    // Luka hit it himself: high impact and confidence; effort unknown.
    proofKind: "vitest",
    impact: 4,
    confidence: 5,
    effort: 3,
    invariantHint: `After the fix, Luka is no longer blocked: "${clipWords(note, 160)}"`,
    ...(input.pick ? { pick: input.pick } : {})
  };
}

/** Point-and-note (ADR 0048 A7): ⌥-click (two-finger long press on iPhone) on any element. */
export interface CraftNoteInput {
  note: string;
  route: string;
  /** The nearest `data-craft` name, or a tag-and-class summary. */
  component: string;
  view?: string;
  width?: number;
  theme?: string;
  /** Where the screenshot was saved, relative to the hub folder. */
  screenshot?: string;
  rect?: { x: number; y: number; width: number; height: number };
}

/**
 * A craft note is a finding tagged `craft` (its invariant) for the next design session to read
 * first. It is a taste call, so it goes to Luka, never to the auto-run queue.
 */
export function craftNoteFinding(input: CraftNoteInput): FindingInput | { error: string } {
  const note = input.note.replace(/\s+/g, " ").trim();
  if (note.length < 3) return { error: "Say in a few words what to change." };
  if (note.length > MAX_NOTE) return { error: `Keep it under ${MAX_NOTE.toLocaleString("en-US")} characters.` };
  const component = input.component.replace(/[^\w .:#>"=[\]-]/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "page";
  const action = normalizeText(`${component} ${note}`);
  if (!action) return { error: "Say in a few words what to change." };
  const r = input.rect;
  return {
    source: "luka",
    journey: normalizePath(input.route || "/"),
    action,
    stateClass: input.theme === "light" ? "light" : input.theme === "dark" ? "dark" : "any",
    invariant: "craft",
    title: clipWords(`${component}: ${note}`, 120),
    route: (input.route || "/").slice(0, 300),
    evidence: [
      `Luka: ${note}`,
      `Component: ${component}`,
      input.view ? `On screen: ${input.view}` : "",
      `Route: ${input.route || "/"}`,
      input.width ? `Width: ${input.width}px${input.theme ? `, ${input.theme}` : ""}` : "",
      r ? `Element: ${Math.round(r.width)}×${Math.round(r.height)} at ${Math.round(r.x)},${Math.round(r.y)}` : "",
      input.screenshot ? `Screenshot: ${input.screenshot}` : ""
    ]
      .filter(Boolean)
      .join("\n"),
    proofKind: "browser",
    impact: 3,
    confidence: 5,
    effort: 2,
    lukaCategory: "taste",
    invariantHint: `Luka's craft note on ${component}: "${clipWords(note, 160)}"`
  };
}

/** The parts of `ops/qa/shots.mjs`'s `shots.json` the queue reads. */
export interface ShotsManifest {
  consoleErrors?: (string | { message?: string; text?: string; route?: string; width?: number; theme?: string })[];
  httpErrors?: { url?: string; status?: number; type?: string; route?: string; width?: number; theme?: string }[];
  overflowIssues?: { route?: string; width?: number; theme?: string; [k: string]: unknown }[];
  contrastIssues?: { route?: string; width?: number; theme?: string; text?: string; ratio?: number; [k: string]: unknown }[];
}

/**
 * The QA kit's structured issues as findings, one per key with every matching issue of
 * this sweep in one observation. Overflow and contrast only show in a rendered page, so
 * they are `browser` findings (proved with `qa-script` since slice 4).
 */
export function shotsFindings(manifest: ShotsManifest, route = "/"): FindingInput[] {
  const groups = new Map<string, { input: FindingInput; evidence: string[] }>();
  const add = (input: FindingInput, evidence: string) => {
    const k = [input.journey, input.action, input.stateClass, input.invariant].join("\u0000");
    const g = groups.get(k) ?? { input, evidence: [] };
    // The kit reports one issue per screenshot: the same line six times says nothing new.
    if (g.evidence.length < 12 && !g.evidence.includes(evidence)) g.evidence.push(evidence);
    groups.set(k, g);
  };
  for (const raw of manifest.consoleErrors ?? []) {
    const obj = typeof raw === "object" && raw !== null ? raw : null;
    const msg = (obj ? String(obj.message ?? obj.text ?? "") : String(raw ?? "")).trim();
    if (!msg) continue;
    const r = obj && typeof obj.route === "string" ? obj.route : route;
    const where = obj && obj.width ? `${obj.width}px ${obj.theme ?? ""}: `.trim() + " " : "";
    const firstLine = msg.split("\n")[0] ?? msg;
    add(
      {
        source: "qa-kit",
        journey: normalizePath(r),
        action: `load: ${normalizeText(firstLine, 70)}`,
        stateClass: "any",
        invariant: "console-error",
        title: clipWords(`Console error on ${r}: ${firstLine}`, 120),
        route: r,
        evidence: "",
        proofKind: "vitest",
        impact: 3,
        confidence: 4,
        effort: 2,
        invariantHint: "Loading the page logs no console error."
      },
      clipWords(`${where}${msg}`, 400)
    );
  }
  for (const h of manifest.httpErrors ?? []) {
    if (!h?.url) continue;
    const r = typeof h.route === "string" ? h.route : route;
    const status = Number(h.status) || 0;
    const target = normalizePath(h.url);
    const where = h.width ? `${h.width}px ${h.theme ?? ""}: `.trim() + " " : "";
    add(
      {
        source: "qa-kit",
        journey: normalizePath(r),
        action: `request ${target}`,
        stateClass: "any",
        invariant: status >= 500 ? "http-5xx" : "http-4xx",
        title: clipWords(`${status || "Failed"} from ${target} on ${r}`, 120),
        route: r,
        evidence: "",
        proofKind: "vitest",
        impact: status >= 500 ? 4 : 3,
        confidence: 5,
        effort: 2,
        invariantHint: `The request to ${target} that the page makes answers without an error.`
      },
      `${where}${status} ${h.type ?? ""} ${h.url}`.replace(/\s+/g, " ").trim()
    );
  }
  for (const o of manifest.overflowIssues ?? []) {
    const r = typeof o.route === "string" ? o.route : route;
    const { route: _r, width, theme, file: _f, ...rest } = o;
    add(
      {
        source: "qa-kit",
        journey: normalizePath(r),
        action: "load",
        stateClass: viewportClass(width),
        invariant: "no-horizontal-overflow",
        title: clipWords(`Page scrolls sideways on ${r} at ${viewportClass(width)} width`, 120),
        route: r,
        evidence: "",
        proofKind: "browser",
        impact: 3,
        confidence: 4,
        effort: 2,
        invariantHint: "Nothing on the page is wider than the viewport."
      },
      `${width ?? "?"}px ${theme ?? ""}: ${JSON.stringify(rest).slice(0, 300)}`
    );
  }
  for (const c of manifest.contrastIssues ?? []) {
    const r = typeof c.route === "string" ? c.route : route;
    const theme = typeof c.theme === "string" ? c.theme : "any";
    add(
      {
        source: "qa-kit",
        journey: normalizePath(r),
        action: "load",
        stateClass: theme,
        invariant: "contrast-aa",
        title: clipWords(`Text below WCAG AA contrast on ${r} (${theme})`, 120),
        route: r,
        evidence: "",
        proofKind: "browser",
        impact: 2,
        confidence: 5,
        effort: 1,
        invariantHint: "Every text on the page meets WCAG AA contrast."
      },
      `${c.width ?? "?"}px: "${String(c.text ?? "").slice(0, 50)}" ratio ${c.ratio ?? "?"}`
    );
  }
  return [...groups.values()].map((g) => ({ ...g.input, evidence: g.evidence.join("\n") }));
}

// ---- What a run's end means for its finding ----

/** The run fields the queue reads (a subset of the ledger record). */
export interface FindingRunView {
  id: string;
  status: AutoRunStatus;
  prUrl?: string;
  dryRun?: boolean;
  reasons?: string[];
  notice?: string;
  title?: string;
  proof?: { status?: string };
  revert?: { status?: string };
  stranded?: unknown;
  end?: AutoRunEnd;
}

/** What a finished run does to its job: the effect of its ending (`END_RULES`) and the sentence to keep. */
export interface FindingOutcome {
  kind: FindingEffect;
  end: AutoRunEndKind;
  why: string;
}

/**
 * The run's ending decides (ADR 0065, `endings.ts`): merged and proven "already fixed" close
 * the job; an ending Luka has to look at waits for him; a broken try queues another one; a
 * job Luka stopped is parked and never starts again by itself.
 */
export function findingOutcomeFor(run: FindingRunView): FindingOutcome | null {
  const end = endOf(run);
  if (!end) return null;
  return { kind: END_RULES[end.kind].finding, end: end.kind, why: clipWords(end.sentence, 240) };
}

/** The title the card shows: the short one, or the long one shortened at a word. */
/** A title cut at 40 characters can end on a word that leads nowhere: "Title shows marks and". */
export function dropLooseEnd(title: string): string {
  const bare = title.replace(/(?:[\s,;:(-]+(?:and|or|but|the|a|an|of|with|that|when))+$/iu, "");
  return bare.length >= 3 ? bare : title;
}

export function jobTitle(f: Pick<Finding, "title" | "shortTitle">): string {
  return f.shortTitle?.trim() || clipWords(f.title, SHORT_TITLE_MAX);
}

// ---- The store ----

interface FindingRow {
  id: number;
  journey: string;
  action: string;
  state_class: string;
  invariant: string;
  title: string;
  route: string | null;
  source: string;
  status: string;
  proof_kind: string;
  impact: number;
  frequency: number;
  confidence: number;
  effort: number;
  score: number;
  invariant_hint: string | null;
  outcome: string | null;
  job_end?: string | null;
  short_title?: string | null;
  tries_from?: string | null;
  pick_json?: string | null;
  auto_start?: number | null;
  claim_run_id: string | null;
  claim_slot: number | null;
  fence: number;
  lease_until: string | null;
  attempts: number;
  last_run_id: string | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

function readPickJson(raw: string | null | undefined): JobPick | null {
  if (!raw) return null;
  try {
    const parsed = parseJobPick(JSON.parse(raw));
    return parsed && !("error" in parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const DUP_STOP = new Set("a an the is are was were on in at to for of with and or from by it its this that my".split(" "));

function actionTokens(action: string): Set<string> {
  return new Set(
    action
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 0 && !DUP_STOP.has(w))
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function toFinding(r: FindingRow): Finding {
  return {
    id: Number(r.id),
    journey: r.journey,
    action: r.action,
    stateClass: r.state_class,
    invariant: r.invariant,
    title: r.title,
    route: r.route,
    source: r.source as FindingSource,
    status: r.status as FindingStatus,
    proofKind: r.proof_kind as ProofKind,
    impact: Number(r.impact),
    frequency: Number(r.frequency),
    confidence: Number(r.confidence),
    effort: Number(r.effort),
    score: Number(r.score),
    invariantHint: r.invariant_hint,
    outcome: r.outcome,
    end: (r.job_end as AutoRunEndKind | null | undefined) ?? null,
    shortTitle: r.short_title ?? null,
    triesFrom: r.tries_from ?? r.created_at,
    pick: readPickJson(r.pick_json),
    autoStart: r.auto_start === undefined || r.auto_start === null ? r.source !== "qa-kit" : Number(r.auto_start) !== 0,
    claimRunId: r.claim_run_id,
    claimSlot: r.claim_slot === null ? null : Number(r.claim_slot),
    fence: Number(r.fence),
    leaseUntil: r.lease_until,
    attempts: Number(r.attempts),
    lastRunId: r.last_run_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    closedAt: r.closed_at
  };
}

/** Columns ADR 0065 added; `HubDatabase.migrate` adds them to an older database. */
export const FINDINGS_ADDED_COLUMNS: readonly (readonly [string, string])[] = [
  ["job_end", "TEXT"],
  ["short_title", "TEXT"],
  ["tries_from", "TEXT"],
  ["pick_json", "TEXT"],
  ["auto_start", "INTEGER NOT NULL DEFAULT 1"]
];

/** Tables for `HubDatabase.migrate` (same style as the other tables). */
export const FINDINGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS findings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    journey TEXT NOT NULL,
    action TEXT NOT NULL,
    state_class TEXT NOT NULL,
    invariant TEXT NOT NULL,
    title TEXT NOT NULL,
    route TEXT,
    source TEXT NOT NULL CHECK(source IN ('luka', 'qa-kit')),
    status TEXT NOT NULL CHECK(status IN ('queued', 'claimed', 'building', 'resolved', 'declined', 'reverted', 'needs-luka')),
    proof_kind TEXT NOT NULL CHECK(proof_kind IN ('vitest', 'browser')),
    impact INTEGER NOT NULL,
    frequency INTEGER NOT NULL DEFAULT 1,
    confidence INTEGER NOT NULL,
    effort INTEGER NOT NULL,
    score REAL NOT NULL,
    invariant_hint TEXT,
    outcome TEXT,
    claim_run_id TEXT,
    claim_slot INTEGER,
    fence INTEGER NOT NULL DEFAULT 0,
    lease_until TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_run_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    closed_at TEXT,
    job_end TEXT,
    short_title TEXT,
    tries_from TEXT,
    pick_json TEXT,
    auto_start INTEGER NOT NULL DEFAULT 1
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_findings_key
    ON findings(journey, action, state_class, invariant);
  CREATE INDEX IF NOT EXISTS idx_findings_status_score
    ON findings(status, score);

  CREATE TABLE IF NOT EXISTS finding_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    finding_id INTEGER NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    route TEXT,
    observed_at TEXT NOT NULL,
    evidence TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_finding_observations_finding
    ON finding_observations(finding_id, observed_at);
`;

const CLAIMABLE = `proof_kind IN ('vitest', 'browser') AND (status = 'queued' OR (status IN ('claimed', 'building') AND lease_until <= ?))`;

/**
 * The queue on the hub's SQLite file. The hub and the CLI fallback open the same file, so
 * a claim is atomic across processes too (`BEGIN IMMEDIATE`).
 */
export class FindingStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly tx: <T>(fn: () => T) => T
  ) {}

  get(id: number): Finding | null {
    const row = this.db.prepare(`SELECT * FROM findings WHERE id = ?`).get(id) as FindingRow | undefined;
    return row ? toFinding(row) : null;
  }

  /** Newest first within each status group; the queue in claim order. */
  list(o: { statuses?: FindingStatus[]; limit?: number } = {}): Finding[] {
    const limit = Math.min(Math.max(o.limit ?? 100, 1), 500);
    const where = o.statuses?.length ? `WHERE status IN (${o.statuses.map(() => "?").join(", ")})` : "";
    const rows = this.db
      .prepare(`SELECT * FROM findings ${where} ORDER BY score DESC, created_at ASC, id ASC LIMIT ?`)
      .all(...(o.statuses ?? []), limit) as unknown as FindingRow[];
    return rows.map(toFinding);
  }

  counts(): Record<FindingStatus, number> & { waitingForBrowser: number } {
    const out = Object.fromEntries(FINDING_STATUSES.map((s) => [s, 0])) as Record<FindingStatus, number>;
    for (const r of this.db.prepare(`SELECT status, COUNT(*) AS n FROM findings GROUP BY status`).all() as { status: FindingStatus; n: number }[]) {
      out[r.status] = Number(r.n);
    }
    return { ...out, waitingForBrowser: 0 };
  }

  observations(findingId: number, limit = 5): FindingObservation[] {
    const rows = this.db
      .prepare(`SELECT finding_id, source, route, observed_at, evidence FROM finding_observations WHERE finding_id = ? ORDER BY id DESC LIMIT ?`)
      .all(findingId, limit) as { finding_id: number; source: string; route: string | null; observed_at: string; evidence: string }[];
    return rows.map((r) => ({ findingId: Number(r.finding_id), source: r.source as FindingSource, route: r.route, observedAt: r.observed_at, evidence: r.evidence }));
  }

  /** Declined findings on the same journey: the run must not undo Luka's decisions. */
  declinedNear(journey: string, limit = 5): Finding[] {
    const rows = this.db
      .prepare(`SELECT * FROM findings WHERE status = 'declined' AND journey = ? ORDER BY updated_at DESC LIMIT ?`)
      .all(journey, limit) as unknown as FindingRow[];
    return rows.map(toFinding);
  }

  /**
   * One sighting. A known key adds an observation (and frequency) and never changes a
   * tombstone's status. A new key is queued, unless it needs Luka: one of his categories,
   * or it reverses (or sits on the same journey and action as) a finding he declined.
   */
  observe(input: FindingInput, now: Date): ObserveResult {
    const at = now.toISOString();
    const evidence = input.evidence.slice(0, MAX_EVIDENCE);
    return this.tx(() => {
      const existing = this.db
        .prepare(`SELECT * FROM findings WHERE journey = ? AND action = ? AND state_class = ? AND invariant = ?`)
        .get(input.journey, input.action, input.stateClass, input.invariant) as FindingRow | undefined;
      if (existing) {
        const frequency = Number(existing.frequency) + 1;
        const score = findingScore({ impact: Number(existing.impact), frequency, confidence: Number(existing.confidence), effort: Number(existing.effort) });
        const pickPatch = input.pick ? `, pick_json = COALESCE(pick_json, ?)` : "";
        this.db
          .prepare(`UPDATE findings SET frequency = ?, score = ?, updated_at = ?${pickPatch} WHERE id = ?`)
          .run(...(input.pick ? [frequency, score, at, JSON.stringify(input.pick), existing.id] : [frequency, score, at, existing.id]));
        this.addObservation(Number(existing.id), input.source, input.route ?? null, at, evidence);
        return { finding: this.get(Number(existing.id)) as Finding, created: false };
      }
      if (input.source === "luka" && input.invariant === "friction") {
        const incomingTokens = actionTokens(input.action);
        const candidates = this.db
          .prepare(`SELECT * FROM findings WHERE source = 'luka' AND invariant = 'friction' AND status IN ('queued', 'claimed', 'building') ORDER BY id DESC LIMIT 100`)
          .all() as unknown as FindingRow[];
        const nearDup = candidates.find((row) => {
          if (row.action === input.action) return true;
          if (incomingTokens.size < 4) return false;
          const rowTokens = actionTokens(row.action);
          return rowTokens.size >= 4 && jaccard(incomingTokens, rowTokens) >= 0.85;
        });
        if (nearDup) {
          const frequency = Number(nearDup.frequency) + 1;
          const score = findingScore({ impact: Number(nearDup.impact), frequency, confidence: Number(nearDup.confidence), effort: Number(nearDup.effort) });
          this.db.prepare(`UPDATE findings SET frequency = ?, score = ?, updated_at = ? WHERE id = ?`).run(frequency, score, at, nearDup.id);
          this.addObservation(Number(nearDup.id), input.source, input.route ?? null, at, evidence);
          return { finding: this.get(Number(nearDup.id)) as Finding, created: false };
        }
      }
      const impact = clampScore(input.impact, 3);
      const confidence = clampScore(input.confidence, 3);
      const effort = clampScore(input.effort, 3);
      const score = findingScore({ impact, frequency: 1, confidence, effort });
      let status: FindingStatus = "queued";
      let outcome: string | null = null;
      if (input.lukaCategory) {
        status = "needs-luka";
        outcome = `The fix ${LUKA_CATEGORY_WORDS[input.lukaCategory]}: Luka decides.`;
      } else {
        const reversed = input.reverses ? this.get(input.reverses) : null;
        const sameAction = this.db
          .prepare(`SELECT * FROM findings WHERE status = 'declined' AND journey = ? AND action = ? LIMIT 1`)
          .get(input.journey, input.action) as FindingRow | undefined;
        const near = reversed?.status === "declined" ? reversed : sameAction ? toFinding(sameAction) : null;
        if (near) {
          status = "needs-luka";
          outcome = `Touches ${findingLabel(near.id)} ("${clipWords(near.title, 80)}"), which Luka declined: he decides.`;
        }
      }
      const autoStart = input.source === "qa-kit" ? 0 : 1;
      const pickJson = input.pick ? JSON.stringify(input.pick) : null;
      const res = this.db
        .prepare(
          `INSERT INTO findings (journey, action, state_class, invariant, title, route, source, status, proof_kind, impact, frequency, confidence, effort, score, invariant_hint, outcome, created_at, updated_at, tries_from, pick_json, auto_start)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.journey,
          input.action,
          input.stateClass,
          input.invariant,
          clipWords(input.title, 160),
          input.route ?? null,
          input.source,
          status,
          input.proofKind,
          impact,
          confidence,
          effort,
          score,
          input.invariantHint ?? null,
          outcome,
          at,
          at,
          at,
          pickJson,
          autoStart
        );
      const id = Number(res.lastInsertRowid);
      this.addObservation(id, input.source, input.route ?? null, at, evidence);
      return { finding: this.get(id) as Finding, created: true };
    });
  }

  private addObservation(findingId: number, source: FindingSource, route: string | null, at: string, evidence: string): void {
    this.db.prepare(`INSERT INTO finding_observations (finding_id, source, route, observed_at, evidence) VALUES (?, ?, ?, ?, ?)`).run(findingId, source, route, at, evidence);
    this.db
      .prepare(
        `DELETE FROM finding_observations WHERE finding_id = ? AND id NOT IN (SELECT id FROM finding_observations WHERE finding_id = ? ORDER BY id DESC LIMIT ?)`
      )
      .run(findingId, findingId, MAX_OBSERVATIONS_KEPT);
  }

  /** Queued jobs ready for automatic dispatch, in claim order (`auto_start = 1`). */
  listQueuedAuto(now: Date, limit = 50): Finding[] {
    const at = now.toISOString();
    const capped = Math.min(Math.max(limit, 1), 500);
    const rows = this.db
      .prepare(`SELECT * FROM findings WHERE ${CLAIMABLE} AND auto_start = 1 ORDER BY score DESC, created_at ASC, id ASC LIMIT ?`)
      .all(at, capped) as unknown as FindingRow[];
    return rows.map(toFinding);
  }

  /** Marks one finding approved for automatic dispatch (used when Luka fixes a QA sweep find). */
  approve(id: number, now: Date): Finding | null {
    const at = now.toISOString();
    return this.tx(() => {
      const f = this.get(id);
      if (!f) return null;
      this.db.prepare(`UPDATE findings SET auto_start = 1, updated_at = ? WHERE id = ?`).run(at, id);
      return this.get(id);
    });
  }

  /** Approves all queued QA-sweep findings for automatic dispatch. */
  approveAllQa(now: Date): Finding[] {
    const at = now.toISOString();
    return this.tx(() => {
      const rows = this.db
        .prepare(`SELECT id FROM findings WHERE source = 'qa-kit' AND status = 'queued' AND auto_start = 0`)
        .all() as { id: number }[];
      if (rows.length === 0) return [];
      this.db.prepare(`UPDATE findings SET auto_start = 1, updated_at = ? WHERE source = 'qa-kit' AND status = 'queued' AND auto_start = 0`).run(at);
      return rows.map((r) => this.get(Number(r.id))).filter((f): f is Finding => Boolean(f));
    });
  }

  /**
   * The atomic claim: the best eligible finding (queued, or claimed with an expired lease)
   * moves to `claimed` for this run with a new fencing token, in one write transaction.
   * Both `vitest` and `browser` findings are eligible. Returns null when nothing is queued.
   * With `only`, the pick is that one finding (Luka tapped Run on it) or nothing: the id only
   * narrows which row is read. The write, the fence and the lease are the same either way.
   */
  claim(
    runId: string,
    slot: number,
    now: Date,
    leaseMs = FINDING_LEASE_MS,
    only?: number,
    opts?: { autoOnly?: boolean; agent?: JobPick["agent"] }
  ): (Finding & { claim: FindingClaim }) | null {
    const at = now.toISOString();
    const until = new Date(now.getTime() + leaseMs).toISOString();
    const guard = opts?.autoOnly ? `${CLAIMABLE} AND auto_start = 1` : CLAIMABLE;
    // A job picked for one agent is only ever claimed by a seat of that agent.
    const mine = (r: FindingRow) => !opts?.agent || (readPickJson(r.pick_json)?.agent ?? opts.agent) === opts.agent;
    return this.tx(() => {
      const row =
        only === undefined
          ? (this.db.prepare(`SELECT * FROM findings WHERE ${guard} ORDER BY score DESC, created_at ASC, id ASC LIMIT 200`).all(at) as unknown as FindingRow[]).find(mine)
          : [this.db.prepare(`SELECT * FROM findings WHERE id = ? AND ${guard}`).get(only, at) as FindingRow | undefined].find((r) => r !== undefined && mine(r));
      if (!row) return null;
      const res = this.db
        .prepare(
          `UPDATE findings SET status = 'claimed', claim_run_id = ?, claim_slot = ?, fence = fence + 1, lease_until = ?, attempts = attempts + 1, job_end = NULL, updated_at = ?
           WHERE id = ? AND ${guard}`
        )
        .run(runId, slot, until, at, row.id, at);
      if (Number(res.changes) !== 1) return null;
      const f = this.get(Number(row.id)) as Finding;
      return { ...f, claim: { id: f.id, fence: f.fence } };
    });
  }

  /**
   * Luka steered a finished run back to work: it takes its finding back with a new token,
   * if the finding is still open (queued or waiting for Luka) and no other run holds it.
   */
  reclaim(id: number, runId: string, slot: number, now: Date, leaseMs = FINDING_LEASE_MS): FindingClaim | null {
    const at = now.toISOString();
    const until = new Date(now.getTime() + leaseMs).toISOString();
    return this.tx(() => {
      const res = this.db
        .prepare(
          `UPDATE findings SET status = 'building', claim_run_id = ?, claim_slot = ?, fence = fence + 1, lease_until = ?, outcome = NULL, job_end = NULL, updated_at = ?
           WHERE id = ? AND (status IN ('queued', 'needs-luka') OR (status IN ('claimed', 'building') AND (claim_run_id = ? OR lease_until <= ?)))`
        )
        .run(runId, slot, until, at, id, runId, at);
      if (Number(res.changes) !== 1) return null;
      const f = this.get(id) as Finding;
      return { id: f.id, fence: f.fence };
    });
  }

  /** True while this run holds the finding's latest fencing token. */
  holds(claim: FindingClaim, runId: string): boolean {
    const f = this.get(claim.id);
    return Boolean(f && f.claimRunId === runId && f.fence === claim.fence && (f.status === "claimed" || f.status === "building"));
  }

  /** Extends the lease (and moves `claimed` to `building` when asked). False when the token is stale. */
  renew(claim: FindingClaim, runId: string, now: Date, o: { building?: boolean; leaseMs?: number } = {}): boolean {
    const until = new Date(now.getTime() + (o.leaseMs ?? FINDING_LEASE_MS)).toISOString();
    const res = this.tx(() =>
      this.db
        .prepare(
          `UPDATE findings SET lease_until = ?, updated_at = ?${o.building ? `, status = 'building'` : ""}
           WHERE id = ? AND claim_run_id = ? AND fence = ? AND status IN ('claimed', 'building')`
        )
        .run(until, now.toISOString(), claim.id, runId, claim.fence)
    );
    return Number(res.changes) === 1;
  }

  /**
   * What the run's end means for its finding (`findingOutcomeFor`). Applies only while the
   * run still holds the latest token, or (for later changes such as Luka merging the PR or
   * reverting it) when no one claimed the finding since this run had it.
   *
   * `release` queues another try and keeps the try counted; `refund` queues it and takes the
   * try back (out of usage, a hub restart, a dry run); `park` keeps it out of the queue until
   * Luka asks again, so a job he stopped never starts by itself.
   */
  settle(claim: FindingClaim, runId: string, outcome: FindingOutcome, now: Date): Finding | null {
    const at = now.toISOString();
    return this.tx(() => {
      const f = this.get(claim.id);
      if (!f) return null;
      const holding = f.claimRunId === runId && f.fence === claim.fence;
      const lastHere = f.claimRunId === null && f.lastRunId === runId && f.fence === claim.fence;
      if (!holding && !lastHere) return null;
      if (outcome.kind === "none") return null;
      let status: FindingStatus;
      let closed: string | null = null;
      let attempts = f.attempts;
      let end: AutoRunEndKind | null = outcome.end;
      let why = outcome.why;
      if (outcome.kind === "release" || outcome.kind === "refund") {
        if (!holding) return null;
        if (outcome.kind === "refund") attempts = Math.max(0, attempts - 1);
        // The ending already says "tries used" at the limit; this is the backstop.
        const spent = attempts >= MAX_FINDING_ATTEMPTS;
        status = spent ? "needs-luka" : "queued";
        if (spent) {
          end = "tries-used";
          why = `${f.attempts} tries did not get it done. Last: ${outcome.why}`;
        }
      } else if (outcome.kind === "resolve") {
        status = "resolved";
        closed = at;
      } else if (outcome.kind === "revert") {
        status = "reverted";
        closed = at;
      } else {
        // `needs-luka` and `park` both wait for him; the ending says which one it is.
        status = "needs-luka";
      }
      this.db
        .prepare(
          `UPDATE findings SET status = ?, outcome = ?, job_end = ?, attempts = ?, claim_run_id = NULL, claim_slot = NULL, lease_until = NULL, last_run_id = ?, updated_at = ?, closed_at = COALESCE(?, closed_at)
           WHERE id = ?`
        )
        .run(status, clipWords(why, 300), end, attempts, runId, at, closed, f.id);
      return this.get(f.id);
    });
  }

  /**
   * Jobs the card can name that have no short title: rows from before ADR 0065, and jobs
   * whose naming call failed. Open jobs first, then what was fixed in the last two days.
   */
  listUntitled(now: Date, limit = 25): Finding[] {
    const since = new Date(now.getTime() - 2 * 86_400_000).toISOString();
    const rows = this.db
      .prepare(
        `SELECT * FROM findings
         WHERE short_title IS NULL
           AND (status IN ('claimed', 'building', 'needs-luka') OR (status = 'queued' AND auto_start = 1) OR (status = 'resolved' AND updated_at >= ?))
         ORDER BY (status = 'resolved') ASC, updated_at DESC, id DESC LIMIT ?`
      )
      .all(since, Math.min(Math.max(limit, 1), 200)) as unknown as FindingRow[];
    return rows.map(toFinding);
  }

  /** Luka's own words for a job, whole (the title keeps the first 120 characters). Null when the hub found it. */
  noteOf(id: number): string | null {
    const rows = this.db.prepare(`SELECT evidence FROM finding_observations WHERE finding_id = ? ORDER BY id ASC LIMIT 20`).all(id) as { evidence: string }[];
    for (const r of rows) {
      const line = r.evidence.split("\n").find((l) => l.startsWith("Luka: "));
      if (line && line.length > 9) return line.slice(6).trim();
    }
    return null;
  }

  /** The short title a naming call wrote, unless Luka's job got one meanwhile. */
  setShortTitle(id: number, title: string): Finding | null {
    const clean = clipWords(title.replace(/\s+/g, " ").trim(), SHORT_TITLE_MAX);
    if (!clean) return null;
    // Not a change to the job itself, so `updated_at` (and with it the order of the lists) stays.
    const res = this.tx(() => this.db.prepare(`UPDATE findings SET short_title = ? WHERE id = ? AND short_title IS NULL`).run(clean, id));
    return Number(res.changes) === 1 ? this.get(id) : null;
  }

  /**
   * A run stopped at a budget ceiling: the finding costs more than a run may spend, so its
   * effort goes up by one and it sinks in the ranking (impact x frequency x confidence /
   * effort). Only the run that holds the finding's latest token may do it.
   */
  demote(claim: FindingClaim, runId: string, now: Date): Finding | null {
    return this.tx(() => {
      const f = this.get(claim.id);
      if (!f || f.claimRunId !== runId || f.fence !== claim.fence) return null;
      const effort = Math.min(MAX_FINDING_EFFORT, f.effort + 1);
      const score = findingScore({ impact: f.impact, frequency: f.frequency, confidence: f.confidence, effort });
      this.db.prepare(`UPDATE findings SET effort = ?, score = ?, updated_at = ? WHERE id = ?`).run(effort, score, now.toISOString(), f.id);
      return this.get(f.id);
    });
  }

  /** Luka's decision: declined stays a tombstone; its inverse needs him later. */
  decline(id: number, reason: string, now: Date): Finding | null {
    return this.setByLuka(id, "declined", reason.trim() ? `Declined by Luka: ${reason.trim()}` : "Declined by Luka.", now);
  }

  /** Luka puts it back in the queue (also from a tombstone: his call overrides it). */
  requeue(id: number, now: Date): Finding | null {
    return this.setByLuka(id, "queued", "Queued again by Luka.", now, { resetAttempts: true });
  }

  /**
   * Luka told more about a job: every run after this one reads it next to his first words. A
   * job that waits for him, or that he says is not fixed after all, goes back in the queue
   * with a fresh count. Null when the job is unknown or a run works on it now.
   */
  addDetail(id: number, evidence: string, now: Date): Finding | null {
    return this.tx(() => {
      const f = this.get(id);
      if (!f || f.status === "claimed" || f.status === "building") return null;
      this.addObservation(id, "luka", f.route, now.toISOString(), evidence.slice(0, MAX_EVIDENCE));
      return f;
    }) && this.requeue(id, now);
  }

  private setByLuka(id: number, status: FindingStatus, outcome: string, now: Date, o: { resetAttempts?: boolean } = {}): Finding | null {
    const at = now.toISOString();
    return this.tx(() => {
      const f = this.get(id);
      if (!f) return null;
      if (f.status === "claimed" || f.status === "building") return f;
      this.db
        .prepare(
          `UPDATE findings SET status = ?, outcome = ?, job_end = NULL, updated_at = ?, closed_at = ?${o.resetAttempts ? ", attempts = 0, tries_from = ?" : ""} WHERE id = ?`
        )
        .run(...[status, clipWords(outcome, 300), at, status === "declined" ? at : null, ...(o.resetAttempts ? [at] : []), id]);
      return this.get(id);
    });
  }
}
