/**
 * The morning brief's Home routes (Calm slice 10d). A network failure is `status: 0` (unknown),
 * never a refusal: the caller asks again or reconciles before acting.
 */
import type { MorningFeed, OfferAction, OfferReply } from "../shared/types/morningOffer.ts";
import type { MorningBriefRecord } from "../types.ts";
import { hubCall as call, type HubResponse } from "./hubCall.ts";

interface VerdictReply {
  brief?: MorningBriefRecord;
  revision?: number;
  code?: string;
  error?: string;
}

export type MorningResponse<T> = HubResponse<T>;

const datePath = (date: string) => `/api/morning-brief/${encodeURIComponent(date)}`;

export const morningTransport = {
  feed: () => call<MorningFeed>("/api/morning-brief"),
  offer: (date: string, body: { action: OfferAction; claimant?: string; token?: string }) => call<OfferReply>(`${datePath(date)}/offer`, body),
  verdict: (date: string, body: { verdict: "approved" | "edited" | "rejected"; markdown?: string; reason?: string; expectedRevision: number }) =>
    call<VerdictReply>(`${datePath(date)}/verdict`, { ...body, via: "home" }),
  current: (date: string) => call<VerdictReply>(datePath(date))
};

export type MorningTransport = typeof morningTransport;
