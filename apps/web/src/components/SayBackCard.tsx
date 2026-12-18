import * as Popover from "@radix-ui/react-popover";
import { Footprints, Loader2, Lock, Undo2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchSayBack, sayBackAction, startSayBack } from "../api.ts";
import type { SayBackCard as SayBackCardData, SayBackItem, SayBackState } from "../types.ts";

interface SayBackCardProps {
  threadId: string;
  header?: boolean;
  /** The thread's last message: a Say-Back older than it offers to run again. */
  lastMessageId: string | null;
  /** A turn is streaming: the card waits for the walk to settle. */
  busy: boolean;
  onNotBrainstorm: () => void;
}

const TYPE_LABEL: Record<SayBackItem["type"], string> = {
  principle: "Principle",
  decision: "Decision",
  killed_idea: "Killed idea",
  goal: "Goal",
  open_question: "Open question"
};

/** The resolver's class in one line (Stage 5, BELIEFMEM); nothing for a plain new record. */
export function resolutionLine(item: Pick<SayBackItem, "resolution" | "filed">): string | null {
  const r = item.resolution;
  if (!r || r.class === "EXP") return null;
  const t = r.target ?? "a record";
  switch (r.class) {
    case "DUP":
      return `Already in the brain (${t}), so not filed`;
    case "DROP":
      return `Not filed: ${r.reason || "not worth keeping"}`;
    case "REV":
      return `Revises ${t}; waits for your click on Sunday`;
    case "CON":
      return `Contradicts ${t}; waits for your click on Sunday`;
    case "TENSION":
      return `Pulls against ${t}; both can hold`;
  }
}

/** "Wraps up by itself at 14:32" while a walk is quiet and not yet said back. */
export function autoStartLine(autoAt: string | undefined, now = Date.now()): string | null {
  if (!autoAt) return null;
  const at = new Date(autoAt);
  if (Number.isNaN(at.getTime())) return null;
  if (at.getTime() <= now) return "Waiting for recap";
  return `Recap scheduled · ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

export function recapLabel(state: SayBackState | null, last: string | null, busy: boolean, error: boolean, now = Date.now()): string {
  if (error || !state) return "Recap unavailable";
  const { card, model, autoAt } = state;
  if (card?.status === "running") return "Preparing recap";
  if (card?.status === "failed") return "Recap failed";
  const scheduled = !busy && (!card || card.upToMessageId !== last) && autoStartLine(autoAt, now);
  if (model?.available && scheduled) return scheduled;
  if (card?.status === "ready") {
    const n = card.items.filter(i => i.filed && !i.filed.revertedAt).length;
    return `Recap ready · ${n} saved`;
  }
  if (card?.status === "empty") return "Recap empty";
  return model?.available ? "Local recap" : "Recap unavailable";
}

/** Pure split of a card into its three parts (ADR 0042: what I heard, what I filed, still open). */
export function sayBackParts(card: SayBackCardData): { filed: SayBackItem[]; heard: SayBackItem[]; open: SayBackItem[] } {
  const filed = card.items.filter((i) => i.filed);
  const rest = card.items.filter((i) => !i.filed);
  return {
    filed,
    heard: rest.filter((i) => i.type !== "open_question"),
    open: rest.filter((i) => i.type === "open_question")
  };
}

/**
 * The End-of-Walk Say-Back (ADR 0042 decision 8): after a brainstorm, the local model says back
 * what it heard, in Luka's own quoted words. Up to 3 records are already filed for 21 days, each
 * one tap from revert; the rest are one tap from filing. Nothing here leaves the Mac.
 */
export function SayBackCard({ threadId, lastMessageId, busy, onNotBrainstorm, header = false }: SayBackCardProps) {
  const [state, setState] = useState<SayBackState | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);

  const [readFailed, setReadFailed] = useState(false);
  const [, tick] = useState(0);
  const load = useCallback(async () => {
    try {
      setState(await fetchSayBack(threadId));
      setReadFailed(false);
    } catch {
      setReadFailed(true);
    }
  }, [threadId]);

  // A new thread starts blank; the load below (keyed on the last turn too) fills it.
  useEffect(() => {
    setState(null);
    setError(null);
  }, [load]);

  const running = state?.card?.status === "running";
  // A quiet walk starts its Say-Back on the server by itself: look again until it shows.
  const waitingForAuto = Boolean(state?.autoAt) && !running;
  useEffect(() => {
    if (!waitingForAuto) return;
    const id = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(id);
  }, [waitingForAuto, load]);
  // Refresh the label at the deadline; only the server can confirm that work started.
  useEffect(() => {
    if (!header || !state?.autoAt) return;
    const delay = Date.parse(state.autoAt) - Date.now();
    if (!(delay > 0)) return;
    const timer = window.setTimeout(() => tick(n => n + 1), delay + 1);
    return () => window.clearTimeout(timer);
  }, [header, state?.autoAt]);
  // A new turn moves the quiet clock, so the card asks again.
  useEffect(() => {
    void load();
  }, [lastMessageId, load]);
  useEffect(() => {
    if (!running) return;
    pollRef.current = window.setInterval(() => void load(), 1500);
    return () => {
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
      pollRef.current = null;
    };
  }, [running, load]);

  const run = async () => {
    setError(null);
    try {
      const card = await startSayBack(threadId);
      setState((prev) => ({ model: prev?.model ?? null, filing: prev?.filing ?? false, card }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The Say-Back did not start.");
    }
  };

  const act = async (action: "file" | "revert", key: string) => {
    setBusyKey(key);
    setError(null);
    try {
      const card = await sayBackAction(threadId, action, key);
      setState((prev) => (prev ? { ...prev, card } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The brain did not take that. Try again.");
    } finally {
      setBusyKey(null);
    }
  };

  if (!header && (!state || busy)) return null;
  if (!state) return header && readFailed ? <button type="button" title="Retry local recap status" onClick={() => void load()}>Recap unavailable · Retry</button> : null;
  const card = state.card;
  const stale = !card || (card.status !== "running" && card.upToMessageId !== lastMessageId);
  const modelMissing = state.model ? !state.model.available : true;

  const details = (
    <section
      data-craft="say-back-card"
      aria-label="Say-Back"
      className={header ? "" : "mx-auto mb-10 w-full max-w-3xl px-4 sm:px-6"}
    >
      <div className="rounded-lg bg-surface-raised px-4 py-3 hairline">
        {header && <div className="mb-2 space-y-1 text-meta text-fg-2">
          <p>A dictated first prompt can mark this thread as a brainstorm. Another message from you resets the quiet period. The local model reviews your words on this Mac.</p>
          {state.filing && <p>Automatic filing is on: up to three provisional notes may be saved for 21 days. You can undo a save below.</p>}
          {readFailed && <button type="button" onClick={() => void load()}>Couldn’t refresh the status. Retry</button>}
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-ui font-semibold text-fg">
            <Footprints aria-hidden className="h-4 w-4 text-fg-3" />
            {header ? "Local recap" : "Say-Back"}
            <span className="font-normal text-meta text-fg-3">
              {running
                ? "Reading your walk on this Mac…"
                : stale && autoStartLine(state.autoAt)
                  ? autoStartLine(state.autoAt)
                  : card?.status === "ready"
                    ? summary(card)
                    : "Runs on this Mac"}
            </span>
          </span>
          <span className="flex gap-1.5">
            {stale && !running && (
              <button
                type="button"
                disabled={modelMissing || busy}
                onClick={() => void run()}
                className="hit-44 rounded-full bg-accent-tint px-3 py-1 text-meta font-medium text-fg press hairline hover:bg-surface-hover disabled:opacity-50"
              >
                {header ? "Recap now" : card ? "Say back again" : "Wrap up the walk"}
              </button>
            )}
            {!running && (
              <button
                type="button"
                onClick={onNotBrainstorm}
                className="hit-44 rounded-full px-3 py-1 text-meta font-medium text-fg-3 press hairline hover:bg-surface-hover hover:text-fg"
              >
                {header ? "Turn off for this thread" : "Not a walk"}
              </button>
            )}
          </span>
        </div>

        {running && (
          <p role="status" className="mt-2 flex items-center gap-2 text-meta text-fg-3">
            <Loader2 aria-hidden className="h-3.5 w-3.5 motion-safe:animate-spin" />
            Local model, about 30 seconds. Your words stay here.
          </p>
        )}
        {modelMissing && !running && (
          <p className="mt-2 text-meta text-fg-3">{state.model?.reason ?? "The local model isn't set up on this hub."}</p>
        )}
        {card?.status === "empty" && !stale && (
          <p className="mt-2 text-meta text-fg-3">Nothing durable this time{card.stats.ownerTurns === 0 ? " (no turns in your own words)" : ""}.</p>
        )}
        {card?.status === "failed" && <p className="mt-2 text-meta text-danger-fg">{card.error ?? "The Say-Back failed."}</p>}
        {card?.status === "ready" && <Parts card={card} filing={state.filing} busyKey={busyKey} onAct={act} />}
        {error && <p role="alert" className="mt-2 text-meta text-danger-fg">{error}</p>}
      </div>
    </section>
  );
  if (!header) return details;
  return <Popover.Root>
    <Popover.Trigger asChild><button type="button" className="recap-trigger hit-44">{recapLabel(state, lastMessageId, busy, readFailed || !!error)}</button></Popover.Trigger>
    <Popover.Portal><Popover.Content side="bottom" align="end" collisionPadding={8} sideOffset={6} aria-label="Local brainstorm recap" className="menu recap-panel">
      {details}
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}

function summary(card: SayBackCardData): string {
  const filed = card.items.filter((i) => i.filed && !i.filed.revertedAt).length;
  const secs = card.stats.seconds !== undefined ? `, ${Math.round(card.stats.seconds)} s` : "";
  return `${card.items.length} heard, ${filed} filed for 21 days${secs}`;
}

function Parts({
  card,
  filing,
  busyKey,
  onAct
}: {
  card: SayBackCardData;
  filing: boolean;
  busyKey: string | null;
  onAct: (action: "file" | "revert", key: string) => Promise<void>;
}) {
  const { filed, heard, open } = sayBackParts(card);
  const groups: Array<[string, SayBackItem[]]> = [
    ["Filed for 21 days", filed],
    ["Also heard", heard],
    ["Still open", open]
  ];
  return (
    <div className="mt-3 space-y-3">
      {groups
        .filter(([, items]) => items.length > 0)
        .map(([title, items]) => (
          <div key={title}>
            <h3 className="text-meta font-semibold text-fg-3">{title}</h3>
            <ul className="mt-1.5 space-y-2">
              {items.map((item) => (
                <Item key={item.key} item={item} filing={filing} busy={busyKey === item.key} onAct={onAct} />
              ))}
            </ul>
          </div>
        ))}
    </div>
  );
}

function Item({
  item,
  filing,
  busy,
  onAct
}: {
  item: SayBackItem;
  filing: boolean;
  busy: boolean;
  onAct: (action: "file" | "revert", key: string) => Promise<void>;
}) {
  const reverted = Boolean(item.filed?.revertedAt);
  const live = Boolean(item.filed && !reverted);
  return (
    <li className={`rounded-md bg-surface-canvas px-3 py-2 hairline ${reverted ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-ui text-fg">
            <span className="font-semibold">{item.title}</span>
            <span className="ml-1.5 text-meta text-fg-3">
              {TYPE_LABEL[item.type]}
              {item.sensitivity === "local_only" && (
                <span className="ml-1.5 inline-flex items-center gap-0.5">
                  <Lock aria-hidden className="h-3 w-3" />
                  local only
                </span>
              )}
            </span>
          </p>
          <p className="mt-0.5 text-meta text-fg-2">{item.statement}</p>
          <blockquote className="mt-1 border-l-2 border-hairline pl-2 text-meta italic text-fg-3">“{item.quote}”</blockquote>
          {resolutionLine(item) && (
            <p className={`mt-1 text-meta ${item.resolution?.class === "CON" || item.resolution?.class === "REV" ? "text-attention" : "text-fg-3"}`}>
              {resolutionLine(item)}
            </p>
          )}
        </div>
        {filing && (
          <button
            type="button"
            disabled={busy || reverted}
            onClick={() => void onAct(live ? "revert" : "file", item.key)}
            className="hit-44 flex items-center gap-1 rounded-full px-3 py-1 text-meta font-medium text-fg-3 press hairline hover:bg-surface-hover hover:text-fg disabled:opacity-50"
          >
            {live && <Undo2 aria-hidden className="h-3 w-3" />}
            {reverted ? "Reverted" : live ? "Revert" : "File"}
          </button>
        )}
      </div>
    </li>
  );
}
