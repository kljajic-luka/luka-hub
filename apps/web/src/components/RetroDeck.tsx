import { Check, ChevronLeft, ChevronRight, Pencil, RefreshCw, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { LessonEvaluation, LessonProvenance, RetroReceipt, ReviewItemRecord } from "../types.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";

/** Lesson-ladder rungs available in slice 1 (ADR 0025). */
type LessonForm = "lesson" | "agents-rule";

const FORM_LABEL: Record<LessonForm, string> = {
  lesson: "LESSONS.md",
  "agents-rule": "AGENTS.md rule"
};

const RECEIPT_LABEL: Record<string, string> = {
  correction: "Correction",
  repeat_failure: "Repeat failure",
  tool_error: "Failed step",
  check_failed: "Failed check",
  run_error: "Run error",
  message: "Message"
};

export function isRetroItem(item: ReviewItemRecord): boolean {
  return item.kind === "lesson" && item.payload.source === "retro";
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function receiptsOf(item: ReviewItemRecord): RetroReceipt[] {
  const raw = item.payload.receipts;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (r): r is RetroReceipt =>
      Boolean(r) && typeof r === "object" && typeof (r as RetroReceipt).messageId === "string"
  );
}

export function LessonGovernancePreview({
  provenance,
  evaluation,
  evaluating,
  onEvaluate
}: {
  provenance?: LessonProvenance;
  evaluation?: LessonEvaluation;
  evaluating?: boolean;
  onEvaluate?: () => void;
}) {
  if (!provenance && !evaluation) return null;
  const provParts: string[] = [];
  if (provenance?.findingIds.length) provParts.push(provenance.findingIds.map((id) => `F${id}`).join(", "));
  if (provenance?.runIds.length) provParts.push(`run ${provenance.runIds[0]}`);
  if (provenance?.scope) provParts.push(`scope ${provenance.scope}`);
  if (provenance?.regressionFixtureRef) provParts.push(`fixture ${provenance.regressionFixtureRef}`);

  return (
    <div className="space-y-2 rounded-lg bg-[var(--bg-surface)] px-3 py-2.5 text-[12px] hairline">
      {provParts.length > 0 && (
        <p className="break-words text-[11.5px] text-[var(--text-muted)]">
          <span className="font-medium text-[var(--text-secondary)]">Provenance:</span> {provParts.join(" · ")}
        </p>
      )}
      {evaluation && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] ${
                evaluation.passed
                  ? "bg-[var(--diff-add-bg)]"
                  : "bg-[var(--diff-del-bg)]"
              }`}
            >
              {evaluation.passed ? (
                <ShieldCheck className="h-3 w-3 text-[var(--status-ok)]" aria-hidden />
              ) : (
                <ShieldAlert className="h-3 w-3 text-[var(--status-err)]" aria-hidden />
              )}
              {evaluation.passed ? "Frozen eval pass" : "Blocked by eval"}
            </span>
            <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
              {evaluation.budgetCheck.activeRules}/{evaluation.budgetCheck.maxRules} rules · ~{evaluation.budgetCheck.activeTokens}/{evaluation.budgetCheck.maxTokens} tokens
            </span>
          </div>
          <p className={`break-words text-[11.5px] leading-snug ${evaluation.passed ? "text-[var(--text-secondary)]" : "text-[var(--status-err)]"}`}>
            {evaluation.summary}
          </p>
          {(evaluation.beforeDiff.length > 0 || evaluation.afterDiff.length > 0) && (
            <div className="space-y-1 rounded-md bg-[var(--bg-card)] px-2.5 py-1.5 font-mono text-[11px] leading-snug">
              {evaluation.beforeDiff.map((line, i) => (
                <div key={`b-${i}`} className="break-words rounded border-l-2 border-[var(--status-err)] bg-[var(--diff-del-bg)] px-1.5 py-0.5 text-[var(--text-primary)]">
                  {line}
                </div>
              ))}
              {evaluation.afterDiff.map((line, i) => (
                <div key={`a-${i}`} className="break-words rounded border-l-2 border-[var(--status-ok)] bg-[var(--diff-add-bg)] px-1.5 py-0.5 text-[var(--text-primary)]">
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {onEvaluate && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={evaluating}
            onClick={onEvaluate}
            className="btn btn-ghost btn-sm min-h-[44px] text-[11.5px] sm:min-h-0"
          >
            <RefreshCw className={`h-3 w-3 ${evaluating ? "animate-spin" : ""}`} aria-hidden />
            {evaluating ? "Evaluating…" : "Re-evaluate"}
          </button>
        </div>
      )}
    </div>
  );
}

interface RetroDeckProps {
  items: ReviewItemRecord[];
  busyId: string | null;
  isRepo: boolean;
  onAccept: (item: ReviewItemRecord, edits: { trigger: string; rule: string; form: LessonForm }) => void;
  onDrop: (item: ReviewItemRecord) => void;
  onEvaluate?: (item: ReviewItemRecord, edits: { trigger: string; rule: string; form: LessonForm }) => Promise<LessonEvaluation | null>;
  onJumpToMessage?: (messageId: string, threadId?: string | null) => void;
}

/**
 * One retro lesson at a time: the practice, why it matters, the form it will take and
 * the receipts it came from. Accept / Edit / Drop.
 */
export function RetroDeck({ items, busyId, isRepo, onAccept, onDrop, onEvaluate, onJumpToMessage }: RetroDeckProps) {
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [trigger, setTrigger] = useState("");
  const [rule, setRule] = useState("");
  const [form, setForm] = useState<LessonForm>("lesson");
  const [liveEvalState, setLiveEvalState] = useState<{ itemId: string; evaluation: LessonEvaluation } | null>(null);
  const [evaluating, setEvaluating] = useState(false);

  const safeIndex = Math.min(index, Math.max(0, items.length - 1));
  const item = items[safeIndex];

  useEffect(() => {
    if (!item) return;
    setTrigger(str(item.payload.mistake) || item.title);
    setRule(str(item.payload.rule));
    setForm(item.payload.form === "agents-rule" ? "agents-rule" : "lesson");
    setEditing(false);
  }, [item]);

  if (!item) return null;
  const busy = busyId === item.id;
  const why = str(item.payload.why);
  const receipts = receiptsOf(item);
  const provenance = item.payload.provenance as LessonProvenance | undefined;
  const liveEval =
    (liveEvalState?.itemId === item.id ? liveEvalState.evaluation : undefined) ??
    (item.payload.evaluation as LessonEvaluation | undefined);

  const runEval = async () => {
    if (!onEvaluate) return;
    setEvaluating(true);
    try {
      const next = await onEvaluate(item, { trigger: trigger.trim(), rule: rule.trim(), form });
      if (next) setLiveEvalState({ itemId: item.id, evaluation: next });
    } finally {
      setEvaluating(false);
    }
  };

  return (
    <section aria-label="Session retro" className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11.5px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
          Session retro · {safeIndex + 1} of {items.length}
        </span>
        {items.length > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous lesson"
              disabled={safeIndex === 0}
              onClick={() => setIndex(safeIndex - 1)}
              className="btn-icon btn-icon-sm"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="Next lesson"
              disabled={safeIndex >= items.length - 1}
              onClick={() => setIndex(safeIndex + 1)}
              className="btn-icon btn-icon-sm"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      <article className="space-y-3 rounded-xl bg-[var(--bg-card)] p-4 hairline">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
            {FORM_LABEL[form]}
          </span>
          {item.proposedBy && (
            <span className="text-[11.5px] text-[var(--text-muted)]">{item.proposedBy}</span>
          )}
        </div>

        {editing ? (
          <div className="space-y-2">
            <FieldWithCopy value={trigger} label="situation">
              <input
                value={trigger}
                onChange={(e) => setTrigger(e.target.value)}
                placeholder="When…"
                aria-label="Situation"
                className="field pr-9"
              />
            </FieldWithCopy>
            <FieldWithCopy value={rule} label="rule" multiline>
              <textarea
                rows={2}
                value={rule}
                onChange={(e) => setRule(e.target.value)}
                placeholder="What to do"
                aria-label="Rule"
                className="field resize-none pr-9"
              />
            </FieldWithCopy>
            {isRepo && (
              <div role="radiogroup" aria-label="Where it goes" className="flex flex-wrap gap-1.5">
                {(Object.keys(FORM_LABEL) as LessonForm[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    role="radio"
                    aria-checked={form === f}
                    onClick={() => setForm(f)}
                    className={`btn btn-sm min-h-[44px] sm:min-h-0 ${form === f ? "btn-primary" : "btn-ghost"}`}
                  >
                    {FORM_LABEL[f]}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            <p className="text-[13px] text-[var(--text-muted)]">{trigger}</p>
            <p className="text-[15px] font-semibold leading-snug text-[var(--text-primary)]">{rule}</p>
            {why && <p className="text-[12.5px] leading-relaxed text-[var(--text-muted)]">{why}</p>}
          </div>
        )}

        {(provenance || liveEval) && (
          <LessonGovernancePreview
            provenance={provenance}
            evaluation={liveEval}
            evaluating={evaluating}
            onEvaluate={onEvaluate ? () => void runEval() : undefined}
          />
        )}

        {receipts.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {receipts.map((r) => (
              <button
                key={`${r.id}-${r.messageId}`}
                type="button"
                title={r.summary}
                disabled={!onJumpToMessage || !r.messageId}
                onClick={() => r.messageId && onJumpToMessage?.(r.messageId, item.threadId)}
                className="hit-44 max-w-full truncate rounded-full bg-[var(--bg-active)] px-2.5 py-1 text-left text-[11.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <span className="font-medium">{RECEIPT_LABEL[r.kind] ?? r.kind}</span>
                <span className="text-[var(--text-muted)]"> · {r.summary}</span>
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => onDrop(item)}
            className="btn btn-ghost btn-sm min-h-[44px] text-[var(--text-muted)] sm:min-h-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Drop
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const nextEditing = !editing;
              setEditing(nextEditing);
              if (!nextEditing && onEvaluate) void runEval();
            }}
            className="btn btn-ghost btn-sm min-h-[44px] sm:min-h-0"
          >
            <Pencil className="h-3.5 w-3.5" />
            {editing ? "Done editing" : "Edit"}
          </button>
          <button
            type="button"
            disabled={busy || !trigger.trim() || !rule.trim()}
            onClick={() => onAccept(item, { trigger: trigger.trim(), rule: rule.trim(), form })}
            className="btn btn-primary btn-sm min-h-[44px] sm:min-h-0"
          >
            <Check className="h-3.5 w-3.5" />
            {busy ? "Saving…" : "Accept"}
          </button>
        </div>
      </article>
    </section>
  );
}
