import { ChevronRight, Sparkles } from "lucide-react";
import { finishedLine, formatClock, type FinishKind } from "../../utils/finishedStamp.ts";
import { LineTotals } from "../LineTotals.tsx";
import { runFooterParts, type FooterFile } from "../../utils/turnAnatomy.ts";

interface RunFooterProps {
  expanded?: boolean;
  onToggle?: () => void;
  kind: FinishKind;
  workedMs: number | null | undefined;
  finishedAtMs: number;
  files: readonly FooterFile[];
  checks?: ReadonlyArray<{ label: string; status: string }>;
  onReviewChanges?: () => void;
  /** Offered on the last reply until the thread has been distilled. */
  onSaveWhatWeLearned?: () => void;
  distilling?: boolean;
}

/**
 * The run footer (ADR 0048 C1, report 5.3): "Worked for 4m 12s · 11:42 · 2 files +52 −11"
 * with Review changes. 12/15 meta, tabular numbers; checks read "tests ✓" in success text.
 */
export function RunFooter({
  expanded, onToggle, kind, workedMs, finishedAtMs, files, checks, onReviewChanges, onSaveWhatWeLearned, distilling = false
}: RunFooterProps) {
  const now = Date.now();
  const parts = runFooterParts({ kind, workedMs, clock: formatClock(finishedAtMs, Math.max(now, finishedAtMs)), files, checks });
  const stamp = (
      <time
        dateTime={new Date(finishedAtMs).toISOString()}
        title={finishedLine(kind, finishedAtMs, Math.max(now, finishedAtMs))}
        data-finished-stamp=""
        className="text-meta tabular-nums text-fg-3"
      >
        {parts.lead} · {parts.clock}
        {parts.files && (
          <>
            {" · "}
            {parts.files}{" "}
            <LineTotals additions={parts.add} deletions={parts.del} partial={parts.partial} />
          </>
        )}
        {parts.checks && (
          <>
            {" · "}
            <span className={parts.checksOk ? "text-success-fg" : "text-danger-fg"}>{parts.checks}</span>
          </>
        )}
      </time>
  );
  return (
    <div data-craft="run-summary" data-run-footer="" className="mt-3 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
      {onToggle ? (
        <button type="button" onClick={onToggle} aria-expanded={expanded}
          className="flex min-h-8 items-center gap-1 rounded-sm text-left text-fg-3 hover:text-fg pointer-coarse:min-h-11">
          {stamp}
          <ChevronRight className={`size-3 shrink-0 ${expanded ? "rotate-90" : ""}`} aria-hidden />
          <span className="sr-only">Activity</span>
        </button>
      ) : stamp}
      <span className="ml-auto flex items-center gap-1">
        {onSaveWhatWeLearned && (
          <button type="button" disabled={distilling} onClick={onSaveWhatWeLearned} className="btn btn-ghost btn-sm hit-44">
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            {distilling ? "Saving…" : "Save what we learned"}
          </button>
        )}
        {onReviewChanges && files.length > 0 && (
          <button type="button" onClick={onReviewChanges} className="btn btn-sm hit-44">
            Review changes
          </button>
        )}
      </span>
    </div>
  );
}
