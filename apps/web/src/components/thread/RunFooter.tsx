import { Sparkles } from "lucide-react";
import { finishedLine, formatClock, type FinishKind } from "../../utils/finishedStamp.ts";
import { runFooterParts, type FooterFile } from "../../utils/turnAnatomy.ts";

interface RunFooterProps {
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
  kind, workedMs, finishedAtMs, files, checks, onReviewChanges, onSaveWhatWeLearned, distilling = false
}: RunFooterProps) {
  const now = Date.now();
  const parts = runFooterParts({ kind, workedMs, clock: formatClock(finishedAtMs, Math.max(now, finishedAtMs)), files, checks });
  return (
    <div data-craft="run-summary" data-run-footer="" className="mt-3 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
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
            <span className="text-diff-add-fg">+{parts.add}</span>{" "}
            <span className="text-diff-del-fg">−{parts.del}</span>
          </>
        )}
        {parts.checks && (
          <>
            {" · "}
            <span className={parts.checksOk ? "text-success-fg" : "text-danger-fg"}>{parts.checks}</span>
          </>
        )}
      </time>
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
