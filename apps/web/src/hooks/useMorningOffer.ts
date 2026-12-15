import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSourceFreshness } from "./useHomeState.ts";
import { morningTransport } from "../utils/morningOfferApi.ts";
import { MorningOfferPresenter, sendBriefVerdict, type BriefVerdictInput, type BriefVerdictResult, type OfferShown } from "../utils/morningOffer.ts";
import type { Freshness } from "../utils/homeState.ts";
import type { MorningFeed } from "../shared/types/morningOffer.ts";

/** The hub builds the brief on its own schedule; Home only reads it this often while in front. */
const READ_EVERY_MS = 60_000;

export interface MorningOfferHome {
  /** The hub's brief source for Home's state: null with Calm UI off or the watch loop off. */
  feed: { freshness: Freshness; offer: NonNullable<MorningFeed["offer"]> | null; recent: NonNullable<MorningFeed["recent"]> } | null;
  /** The offer this surface showed, for Home to draw. */
  shown: OfferShown | null;
  later: () => void;
  open: (date?: string) => void;
  verdict: (input: BriefVerdictInput) => Promise<BriefVerdictResult>;
}

/**
 * The morning brief on Calm Home (slice 10d), behind Calm UI. Reads the hub's offer (never builds
 * a brief), and claims it only when `surfaceReady` says a drawn Home can show it. Off with Calm UI
 * off: nothing is read, claimed or kept.
 */
export function useMorningOffer(
  enabled: boolean,
  conditions: { surfaceReady: boolean; editing: boolean; slotFree: boolean }
): MorningOfferHome {
  const { surfaceReady, editing, slotFree } = conditions;
  const { freshness, note } = useSourceFreshness(enabled);
  const [feed, setFeed] = useState<MorningFeed | null>(null);
  const [shown, setShown] = useState<OfferShown | null>(null);
  const [foreground, setForeground] = useState(() => typeof document === "undefined" || document.visibilityState === "visible");
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  const seq = useRef(0);
  const claimant = useMemo(
    () => `home-${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
    []
  );
  const presenter = useMemo(() => new MorningOfferPresenter(morningTransport, claimant, setShown), [claimant]);

  const read = useCallback(async () => {
    const mine = ++seq.current;
    const res = await morningTransport.feed();
    // A slower, older answer never replaces a newer one.
    if (mine !== seq.current) return;
    if (res.status === 200) {
      setFeed(res.body);
      note({ type: "ok" });
    } else {
      note({ type: "failed", online: typeof navigator === "undefined" || navigator.onLine !== false });
    }
  }, [note]);

  useEffect(() => {
    if (!enabled) return;
    const visible = () => {
      const front = document.visibilityState === "visible";
      setForeground(front);
      if (front) void read();
    };
    const up = () => {
      setOnline(true);
      void read();
    };
    const down = () => setOnline(false);
    void read();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void read();
    }, READ_EVERY_MS);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, [enabled, read]);

  const offer = feed?.enabled ? (feed.offer ?? null) : null;
  useEffect(() => {
    if (!enabled) return;
    presenter.update(offer, { surfaceReady, editing, slotFree, foreground, online, current: freshness === "current" });
  }, [enabled, presenter, offer, surfaceReady, editing, slotFree, foreground, online, freshness]);

  const later = useCallback(() => presenter.later(), [presenter]);
  const open = useCallback((date?: string) => presenter.open(date), [presenter]);
  const verdict = useCallback(
    async (input: BriefVerdictInput) => {
      const result = await sendBriefVerdict(morningTransport, input);
      void read();
      return result;
    },
    [read]
  );

  const out = useMemo(
    () => (enabled && feed?.enabled ? { freshness, offer, recent: feed.recent ?? [] } : null),
    [enabled, feed, freshness, offer]
  );
  return { feed: out, shown: enabled ? shown : null, later, open, verdict };
}
