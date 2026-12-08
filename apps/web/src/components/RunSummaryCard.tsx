import { Check, Sparkles, XCircle } from "lucide-react";
import type { RunSummaryData } from "../types.ts";
import { FileChipsRow } from "./LiveFileChips.tsx";

interface RunSummaryCardProps {
  summary: RunSummaryData;
  alreadyDistilled?: boolean;
  distilling?: boolean;
  onOpenFileDiff: (filePath: string | null) => void;
  onSaveWhatWeLearned?: () => void;
}

export function RunSummaryCard({
  summary,
  alreadyDistilled = false,
  distilling = false,
  onOpenFileDiff,
  onSaveWhatWeLearned
}: RunSummaryCardProps) {
  return (
    <section
      aria-label="Run wrap-up summary"
      className="mt-4 rounded-xl bg-[var(--bg-surface)] p-3.5 hairline"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-subtle)]">
          Session summary
        </span>
        {summary.checks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {summary.checks.map((chk) => (
              <span
                key={chk.label}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  chk.status === "passed"
                    ? "bg-[var(--diff-add-bg)] text-[var(--status-ok)]"
                    : "bg-[var(--diff-del-bg)] text-[var(--status-err)]"
                }`}
              >
                {chk.status === "passed" ? (
                  <Check className="h-3 w-3" strokeWidth={2.3} />
                ) : (
                  <XCircle className="h-3 w-3" />
                )}
                {chk.label}
              </span>
            ))}
          </div>
        )}
      </div>

      <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-primary)]">{summary.summary}</p>

      {summary.files.length > 0 && (
        <div className="mt-2.5">
          <FileChipsRow files={summary.files} maxChips={5} onOpenFileDiff={onOpenFileDiff} />
        </div>
      )}

      {onSaveWhatWeLearned && !alreadyDistilled && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
          <span className="text-[12px] text-[var(--text-muted)]">
            Capture decisions and lessons before moving on?
          </span>
          <button
            type="button"
            disabled={distilling}
            onClick={onSaveWhatWeLearned}
            className="btn btn-sm inline-flex min-h-[44px] shrink-0 items-center gap-1.5 sm:min-h-0"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent-fg)]" />
            {distilling ? "Saving..." : "Save what we learned?"}
          </button>
        </div>
      )}
    </section>
  );
}
