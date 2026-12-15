import type { BriefSection } from "./brief.js";
import type { BriefOfferRecord, MorningBriefRecord } from "./store.js";

/**
 * The morning brief on Calm Home (ADR 0067, Calm slice 10d). Four things kept apart:
 *
 * - Eligibility: today's brief (the watch service's local date), still waiting for a verdict.
 * - Presentation: one visible offer per local date across every surface. A surface claims it
 *   when it is in front and ready to draw it, then records that it showed it.
 * - Later and opening: the offer is done for the day. Neither writes a verdict.
 * - Verdicts: only Approve, Edit and Reject, through the existing verdict route.
 *
 * Pure: the store holds the state, the service owns the clock.
 */

/** One project and its next action, from the brief as built. */
export interface BriefActionLine {
  project: string | null;
  projectId: string | null;
  action: string;
}

type OfferState =
  /** Today's brief waits for a verdict and nobody has shown it: a surface may claim it. */
  | "ready"
  /** A surface holds an unexpired claim and has not shown it yet. */
  | "claimed"
  | "shown"
  | "later"
  | "read"
  /** Approved, edited or rejected: nothing left to offer. */
  | "decided"
  /** An older day's brief: it stays in Inbox, it never interrupts. */
  | "past";

export interface MorningOfferView {
  date: string;
  headline: string;
  level: MorningBriefRecord["level"];
  status: MorningBriefRecord["status"];
  /** The verdict count: the version a verdict must name to land. */
  revision: number;
  lines: BriefActionLine[];
  state: OfferState;
  /** Who holds the claim or showed it: an opaque id each surface picks for itself. */
  claimant: string | null;
  presentedAt: string | null;
  laterAt: string | null;
  readAt: string | null;
}

/** Lines that describe the project, not something to do. */
const NOT_AN_ACTION = /^(and \d+ more\.?|no sweep has run yet\.?|a sweep.* is running\.?|swept main.*)$/i;

function actionOf(line: string): string | null {
  const text = line.replace(/^[✓·!✗]\s*/, "").trim();
  if (!text || !line.startsWith("·") || NOT_AN_ACTION.test(text)) return null;
  return text;
}

/**
 * Up to `max` real lines: each project's first waiting proposal, in the brief's order, then what
 * waits on Luka. Fewer when there are fewer; never filler.
 */
export function briefActionLines(brief: Pick<MorningBriefRecord, "data">, max = 2): BriefActionLine[] {
  const sections = ((brief.data as { sections?: BriefSection[] } | null)?.sections ?? []).filter(
    (s): s is BriefSection => Boolean(s && typeof s.title === "string" && Array.isArray(s.lines))
  );
  const out: BriefActionLine[] = [];
  for (const s of sections) {
    if (out.length >= max) break;
    if (!s.projectId) continue;
    const action = s.lines.map(actionOf).find((a): a is string => a !== null);
    if (action) out.push({ project: s.title, projectId: s.projectId, action });
  }
  const waiting = sections.find((s) => s.id === "decisions");
  for (const line of waiting?.lines ?? []) {
    if (out.length >= max) break;
    const text = line.replace(/^[✓·!✗]\s*/, "").trim();
    // Project proposals are already above as their own lines.
    if (!text || text === "Nothing waiting." || / proposals? waiting for Go, Later or Never\.$/.test(text)) continue;
    out.push({ project: null, projectId: null, action: text });
  }
  return out;
}

/** Where today's offer stands for every surface, from the stored brief and offer alone. */
function offerState(
  brief: Pick<MorningBriefRecord, "date" | "status">,
  offer: BriefOfferRecord | null,
  today: string,
  nowMs: number
): OfferState {
  if (brief.status !== "pending") return "decided";
  if (brief.date !== today) return "past";
  if (offer?.readAt) return "read";
  if (offer?.laterAt) return "later";
  if (offer?.presentedAt) return "shown";
  if (offer?.leaseUntil && Date.parse(offer.leaseUntil) > nowMs) return "claimed";
  return "ready";
}

export function offerView(
  brief: MorningBriefRecord,
  offer: BriefOfferRecord | null,
  revision: number,
  today: string,
  nowMs: number
): MorningOfferView {
  const state = offerState(brief, offer, today, nowMs);
  return {
    date: brief.date,
    headline: brief.headline,
    level: brief.level,
    status: brief.status,
    revision,
    lines: briefActionLines(brief),
    state,
    claimant: state === "claimed" || state === "shown" ? (offer?.presentedBy ?? offer?.claimant ?? null) : null,
    presentedAt: offer?.presentedAt ?? null,
    laterAt: offer?.laterAt ?? null,
    readAt: offer?.readAt ?? null
  };
}
