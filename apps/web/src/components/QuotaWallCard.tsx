import { useEffect, useRef, useState } from "react";
import { cancelResetWait, fetchQuotaWall, waitForReset } from "../api.ts";
import type { AccountAgentId } from "../types.ts";
import type { QuotaWallView } from "../shared/types/accounts.ts";
import { wallCard, type WallAction, type WallTarget } from "../utils/quotaWall.ts";
import { RUN_ERROR_BUTTON, RunErrorFrame } from "./RunErrorFrame.tsx";

/** What the thread hands the card: where it sits, who can carry on, and how a request is sent. */
export interface QuotaWallContext {
  threadId: string;
  messageId: string;
  /** The failed reply is still the last thing in the thread. */
  isLast: boolean;
  /** The reply has a request waiting on the reset clock, or had one. */
  hasWait: boolean;
  target: WallTarget | null;
  /** Sends the request the hub composed to an engine; the same engine is a retry. */
  onSend: (agent: AccountAgentId, prompt: string) => void;
  /** The hub sent the waiting request itself: the thread on this page should catch up. */
  onHubSent: () => void;
}

/** setTimeout holds at most 2^31 - 1 ms; a weekly reset fits. */
const MAX_TIMER = 2_147_000_000;

/**
 * The out-of-usage card at the failed turn (agents plan, slice d). Two ways on: another engine
 * now, or the same engine after the reset. The hub sends a waiting request once and only
 * because of the click here; a missed or unclear send is shown and never replayed.
 */
export function QuotaWallCard({
  agent,
  rawDetail,
  busy,
  wall
}: {
  agent: string;
  rawDetail: string;
  busy: boolean;
  wall: QuotaWallContext;
}) {
  const { threadId, messageId, isLast, hasWait, target } = wall;
  const [view, setView] = useState<QuotaWallView | null>(null);
  const [load, setLoad] = useState<"loading" | "slow" | "failed" | "ready">("loading");
  const [now, setNow] = useState(() => Date.now());
  const [tick, setTick] = useState(0);
  const [acting, setActing] = useState<"wait" | "cancel_wait" | null>(null);
  const [slowAct, setSlowAct] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const hasView = useRef(false);

  // A reply that is neither last nor waiting has nothing to ask the hub: it only says so.
  // A wait this card has seen keeps it asking until the page's own copy of the reply catches up.
  const wanted = (isLast || hasWait || Boolean(view?.wait)) && !messageId.startsWith("local-");
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const slow = window.setTimeout(() => {
      if (live && !hasView.current) setLoad("slow");
    }, 300);
    fetchQuotaWall(threadId, messageId)
      .then((next) => {
        if (!live) return;
        hasView.current = true;
        setView(next);
        setLoad("ready");
        setNow(Date.now());
      })
      .catch(() => {
        // A card that already shows a state keeps it; the next check tries again.
        if (live && !hasView.current) setLoad("failed");
        if (live) setNow(Date.now());
      })
      .finally(() => window.clearTimeout(slow));
    return () => {
      live = false;
      window.clearTimeout(slow);
    };
  }, [wanted, isLast, threadId, messageId, tick]);

  const card = wallCard({
    agent,
    isLast,
    load: wanted ? load : messageId.startsWith("local-") ? "loading" : "ready",
    view: wanted ? view : null,
    target,
    now
  });

  // Ask again when the state is due to change: at the reset, or when a waiting request is sent.
  const recheckAt = card.recheckAt;
  useEffect(() => {
    if (recheckAt === null) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.min(MAX_TIMER, Math.max(1_000, recheckAt - Date.now())));
    const onVisible = () => {
      if (document.visibilityState === "visible") setTick((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [recheckAt, now]);

  // The hub's own send reaches the open thread at once, so its reply streams in without a reload.
  const sent = view?.wait?.state === "running" || view?.wait?.state === "done" ? view.wait.state : null;
  const toldSent = useRef<string | null>(null);
  const onHubSent = wall.onHubSent;
  useEffect(() => {
    if (!sent || !isLast || toldSent.current === sent) return;
    toldSent.current = sent;
    onHubSent();
  }, [sent, isLast, onHubSent]);

  useEffect(() => {
    if (!acting) return;
    const timer = window.setTimeout(() => setSlowAct(true), 300);
    return () => {
      window.clearTimeout(timer);
      setSlowAct(false);
    };
  }, [acting]);

  const run = (action: WallAction) => {
    setNote(null);
    if (action.id === "reload") {
      setLoad("loading");
      setTick((n) => n + 1);
      return;
    }
    if (action.id === "continue" || action.id === "retry") {
      wall.onSend(action.agent, action.prompt);
      return;
    }
    setActing(action.id);
    (action.id === "wait" ? waitForReset(threadId, messageId) : cancelResetWait(threadId, messageId))
      .then((next) => {
        hasView.current = true;
        setView(next);
        setNow(Date.now());
      })
      .catch((err: unknown) => {
        setNote(err instanceof Error && err.message ? err.message : "The hub did not answer. Nothing was changed.");
        setTick((n) => n + 1);
      })
      .finally(() => setActing(null));
  };

  return (
    <RunErrorFrame headline={card.headline} rawDetail={rawDetail} data-quota-wall={view?.wait?.state ?? (view ? "open" : load)}>
      {card.lines.map((line) => (
        <p key={line} className="mt-0.5 text-meta leading-snug text-fg-2">{line}</p>
      ))}
      {note && <p className="mt-1 text-meta leading-snug text-attention">{note}</p>}
      {card.actions.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {card.actions.map((action) => (
            <button
              key={action.id}
              type="button"
              data-wall-action={action.id}
              disabled={busy || acting !== null}
              onClick={() => run(action)}
              className={`${RUN_ERROR_BUTTON} ${action.primary ? "btn-primary" : ""}`}
            >
              {action.label}
            </button>
          ))}
          {slowAct && <span className="text-caption text-fg-3">{acting === "wait" ? "Saving the request…" : "Cancelling…"}</span>}
        </div>
      )}
    </RunErrorFrame>
  );
}
