import { Check, Lock, Pencil, Sparkles, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { brainDigestAction, fetchBrainDigest, markBrainDigestSeen, undoBrainDigestAction } from "../api.ts";
import type { DigestCard, DigestView } from "../types.ts";

/**
 * The Weekly Diff Digest (ADR 0042 decision 8), on Home on Sunday mornings (Luka's call,
 * 2026-12-12): at most 7 records from the week's walks, each with his own words and the
 * prior / proposed text, one tap to Accept, Edit or Drop, and Undo after. The whole review is
 * meant to take under 4 minutes.
 */

const KIND_LABEL: Record<DigestCard["kind"], string> = {
  conflict: "Contradicts",
  revision: "Revises",
  tension: "Pulls against",
  new: "New",
  duplicate: "Repeats"
};

const TYPE_LABEL: Record<DigestCard["type"], string> = {
  principle: "Principle",
  decision: "Decision",
  killed_idea: "Killed idea",
  goal: "Goal",
  open_question: "Open question"
};

const ACTION_LABEL = { accept: "Accepted", edit: "Accepted with your words", drop: "Dropped" } as const;

/** One line for the card's header: what kind of change, and against what. */
export function digestKindLine(card: Pick<DigestCard, "kind" | "type" | "prior" | "editsCore">): string {
  const kind = KIND_LABEL[card.kind];
  if (card.kind === "new" || !card.prior) return `${kind} ${TYPE_LABEL[card.type].toLowerCase()}`;
  const line = /^core\.md:L(\d+)$/.exec(card.prior.id);
  const target = line ? `core.md line ${line[1]}` : `${card.prior.source === "core" ? "core.md" : "record"} ${card.prior.id}`;
  return `${kind} ${target}${card.editsCore ? " · Accept rewrites that line" : ""}`;
}

function daysLeft(expires: string): number {
  const end = new Date(`${expires}T23:59:59`).getTime();
  return Math.max(0, Math.ceil((end - Date.now()) / (24 * 60 * 60 * 1000)));
}

interface BrainDigestCardProps {
  /** Bumped by the palette's "Weekly brain digest": shows it on any day. */
  request?: number;
}

export function BrainDigestCard({ request = 0 }: BrainDigestCardProps) {
  const [view, setView] = useState<DigestView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seenWeek = useRef<string | null>(null);
  const forced = request > 0;

  const load = useCallback(async () => {
    try {
      setView(await fetchBrainDigest(forced));
    } catch {
      // Home stays as it is; the next visit tries again.
    }
  }, [forced]);

  useEffect(() => {
    void load();
  }, [load, request]);

  // The 4-minute clock starts the first time this week's cards are on screen.
  useEffect(() => {
    if (!view?.visible || view.cards.length === 0 || seenWeek.current === view.week) return;
    seenWeek.current = view.week;
    void markBrainDigestSeen(view.cards.length).catch(() => undefined);
  }, [view]);

  if (!view) return null;
  // Off Sundays, Home keeps one quiet line: the three health numbers.
  if (!view.visible) return view.health ? <BrainHealthLine health={view.health} /> : null;

  const act = async (id: string, action: "accept" | "edit" | "drop", statement?: string) => {
    setBusy(id);
    setError(null);
    try {
      setView({ ...(await brainDigestAction(id, action, statement)), visible: true });
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The brain did not take that. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const undo = async (actionId: string) => {
    setBusy(actionId);
    setError(null);
    try {
      setView({ ...(await undoBrainDigestAction(actionId)), visible: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Undo did not work. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const done = view.done.filter((d) => !d.undone);
  const lintTotal = view.lint ? Object.values(view.lint).reduce((a, b) => a + b, 0) : undefined;
  const header =
    view.cards.length > 0
      ? `${view.cards.length} to review${view.waiting > 0 ? ` · ${view.waiting} next week` : ""}`
      : done.length > 0
        ? `All done · ${done.filter((d) => d.action !== "drop").length} accepted, ${done.filter((d) => d.action === "drop").length} dropped`
        : "Nothing from this week's walks";

  return (
    <section aria-labelledby="brain-digest-title" data-craft="brain-digest">
      <h2 id="brain-digest-title" className="mb-2 flex flex-wrap items-center gap-1.5 px-1 text-ui font-semibold text-fg">
        <Sparkles aria-hidden className="h-4 w-4 text-fg-3" />
        Sunday digest
        <span className="font-normal text-meta text-fg-3">
          <span aria-hidden>· </span>
          {header}
        </span>
      </h2>
      <div className="overflow-hidden rounded-lg bg-surface-raised hairline">
        {view.cards.length > 0 && (
          <ul>
            {view.cards.map((card) => (
              <li key={card.id} className="border-b border-hairline px-3 py-3 last:border-b-0" data-digest-card={card.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <p className="min-w-0 text-ui font-semibold text-fg">{card.title}</p>
                  <p className={`text-meta ${card.needsClick ? "text-attention" : "text-fg-3"}`}>
                    {digestKindLine(card)}
                    {card.sensitivity === "local_only" && (
                      <span className="ml-1.5 inline-flex items-center gap-0.5 text-fg-3">
                        <Lock aria-hidden className="h-3 w-3" />
                        local only
                      </span>
                    )}
                  </p>
                </div>
                <blockquote className="mt-1 border-l-2 border-hairline pl-2 text-meta italic text-fg-3">“{card.quote}”</blockquote>
                {card.prior && (
                  <p className="mt-1.5 rounded-md bg-danger-tint px-2 py-1 text-meta text-fg-2">
                    <span className="font-semibold text-fg-3">Now </span>
                    {card.prior.text}
                  </p>
                )}
                {editing?.id === card.id ? (
                  <textarea
                    aria-label={`Your wording for ${card.title}`}
                    value={editing.text}
                    onChange={(e) => setEditing({ id: card.id, text: e.target.value })}
                    rows={3}
                    autoFocus
                    className="mt-1.5 w-full rounded-md bg-surface-canvas px-2 py-1.5 text-meta text-fg hairline focus:outline-none"
                  />
                ) : (
                  <p className={`mt-1.5 rounded-md px-2 py-1 text-meta text-fg ${card.prior ? "bg-success-tint" : "bg-surface-canvas"}`}>
                    {card.prior && <span className="font-semibold text-fg-3">Proposed </span>}
                    {card.proposed}
                  </p>
                )}
                {card.resolution?.reason && card.kind !== "new" && <p className="mt-1 text-meta text-fg-3">{card.resolution.reason}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {editing?.id === card.id ? (
                    <>
                      <DigestButton primary disabled={busy !== null || !view.writable} onClick={() => void act(card.id, "edit", editing.text)}>
                        <Check aria-hidden className="h-3.5 w-3.5" />
                        Save
                      </DigestButton>
                      <DigestButton disabled={busy !== null} onClick={() => setEditing(null)}>
                        Cancel
                      </DigestButton>
                    </>
                  ) : (
                    <>
                      <DigestButton primary disabled={busy !== null || !view.writable} onClick={() => void act(card.id, "accept")}>
                        <Check aria-hidden className="h-3.5 w-3.5" />
                        Accept
                      </DigestButton>
                      <DigestButton disabled={busy !== null || !view.writable} onClick={() => setEditing({ id: card.id, text: card.statement })}>
                        <Pencil aria-hidden className="h-3.5 w-3.5" />
                        Edit
                      </DigestButton>
                      <DigestButton disabled={busy !== null || !view.writable} onClick={() => void act(card.id, "drop")}>
                        <X aria-hidden className="h-3.5 w-3.5" />
                        Drop
                      </DigestButton>
                    </>
                  )}
                  <span className="ml-auto text-meta tabular-nums text-fg-3">expires in {daysLeft(card.expires)} d</span>
                </div>
              </li>
            ))}
          </ul>
        )}
        {done.length > 0 && (
          <ul className={view.cards.length > 0 ? "border-t border-hairline" : ""}>
            {done.map((d) => (
              <li key={d.actionId} className="flex min-h-[var(--tap-min)] items-center gap-2 border-b border-hairline px-3 py-1.5 last:border-b-0">
                <span className="min-w-0 flex-1 truncate text-meta text-fg-2">
                  <span className="text-fg-3">{ACTION_LABEL[d.action]} · </span>
                  {d.title}
                </span>
                <button
                  type="button"
                  disabled={busy !== null || !view.writable}
                  onClick={() => void undo(d.actionId)}
                  className="hit-44 flex items-center gap-1 rounded-full px-2.5 py-0.5 text-meta font-medium text-fg-3 press hairline hover:bg-surface-hover hover:text-fg disabled:opacity-50"
                >
                  <Undo2 aria-hidden className="h-3 w-3" />
                  Undo
                </button>
              </li>
            ))}
          </ul>
        )}
        {view.cards.length === 0 && done.length === 0 && <p className="px-3 py-2.5 text-meta text-fg-3">No records waiting.</p>}
      </div>
      <p className="mt-1.5 px-1 text-meta text-fg-3">
        {!view.writable
          ? "Read-only: this hub does not write into the brain."
          : lintTotal !== undefined
            ? `Lint: ${lintTotal === 0 ? "nothing to look at" : `${lintTotal} finding${lintTotal === 1 ? "" : "s"} in review/lint-report.md`}`
            : "Accepted records stop expiring; Drop removes the record. Each is one commit."}
      </p>
      {view.health && <BrainHealthLine health={view.health} />}
      {error && <p className="mt-1 px-1 text-meta text-danger-fg">{error}</p>}
    </section>
  );
}

/** Re-explanation, replay score and hygiene from the zero-LLM Sunday check (review/health.md). */
export function BrainHealthLine({ health }: { health: { line: string; alarm: boolean } }) {
  return (
    <p data-craft="brain-health" className={`mt-1 px-1 text-meta tabular-nums ${health.alarm ? "text-attention" : "text-fg-3"}`}>
      Brain health · {health.line}
    </p>
  );
}

function DigestButton({
  primary,
  disabled,
  onClick,
  children
}: {
  primary?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`hit-44 flex items-center gap-1 rounded-full px-3 py-1 text-meta font-medium press hairline disabled:opacity-50 ${
        primary ? "bg-accent-tint text-fg hover:bg-surface-hover" : "text-fg-3 hover:bg-surface-hover hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}
