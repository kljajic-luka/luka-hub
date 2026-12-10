import type { MessageRecord } from "./db.js";

/**
 * Turn card (ADR 0041, decision 3): the typed note every agent turn ends with.
 *
 * It travels in the same fenced `hub-baton` JSON block as the ADR 0040 baton, so
 * old `{ next, turns_left, note }` blocks still parse (as `version: 1`). A block
 * that uses any v2 field (`act`, `confidence`, `artifacts`, `state_ops`) is
 * validated strictly; an invalid card is reported, never guessed.
 */

export const TURN_ACTS = ["propose", "critique", "approve", "ask_luka", "handoff", "done"] as const;
export type TurnAct = (typeof TURN_ACTS)[number];

export const STATE_OP_KINDS = [
  "set_goal",
  "add_decision",
  "open_question",
  "resolve_question",
  "set_plan"
] as const;
export type StateOpKind = (typeof STATE_OP_KINDS)[number];

/** Stored with the message and applied to the thread state (`threadState.ts`). */
export interface TurnStateOp {
  op: StateOpKind;
  text?: string;
  id?: string;
  steps?: string[];
}

export interface ParsedBatonDirective {
  next: string;
  turnsLeft: number | null;
  note: string | null;
}

export interface TurnCard extends ParsedBatonDirective {
  /** 1 = an ADR 0040 baton block with no v2 fields; 2 = a full turn card. */
  version: 1 | 2;
  act: TurnAct | null;
  confidence: number | null;
  artifacts: string[];
  stateOps: TurnStateOp[];
}

export interface InvalidTurnCard {
  errors: string[];
}

export type TurnCardParse = { ok: true; card: TurnCard } | { ok: false; errors: string[] };

const MAX_ARTIFACTS = 20;
const MAX_STATE_OPS = 20;
const MAX_TEXT = 2_000;
const V2_KEYS = ["act", "confidence", "artifacts", "state_ops", "stateOps"] as const;

export function normalizeBatonSpeaker(raw: string | null | undefined): string {
  const clean = (raw ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!clean) return "";
  if (clean === "user" || clean === "human" || clean === "owner") return "luka";
  if (clean === "stop" || clean === "done" || clean === "end") return "none";
  if (clean === "claude-code") return "claude";
  if (clean === "agy") return "antigravity";
  return clean;
}

function asTrimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseTurnsLeft(raw: unknown): number | null | "invalid" {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return Math.trunc(raw);
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) return Number.parseInt(raw.trim(), 10);
  return "invalid";
}

function parseAct(raw: unknown, errors: string[]): TurnAct | null {
  if (raw === undefined || raw === null) return null;
  const clean = typeof raw === "string" ? raw.trim().toLowerCase().replace(/-/g, "_") : "";
  if ((TURN_ACTS as readonly string[]).includes(clean)) return clean as TurnAct;
  errors.push(`act must be one of ${TURN_ACTS.join(", ")}`);
  return null;
}

function parseConfidence(raw: unknown, errors: string[]): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const n =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d*\.?\d+$/.test(raw.trim())
        ? Number.parseFloat(raw.trim())
        : Number.NaN;
  if (Number.isFinite(n) && n >= 0 && n <= 1) return n;
  errors.push("confidence must be a number from 0 to 1");
  return null;
}

function parseArtifacts(raw: unknown, errors: string[]): string[] {
  if (raw === undefined || raw === null) return [];
  const list = typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : null;
  if (!list || !list.every((item) => typeof item === "string")) {
    errors.push("artifacts must be a list of strings");
    return [];
  }
  const clean = list.map((item: string) => item.trim().slice(0, MAX_TEXT)).filter(Boolean);
  if (clean.length > MAX_ARTIFACTS) {
    errors.push(`artifacts can list at most ${MAX_ARTIFACTS} items`);
    return [];
  }
  return clean;
}

function parseStateOp(raw: unknown, index: number, errors: string[]): TurnStateOp | null {
  const where = `state_ops[${index}]`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    errors.push(`${where} must be an object`);
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const op = typeof obj.op === "string" ? obj.op.trim().toLowerCase() : "";
  if (!(STATE_OP_KINDS as readonly string[]).includes(op)) {
    errors.push(`${where}.op must be one of ${STATE_OP_KINDS.join(", ")}`);
    return null;
  }
  const text = asTrimmedString(obj.text)?.slice(0, MAX_TEXT) ?? null;
  const id = asTrimmedString(obj.id)?.slice(0, 200) ?? null;
  if (op === "set_plan") {
    const steps = Array.isArray(obj.steps)
      ? obj.steps.filter((s): s is string => typeof s === "string" && Boolean(s.trim()))
      : [];
    if (!Array.isArray(obj.steps) || steps.length === 0 || steps.length !== obj.steps.length) {
      errors.push(`${where}: set_plan needs steps, a non-empty list of strings`);
      return null;
    }
    return { op, steps: steps.map((s) => s.trim().slice(0, MAX_TEXT)) };
  }
  if (op === "resolve_question") {
    if (!id && !text) {
      errors.push(`${where}: resolve_question needs an id or text`);
      return null;
    }
    return { op, ...(id ? { id } : {}), ...(text ? { text } : {}) };
  }
  if (!text) {
    errors.push(`${where}: ${op} needs text`);
    return null;
  }
  return { op: op as StateOpKind, text, ...(id ? { id } : {}) };
}

function parseStateOps(raw: unknown, errors: string[]): TurnStateOp[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    errors.push("state_ops must be a list");
    return [];
  }
  if (raw.length > MAX_STATE_OPS) {
    errors.push(`state_ops can hold at most ${MAX_STATE_OPS} ops`);
    return [];
  }
  const ops: TurnStateOp[] = [];
  raw.forEach((item, index) => {
    const parsed = parseStateOp(item, index, errors);
    if (parsed) ops.push(parsed);
  });
  return ops;
}

/** Validates one card object (already JSON-parsed, or built from Grok frontmatter). */
export function parseTurnCard(raw: unknown): TurnCardParse {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, errors: ["the card must be a JSON object"] };
  }
  const obj = raw as Record<string, unknown>;
  const isV2 = V2_KEYS.some((key) => obj[key] !== undefined && obj[key] !== null);
  const errors: string[] = [];

  const note =
    asTrimmedString(obj.note)?.slice(0, MAX_TEXT) ??
    asTrimmedString(obj.handoff_note)?.slice(0, MAX_TEXT) ??
    null;
  const turnsRaw = parseTurnsLeft(obj.turns_left ?? obj.turnsLeft);
  const act = isV2 ? parseAct(obj.act, errors) : null;
  let next = typeof obj.next === "string" ? normalizeBatonSpeaker(obj.next) : "";

  if (!isV2) {
    // ADR 0040 baton: lenient as before, but a block without `next` is now reported.
    if (!next) return { ok: false, errors: ["next is required"] };
    return {
      ok: true,
      card: {
        version: 1,
        next,
        turnsLeft: turnsRaw === "invalid" ? null : turnsRaw,
        note,
        act: null,
        confidence: null,
        artifacts: [],
        stateOps: []
      }
    };
  }

  if (turnsRaw === "invalid") errors.push("turns_left must be a whole number of 0 or more");
  if (obj.next !== undefined && typeof obj.next !== "string") errors.push("next must be a string");
  if (!next && act === "ask_luka") next = "luka";
  if (!next && act === "done") next = "none";
  // A card that only records state hands back to Luka, like a reply with no card.
  const rawOps = obj.state_ops ?? obj.stateOps;
  const stateOnly = obj.act === undefined && obj.next === undefined && Array.isArray(rawOps) && rawOps.length > 0;
  if (!next && stateOnly) next = "luka";
  if (!next && typeof obj.next !== "string" && obj.next !== undefined) {
    // already reported as "next must be a string"
  } else if (!next) {
    errors.push("next is required unless act is ask_luka or done");
  }
  if (act === "ask_luka" && next && next !== "luka") errors.push("act ask_luka must hand to luka");
  if (act === "done" && next && next !== "none" && next !== "luka") {
    errors.push("act done must hand to none or luka");
  }
  const confidence = parseConfidence(obj.confidence, errors);
  const artifacts = parseArtifacts(obj.artifacts, errors);
  const stateOps = parseStateOps(obj.state_ops ?? obj.stateOps, errors);

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    card: {
      version: 2,
      next,
      turnsLeft: turnsRaw === "invalid" ? null : turnsRaw,
      note,
      act,
      confidence,
      artifacts,
      stateOps
    }
  };
}

export interface ExtractedTurnCard {
  cleanedText: string;
  card: TurnCard | null;
  /** The raw JSON object of the chosen card, for merging with Grok frontmatter. */
  raw: Record<string, unknown> | null;
  /** Set only when no valid card was found but at least one block was broken. */
  invalid: InvalidTurnCard | null;
}

/**
 * Extracts and strips fenced `hub-baton` turn cards from a reply. The last valid
 * card wins. Broken blocks stay in the text verbatim (Luka sees them if the
 * repair fails) and are reported in `invalid`. Empty blocks are stripped.
 */
export function extractTurnCard(text: string): ExtractedTurnCard {
  if (!text) return { cleanedText: "", card: null, raw: null, invalid: null };

  const blockRe = /```hub-baton\s*\n([\s\S]*?)\n```/gi;
  let card: TurnCard | null = null;
  let raw: Record<string, unknown> | null = null;
  let lastErrors: string[] | null = null;
  const strip: Array<{ start: number; end: number }> = [];

  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(text)) !== null) {
    const range = { start: match.index, end: match.index + match[0].length };
    const body = match[1].trim();
    if (!body) {
      strip.push(range);
      continue;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(body);
    } catch (err) {
      lastErrors = [`the card is not valid JSON (${err instanceof Error ? err.message : "parse error"})`];
      continue;
    }
    const parsed = parseTurnCard(parsedJson);
    if (!parsed.ok) {
      lastErrors = parsed.errors;
      continue;
    }
    card = parsed.card;
    raw = parsedJson as Record<string, unknown>;
    strip.push(range);
  }

  let cleanedText = text;
  if (strip.length > 0) {
    cleanedText = "";
    let cursor = 0;
    for (const range of strip) {
      cleanedText += text.slice(cursor, range.start);
      cursor = range.end;
    }
    cleanedText += text.slice(cursor);
    cleanedText = cleanedText.replace(/\n{3,}/g, "\n\n").trim();
  }

  return {
    cleanedText,
    card,
    raw,
    invalid: !card && lastErrors ? { errors: lastErrors } : null
  };
}

/**
 * Builds a card from Grok `replies/<id>.md` frontmatter, merged over any card in
 * the body (frontmatter wins per field; `state_ops` can only come from the body).
 * Returns null when neither has a card.
 */
export function turnCardFromFrontmatter(
  meta: Record<string, string | null | undefined>,
  body: ExtractedTurnCard
): { card: TurnCard | null; invalid: InvalidTurnCard | null } {
  const fm: Record<string, unknown> = {};
  // Flat YAML values; drop trailing `# comments` copied from the protocol template.
  // Only on enum/number fields: notes and artifacts may hold "PR #81".
  const clean = (value: string | null | undefined, stripComment = true) =>
    (stripComment ? (value ?? "").replace(/\s+#.*$/, "") : (value ?? "")).trim();
  const pick = (key: string, value: string | null | undefined, stripComment = true) => {
    const v = clean(value, stripComment);
    if (v !== "" && v !== "null") fm[key] = v;
  };
  pick("next", meta.next);
  pick("turns_left", meta.turns_left ?? meta.turnsLeft);
  pick("note", meta.handoff_note ?? meta.note, false);
  pick("act", meta.act);
  pick("confidence", meta.confidence);
  const artifacts = clean(meta.artifacts, false);
  if (artifacts && artifacts !== "null" && artifacts !== "[]") {
    fm.artifacts = artifacts
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
  }

  if (Object.keys(fm).length === 0) return { card: body.card, invalid: body.invalid };
  if (fm.next === undefined && fm.act === undefined) {
    // Only a note or turns_left in frontmatter: keep the ADR 0040 behaviour
    // (no frontmatter baton without `next`) and fall back to the body card.
    return { card: body.card, invalid: body.invalid };
  }
  const parsed = parseTurnCard({ ...(body.raw ?? {}), ...fm });
  return parsed.ok ? { card: parsed.card, invalid: null } : { card: null, invalid: { errors: parsed.errors } };
}

function speakerOf(m: MessageRecord): string {
  const persona = typeof m.metadata?.personaId === "string" ? m.metadata.personaId : null;
  return normalizeBatonSpeaker(m.agent === "grok" && persona ? persona : m.agent);
}

/**
 * True when `speaker` was already asked to repair a card and the reply being
 * handled now is its answer to that request (one repair per card, ADR 0041).
 */
export function isTurnCardRepairReply(
  messages: readonly MessageRecord[],
  speaker: string
): boolean {
  const who = normalizeBatonSpeaker(speaker);
  let noticeIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.role === "user") break;
    if (
      m.role === "system" &&
      m.metadata?.turnCardRepair === true &&
      normalizeBatonSpeaker(String(m.metadata.speaker ?? "")) === who
    ) {
      noticeIndex = i;
      break;
    }
  }
  if (noticeIndex < 0) return false;
  const repliesSince = messages
    .slice(noticeIndex + 1)
    .filter((m) => m.role === "assistant" && m.metadata?.pending !== true && speakerOf(m) === who);
  return repliesSince.length <= 1;
}

/** The reply text stored with the repair notice, to forward after a card-only repair. */
export function originalReplyForRepair(
  messages: readonly MessageRecord[],
  speaker: string
): string | null {
  const who = normalizeBatonSpeaker(speaker);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.role === "user") return null;
    if (
      m.role === "system" &&
      m.metadata?.turnCardRepair === true &&
      normalizeBatonSpeaker(String(m.metadata.speaker ?? "")) === who
    ) {
      return typeof m.metadata.originalReply === "string" ? m.metadata.originalReply : null;
    }
  }
  return null;
}

export function buildTurnCardRepairPrompt(errors: readonly string[]): string {
  return [
    "Your last reply ended with a `hub-baton` turn card the hub could not read:",
    ...errors.slice(0, 8).map((e) => `- ${e}`),
    "",
    "Reply with only a corrected card in a fenced `hub-baton` JSON block. Keep the same decision and state_ops; do not redo the work.",
    "```hub-baton",
    '{ "act": "handoff", "confidence": 0.8, "artifacts": [], "next": "grok-critic", "turns_left": 3, "note": "1-line handoff note", "state_ops": [] }',
    "```",
    `act: ${TURN_ACTS.join(" | ")}. confidence: 0 to 1. state_ops: { "op": ${STATE_OP_KINDS.map((k) => `"${k}"`).join(" | ")}, "text": "..." } (set_plan uses "steps": [...]).`
  ].join("\n");
}
