import { isProvisionalExpired, isoDay, type ProvisionalRecord, type RecordResolution } from "./provisional.js";
import type { CoreRecord } from "./resolver.js";

/**
 * The Weekly Diff Digest (ADR 0042 decision 8, ledger P06): on Sunday, at most 7 cards, each a
 * provisional record with Luka's own words and the prior / proposed text. One tap each: Accept
 * (it becomes confirmed), Edit (accept with his wording), Drop, and Undo after any of them.
 * Pure: the server reads the brain, this decides what is shown and in what order.
 */

export const DIGEST_MAX_CARDS = 7;
/** A record expiring within this many days is shown ahead of calmer ones. */
export const DIGEST_EXPIRING_DAYS = 7;

export type DigestCardKind = "conflict" | "revision" | "tension" | "new" | "duplicate";

export interface DigestCard {
  /** The record id. */
  id: string;
  kind: DigestCardKind;
  type: ProvisionalRecord["type"];
  title: string;
  /** Luka's verbatim words from the walk. */
  quote: string;
  /** What the brain says now on this subject (the record it revises or clashes with). */
  prior?: { id: string; text: string; source: "core" | "record" };
  /** What Accept writes. */
  proposed: string;
  statement: string;
  yes?: string;
  no?: string;
  created: string;
  expires: string;
  sensitivity: ProvisionalRecord["sensitivity"];
  resolution?: RecordResolution;
  /** ADR 0042 decision 8: touches a confirmed record, so it never settles without his click. */
  needsClick: boolean;
  /** Accept will rewrite this `core.md` line. */
  editsCore?: string;
}

export interface Digest {
  /** The Sunday this digest belongs to, `YYYY-MM-DD`. */
  week: string;
  cards: DigestCard[];
  /** Records waiting beyond the 7 shown: they come next week (or after these are done). */
  waiting: number;
}

/** The `YYYY-MM-DD` of the Sunday that starts the week `now` is in (local time). */
export function digestWeek(now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Sunday from 6:00 local time: when the digest card shows on Home by itself. */
export function isDigestTime(now: Date, fromHour = 6): boolean {
  return now.getDay() === 0 && now.getHours() >= fromHour;
}

export function proposedText(r: Pick<ProvisionalRecord, "statement" | "yes" | "no">): string {
  return [r.statement, r.yes ? `Yes: ${r.yes}` : "", r.no ? `No: ${r.no}` : ""].filter(Boolean).join(" ");
}

function kindOf(r: ProvisionalRecord): DigestCardKind {
  switch (r.resolution?.class) {
    case "CON":
      return "conflict";
    case "REV":
      return "revision";
    case "TENSION":
      return "tension";
    case "DUP":
      return "duplicate";
    default:
      return "new";
  }
}

const KIND_RANK: Record<DigestCardKind, number> = { conflict: 0, revision: 1, tension: 2, new: 3, duplicate: 4 };

function daysLeft(expires: string, now: Date): number {
  const end = new Date(`${expires}T00:00:00Z`).getTime();
  return Math.floor((end - new Date(`${isoDay(now)}T00:00:00Z`).getTime()) / (24 * 60 * 60 * 1000));
}

/**
 * The cards for this week: provisional records not yet expired, those that need a click first
 * (a clash with something confirmed), then the ones expiring soonest, then the surest. Capped at 7.
 */
export function buildDigest(opts: {
  now: Date;
  records: ProvisionalRecord[];
  core: CoreRecord[];
  /** Confirmed records, so a REV or CON against one shows its text as the prior. */
  confirmed?: ProvisionalRecord[];
  max?: number;
}): Digest {
  const max = opts.max ?? DIGEST_MAX_CARDS;
  const coreById = new Map(opts.core.map((c) => [c.id, c]));
  const recordById = new Map([...(opts.confirmed ?? []), ...opts.records].map((r) => [r.id, r]));
  const live = opts.records.filter((r) => (r.status ?? "provisional") === "provisional" && !isProvisionalExpired(r.expires, opts.now));

  const cards: DigestCard[] = live.map((r) => {
    const target = r.resolution?.target;
    const core = target ? coreById.get(target) : undefined;
    const rec = !core && target ? recordById.get(target) : undefined;
    const prior = core
      ? { id: core.id, text: core.text, source: "core" as const }
      : rec
        ? { id: rec.id, text: `${rec.title}: ${proposedText(rec)}`, source: "record" as const }
        : undefined;
    const clash = r.resolution?.class === "REV" || r.resolution?.class === "CON" || r.resolution?.class === "TENSION";
    const needsClick = Boolean(clash && (core || rec?.status === "confirmed"));
    // Only a cloud-safe REV or CON rewrites a core line; a local-only record never enters the core.
    const editsCore =
      core?.labeled && r.sensitivity === "cloud_safe" && (r.resolution?.class === "REV" || r.resolution?.class === "CON") ? core.id : undefined;
    return {
      id: r.id,
      kind: kindOf(r),
      type: r.type,
      title: r.title,
      quote: r.quote,
      ...(prior ? { prior } : {}),
      proposed: proposedText(r),
      statement: r.statement,
      ...(r.yes ? { yes: r.yes } : {}),
      ...(r.no ? { no: r.no } : {}),
      created: r.created,
      expires: r.expires,
      sensitivity: r.sensitivity,
      ...(r.resolution ? { resolution: r.resolution } : {}),
      needsClick,
      ...(editsCore ? { editsCore } : {})
    };
  });

  const confidence = new Map(live.map((r) => [r.id, r.confidence]));
  cards.sort((a, b) => {
    if (a.needsClick !== b.needsClick) return a.needsClick ? -1 : 1;
    const soonA = daysLeft(a.expires, opts.now) <= DIGEST_EXPIRING_DAYS;
    const soonB = daysLeft(b.expires, opts.now) <= DIGEST_EXPIRING_DAYS;
    if (soonA !== soonB) return soonA ? -1 : 1;
    if (KIND_RANK[a.kind] !== KIND_RANK[b.kind]) return KIND_RANK[a.kind] - KIND_RANK[b.kind];
    return (confidence.get(b.id) ?? 0) - (confidence.get(a.id) ?? 0) || a.id.localeCompare(b.id);
  });

  return { week: digestWeek(opts.now), cards: cards.slice(0, max), waiting: Math.max(0, cards.length - max) };
}

/**
 * The `core.md` line an accepted REV or CON writes: same id, this month, the new text. Throws
 * when the id is not on a record line, so a moved line is never written twice.
 */
export function replaceCoreLine(core: string, id: string, text: string, now: Date): { core: string; previous: string } {
  const lines = core.split("\n");
  const re = new RegExp(`^(\\s*-\\s*)\\[${id.replace(/[-]/g, "\\-")}\\s*\\|\\s*[\\d-]+\\]\\s*(.+)$`);
  const index = lines.findIndex((l) => re.test(l));
  if (index < 0) throw new Error(`core.md has no line for ${id}`);
  const previous = lines[index];
  const prefix = re.exec(previous)![1];
  const month = isoDay(now).slice(0, 7);
  lines[index] = `${prefix}[${id} | ${month}] ${text.replace(/\s+/g, " ").trim()}`;
  return { core: lines.join("\n"), previous };
}
