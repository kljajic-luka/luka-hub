import { ChevronRight, Sparkles } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { finishedLine, formatClock, type FinishKind } from "../../utils/finishedStamp.ts";
import { LineTotals } from "../LineTotals.tsx";
import { calmFooterLead, runFooterParts, type FooterFile } from "../../utils/turnAnatomy.ts";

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
  /**
   * Calm UI (ADR 0066 slice 06): one quiet line, "Sonnet 5.5 · 18s · 14:22", with the reply's
   * own actions at its end. `who` is the model that answered; `whoTitle` its full name.
   */
  calm?: boolean;
  who?: string | null;
  whoTitle?: string | null;
  actions?: ReactNode;
}

/** The mock's wider dot between the parts of the calm line. */
const dot = <span aria-hidden className="mx-[7px]">·</span>;

/**
 * The run footer (ADR 0048 C1, report 5.3): "Worked for 4m 12s · 11:42 · 2 files +52 −11"
 * with Review changes. 12/15 meta, tabular numbers; checks read "tests ✓" in success text.
 */
export function RunFooter({
  expanded, onToggle, kind, workedMs, finishedAtMs, files, checks, onReviewChanges, onSaveWhatWeLearned, distilling = false,
  calm = false, who, whoTitle, actions
}: RunFooterProps) {
  const now = Date.now();
  const parts = runFooterParts({ kind, workedMs, clock: formatClock(finishedAtMs, Math.max(now, finishedAtMs)), files, checks });
  const finished = finishedLine(kind, finishedAtMs, Math.max(now, finishedAtMs));
  const sep = calm ? dot : " · ";
  const stamp = (
      <time
        dateTime={new Date(finishedAtMs).toISOString()}
        title={calm && whoTitle ? `${whoTitle} · ${finished}` : finished}
        data-finished-stamp=""
        className="text-meta tabular-nums text-fg-3"
      >
        {calm
          ? calmFooterLead({ who, kind, workedMs }).map((part) => <Fragment key={part}>{part}{sep}</Fragment>)
          : <>{parts.lead} · </>}
        {parts.clock}
        {parts.files && (
          <>
            {sep}
            {parts.files}{" "}
            <LineTotals additions={parts.add} deletions={parts.del} partial={parts.partial} />
          </>
        )}
        {parts.checks && (
          <>
            {sep}
            <span className={parts.checksOk ? "text-success-fg" : "text-danger-fg"}>{parts.checks}</span>
          </>
        )}
      </time>
  );
  return (
    <div
      data-craft="run-summary"
      data-run-footer=""
      data-calm-reply={calm ? "" : undefined}
      className={calm ? "mt-[14px] flex min-h-[34px] flex-wrap items-center gap-x-[7px] gap-y-1" : "mt-3 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1"}
    >
      {onToggle ? (
        <button type="button" onClick={onToggle} aria-expanded={expanded}
          className="flex min-h-8 items-center gap-1 rounded-sm text-left text-fg-3 hover:text-fg pointer-coarse:min-h-11">
          {stamp}
          <ChevronRight className={`size-3 shrink-0 ${expanded ? "rotate-90" : ""}`} aria-hidden />
          <span className="sr-only">Activity</span>
        </button>
      ) : stamp}
      <span className={calm ? "ml-auto flex items-center gap-[7px]" : "ml-auto flex items-center gap-1"}>
        {onSaveWhatWeLearned && !calm && (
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
        {actions}
      </span>
    </div>
  );
}
