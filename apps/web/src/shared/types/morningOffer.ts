/**
 * The morning brief as Calm Home sees it (ADR 0067, Calm slice 10d). The hub decides whether the
 * day's offer may be shown; the app claims it, shows it once and closes it. Mirrors
 * `apps/server/src/watch/offer.ts`.
 */

type BriefLevel = "ok" | "info" | "warn" | "fail";
type BriefStatus = "pending" | "approved" | "edited" | "rejected";

/** One project and its next action, from the brief as built. */
export interface BriefActionLine {
  project: string | null;
  projectId: string | null;
  action: string;
}

type OfferState = "ready" | "claimed" | "shown" | "later" | "read" | "decided" | "past";

export interface MorningOfferView {
  date: string;
  headline: string;
  level: BriefLevel;
  status: BriefStatus;
  /** The verdict count: the version a verdict from Home must name to land. */
  revision: number;
  lines: BriefActionLine[];
  state: OfferState;
  /** Who holds the claim or showed it: an opaque id per surface. */
  claimant: string | null;
  presentedAt: string | null;
  laterAt: string | null;
  readAt: string | null;
}

export interface MorningFeed {
  enabled: boolean;
  /** Missing from a hub older than slice 10d: no offer, nothing claimed. */
  offer?: MorningOfferView | null;
  recent?: Array<{ date: string; headline: string; status: BriefStatus; verdictAt: string | null }>;
}

export type OfferAction = "claim" | "present" | "release" | "later" | "read";

export interface OfferReply {
  outcome?: "granted" | "presented" | "released" | "later" | "read";
  code?: string;
  token?: string;
  offer?: MorningOfferView | null;
}
