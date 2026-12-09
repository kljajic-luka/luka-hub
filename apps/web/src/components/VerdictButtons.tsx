import { useEffect, useState } from "react";
import { submitFindingVerdict } from "../api.ts";
import type { AutoRunState, OutcomeVerdict } from "../types.ts";
import { VERDICT_OPTIONS, VERDICT_TEXT } from "../utils/autoRunSupervisor.ts";

/**
 * Shared one-tap outcome verdict buttons (ADR 0032 slice 5, R12): used both on
 * Auto-runs receipt cards and inside the 07:15 Morning Brief card at day 14.
 */
export function VerdictButtons({
  findingId,
  runId,
  currentVerdict = null,
  via,
  exposures,
  ageDays,
  mature,
  disabled = false,
  takeActiveMs,
  onSaved
}: {
  findingId: number;
  runId?: string;
  currentVerdict?: OutcomeVerdict | null;
  via: "receipt" | "brief";
  exposures?: number;
  ageDays?: number;
  mature?: boolean;
  disabled?: boolean;
  takeActiveMs?: () => number;
  onSaved?: (verdict: OutcomeVerdict, label: string, state?: AutoRunState) => void;
}) {
  const [saved, setSaved] = useState<OutcomeVerdict | null>(currentVerdict);
  const [saving, setSaving] = useState<OutcomeVerdict | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSaved(currentVerdict);
  }, [currentVerdict]);

  const pick = async (verdict: OutcomeVerdict) => {
    if (saving || disabled) return;
    setSaving(verdict);
    setError(null);
    try {
      const activeMs = takeActiveMs ? takeActiveMs() : undefined;
      const res = await submitFindingVerdict(findingId, {
        verdict,
        ...(runId ? { runId } : {}),
        via,
        ...(activeMs && activeMs > 0 ? { activeMs } : {})
      });
      setSaved(verdict);
      onSaved?.(verdict, VERDICT_TEXT[verdict], res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save verdict.");
    } finally {
      setSaving(null);
    }
  };

  const meta: string[] = [];
  if (typeof ageDays === "number") meta.push(mature ? `Day ${ageDays} (mature)` : `Day ${ageDays} of 14`);
  if (typeof exposures === "number") meta.push(exposures > 0 ? `seen ${exposures}x` : "not seen on screen yet");

  return (
    <div className="mt-2.5 border-t border-[var(--border-hairline)] pt-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--text-muted)]">
        <span className="font-medium text-[var(--text-secondary)]">
          {saved ? `Outcome: ${VERDICT_TEXT[saved]}` : "How did this change turn out?"}
        </span>
        {meta.length > 0 && <span>{meta.join(" · ")}</span>}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label={`Verdict for F${findingId}`}>
        {VERDICT_OPTIONS.map((opt) => {
          const active = saved === opt.value;
          const busy = saving === opt.value;
          const tone = active ? (opt.value === "undo_dislike" ? "btn-danger-solid" : "btn-primary") : "";
          return (
            <button
              key={opt.value}
              type="button"
              disabled={disabled || saving !== null}
              aria-pressed={active}
              onClick={() => void pick(opt.value)}
              className={`btn btn-sm hit-44 auto-tap max-w-full text-left ${tone}`}
            >
              {busy ? "Saving…" : opt.label}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-1.5 break-words text-[12px] text-[var(--status-err)]">
          {error}
        </p>
      )}
    </div>
  );
}
