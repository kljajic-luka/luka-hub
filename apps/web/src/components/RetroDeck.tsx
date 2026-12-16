import { Check, ChevronLeft, ChevronRight, FileText, Pencil, RefreshCw, ShieldAlert, ShieldCheck, Trash2, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import type { LessonEvaluation, LessonProvenance, ProposedCheck, RetroReceipt, ReviewItemRecord } from "../types.ts";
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

/** The rung a retro proposal stands on (ADR 0072). Older items carry none and are lessons. */
export function proposalRung(item: ReviewItemRecord): "design" | "check" | "prose" {
  const rung = item.payload.rung;
  return rung === "check" || rung === "design" ? rung : "prose";
}

function checkOf(item: ReviewItemRecord): ProposedCheck | null {
  const c = item.payload.check as ProposedCheck | null | undefined;
  return c && typeof c === "object" && typeof c.message === "string" && c.plantedBug ? c : null;
}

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

function Receipts({
  receipts,
  threadId,
  onJumpToMessage
}: {
  receipts: RetroReceipt[];
  threadId: string | null;
  onJumpToMessage?: (messageId: string, threadId?: string | null) => void;
}) {
  if (receipts.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {receipts.map((r) => (
        <button
          key={`${r.id}-${r.messageId}`}
          type="button"
          title={r.summary}
          disabled={!onJumpToMessage || !r.messageId}
          onClick={() => r.messageId && onJumpToMessage?.(r.messageId, threadId)}
          className="hit-44 max-w-full truncate rounded-full bg-surface-selected px-2.5 py-1 text-left text-caption text-fg hover:bg-surface-hover"
        >
          <span className="font-medium">{RECEIPT_LABEL[r.kind] ?? r.kind}</span>
          <span className="text-fg-3"> · {r.summary}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * A check or design proposal (ADR 0072): the mistake, what will catch or prevent it, and three
 * choices, the stronger rung first. "A lesson line instead" saves the proposal's lesson line.
 */
function ProposalCard({
  item,
  busy,
  onBuild,
  onLessonInstead,
  onDrop,
  onJumpToMessage
}: {
  item: ReviewItemRecord;
  busy: boolean;
  onBuild?: () => void;
  onLessonInstead: () => void;
  onDrop: () => void;
  onJumpToMessage?: (messageId: string, threadId?: string | null) => void;
}) {
  const rung = proposalRung(item);
  const check = rung === "check" ? checkOf(item) : null;
  const change = str((item.payload.design as { change?: unknown } | null)?.change);
  const whyNot = str(item.payload.whyNotDesign);
  const replaces = str(item.payload.replaces);
  return (
    <article className="space-y-3 rounded-lg bg-surface-raised p-4 hairline">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded-full bg-accent-tint px-2.5 py-0.5 text-caption font-medium text-fg">
          {check ? `Check · ${check.kind}` : "Design change"}
        </span>
        {check && <span className="min-w-0 break-all font-mono text-caption text-fg-3">{check.surface}</span>}
      </div>
      <p className="text-title font-semibold leading-snug text-fg">{item.title}</p>
      {check ? (
        <div className="space-y-2">
          <div className="space-y-1">
            <p className="text-caption font-medium text-fg-3">What the agent will read</p>
            <p className="break-words rounded-md bg-surface px-3 py-2 font-mono text-meta leading-snug text-fg hairline">{check.message}</p>
          </div>
          <div className="space-y-0.5 text-meta leading-snug">
            <p className="break-words text-fg-2"><span className="font-medium text-fg">Planted bug:</span> {check.plantedBug.input}</p>
            <p className="break-words text-fg-2"><span className="font-medium text-fg">Expect:</span> {check.plantedBug.expect}</p>
          </div>
          {whyNot && <p className="text-caption leading-snug text-fg-3">Not a design change: {whyNot}</p>}
        </div>
      ) : (
        <p className="text-meta leading-relaxed text-fg-2">{change}</p>
      )}
      {replaces && <p className="text-caption leading-snug text-fg-3">Replaces the lesson: {replaces}</p>}
      <Receipts receipts={receiptsOf(item)} threadId={item.threadId} onJumpToMessage={onJumpToMessage} />
      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
        <button type="button" disabled={busy} onClick={onDrop} className="btn btn-ghost btn-sm min-h-[44px] text-fg-3 sm:min-h-0">
          <Trash2 className="h-3.5 w-3.5" />
          Drop
        </button>
        <button type="button" disabled={busy} onClick={onLessonInstead} className="btn btn-ghost btn-sm min-h-[44px] sm:min-h-0">
          <Pencil className="h-3.5 w-3.5" />
          A lesson line instead
        </button>
        <button
          type="button"
          disabled={busy || !onBuild || (rung === "check" && !check)}
          onClick={onBuild}
          className="btn btn-primary btn-sm min-h-[44px] sm:min-h-0"
        >
          {check ? <Wrench className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
          {busy ? "Starting…" : check ? "Add this check" : "Save the kickoff"}
        </button>
      </div>
    </article>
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
    <div className="space-y-2 rounded-md bg-surface-raised px-3 py-2.5 text-meta hairline">
      {provParts.length > 0 && (
        <p className="break-words text-caption text-fg-3">
          <span className="font-medium text-fg-2">Provenance:</span> {provParts.join(" · ")}
        </p>
      )}
      {evaluation && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium text-fg ${
                evaluation.passed
                  ? "bg-diff-add-bg"
                  : "bg-diff-del-bg"
              }`}
            >
              {evaluation.passed ? (
                <ShieldCheck className="h-3 w-3 text-success-fg" aria-hidden />
              ) : (
                <ShieldAlert className="h-3 w-3 text-danger-fg" aria-hidden />
              )}
              {evaluation.passed ? "Frozen eval pass" : "Blocked by eval"}
            </span>
            <span className="text-caption tabular-nums text-fg-3">
              {evaluation.budgetCheck.activeRules}/{evaluation.budgetCheck.maxRules} rules · ~{evaluation.budgetCheck.activeTokens}/{evaluation.budgetCheck.maxTokens} tokens
            </span>
          </div>
          <p className={`break-words text-caption leading-snug ${evaluation.passed ? "text-fg-2" : "text-danger-fg"}`}>
            {evaluation.summary}
          </p>
          {(evaluation.beforeDiff.length > 0 || evaluation.afterDiff.length > 0) && (
            <div className="space-y-1 rounded-sm bg-surface-raised px-2.5 py-1.5 font-mono text-caption leading-snug">
              {evaluation.beforeDiff.map((line, i) => (
                <div key={`b-${i}`} className="break-words rounded-xs border-l-2 border-danger bg-diff-del-bg px-1.5 py-0.5 text-fg">
                  {line}
                </div>
              ))}
              {evaluation.afterDiff.map((line, i) => (
                <div key={`a-${i}`} className="break-words rounded-xs border-l-2 border-success bg-diff-add-bg px-1.5 py-0.5 text-fg">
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
            className="btn btn-ghost btn-sm min-h-[44px] text-caption sm:min-h-0"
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
  /** Add this check: a session in that project builds it and lands a PR (ADR 0072). */
  onBuildCheck?: (item: ReviewItemRecord) => void;
  /** A design proposal: save its kickoff for a later session. */
  onSaveKickoff?: (item: ReviewItemRecord) => void;
  onEvaluate?: (item: ReviewItemRecord, edits: { trigger: string; rule: string; form: LessonForm }) => Promise<LessonEvaluation | null>;
  onJumpToMessage?: (messageId: string, threadId?: string | null) => void;
}

/**
 * One retro lesson at a time: the practice, why it matters, the form it will take and
 * the receipts it came from. Accept / Edit / Drop.
 */
export function RetroDeck({
  items, busyId, isRepo, onAccept, onDrop, onBuildCheck, onSaveKickoff, onEvaluate, onJumpToMessage
}: RetroDeckProps) {
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [trigger, setTrigger] = useState("");
  const [rule, setRule] = useState("");
  const [form, setForm] = useState<LessonForm>("lesson");
  const [liveEvalState, setLiveEvalState] = useState<{ itemId: string; evaluation: LessonEvaluation } | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  /** "A lesson line instead" was tapped on this proposal: show its lesson card. */
  const [asLesson, setAsLesson] = useState<string | null>(null);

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
  const rung = proposalRung(item);
  const showProposal = rung !== "prose" && asLesson !== item.id;
  const whyNotCheck = str(item.payload.whyNotCheck);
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
        <span className="text-caption font-medium uppercase tracking-wide text-fg-3">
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

      {showProposal ? (
        <ProposalCard
          item={item}
          busy={busy}
          onBuild={rung === "check" ? (onBuildCheck ? () => onBuildCheck(item) : undefined) : onSaveKickoff ? () => onSaveKickoff(item) : undefined}
          onLessonInstead={() => {
            setAsLesson(item.id);
            setEditing(true);
          }}
          onDrop={() => onDrop(item)}
          onJumpToMessage={onJumpToMessage}
        />
      ) : (
        <article className="space-y-3 rounded-lg bg-surface-raised p-4 hairline">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-accent-tint px-2.5 py-0.5 text-caption font-medium text-fg">
              {FORM_LABEL[form]}
            </span>
            {item.proposedBy && (
              <span className="text-caption text-fg-3">{item.proposedBy}</span>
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
              <p className="text-ui text-fg-3">{trigger}</p>
              <p className="text-title font-semibold leading-snug text-fg">{rule}</p>
              {why && <p className="text-meta leading-relaxed text-fg-3">{why}</p>}
              {whyNotCheck && rung === "prose" && (
                <p className="text-caption leading-snug text-fg-3">
                  {item.payload.demotedFrom ? "Not a check yet: " : "No check fits: "}
                  {whyNotCheck}
                </p>
              )}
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

          <Receipts receipts={receipts} threadId={item.threadId} onJumpToMessage={onJumpToMessage} />

          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => onDrop(item)}
              className="btn btn-ghost btn-sm min-h-[44px] text-fg-3 sm:min-h-0"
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
      )}
    </section>
  );
}
