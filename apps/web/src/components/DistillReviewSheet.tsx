import * as Dialog from "@radix-ui/react-dialog";
import { Check, Flag, GraduationCap, RefreshCw, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  approveReviewItem,
  buildLessonCheck,
  distillThread,
  dropReviewItem,
  evaluateReviewItem,
  fetchLessonVersions,
  graduateReviewItem,
  rollbackLessonVersion,
  runThreadRetro,
  saveDesignKickoff
} from "../api.ts";
import type { LessonEvaluation, LessonProvenance, LessonVersionRecord, ReviewItemRecord } from "../types.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";
import { CheckBuildChips } from "./CheckBuildChips.tsx";
import { isRetroItem, LessonGovernancePreview, proposalRung, RetroDeck } from "./RetroDeck.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";

interface DistillReviewSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId?: string;
  workspaceName: string;
  threadId: string | null;
  items: ReviewItemRecord[];
  loading?: boolean;
  loadError?: string | null;
  onRetryLoad?: () => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  /** Repo workspaces can take AGENTS.md rules (ADR 0025 lesson ladder). */
  isRepo?: boolean;
  /** Closes the sheet and scrolls the thread to a retro receipt. */
  onJumpToMessage?: (messageId: string, threadId?: string | null) => void;
}

interface DraftEdits {
  topic: string;
  decision: string;
  why: string;
  changeSummary: string;
  supersedes: string;
  title: string;
  body: string;
  date: string;
  mistake: string;
  rule: string;
}

function toDraftEdits(item: ReviewItemRecord): DraftEdits {
  const p = item.payload;
  return {
    topic: typeof p.topic === "string" ? p.topic : item.title,
    decision: typeof p.decision === "string" ? p.decision : "",
    why: typeof p.why === "string" ? p.why : "",
    changeSummary: typeof p.changeSummary === "string" ? p.changeSummary : "",
    supersedes: typeof p.supersedes === "string" ? p.supersedes : "",
    title: typeof p.title === "string" ? p.title : item.title,
    body: typeof p.body === "string" ? p.body : "",
    // Session-end drafts carry mistake/rule; older per-turn items carry title/lesson.
    date: typeof p.date === "string" ? p.date : "",
    mistake:
      typeof p.mistake === "string" ? p.mistake : typeof p.title === "string" ? p.title : item.title,
    rule: typeof p.rule === "string" ? p.rule : typeof p.lesson === "string" ? p.lesson : ""
  };
}

export function DistillReviewSheet({
  open,
  onOpenChange,
  workspaceId,
  workspaceName,
  threadId,
  items,
  loading = false,
  loadError = null,
  onRetryLoad,
  onRefresh,
  onToast,
  isRepo = false,
  onJumpToMessage
}: DistillReviewSheetProps) {
  const retroItems = items.filter(isRetroItem);
  const listItems = items.filter((item) => !isRetroItem(item));
  const [retroRunning, setRetroRunning] = useState(false);
  const [retroNote, setRetroNote] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, DraftEdits>>({});
  const [evals, setEvals] = useState<Record<string, LessonEvaluation>>({});
  const [evaluatingId, setEvaluatingId] = useState<string | null>(null);
  const [versions, setVersions] = useState<LessonVersionRecord[]>([]);
  const [maxRules, setMaxRules] = useState(3);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [distilling, setDistilling] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [checksKey, setChecksKey] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const loadVersions = useCallback(async () => {
    try {
      const res = await fetchLessonVersions(workspaceId);
      setVersions(res.versions);
      setMaxRules(res.maxRules);
    } catch {
      // Older servers or unseeded tests omit lesson versions silently.
    }
  }, [workspaceId]);

  useEffect(() => {
    setRetroNote(null);
    setError(null);
    if (open) void loadVersions();
  }, [threadId, workspaceId, workspaceName, open, loadVersions]);

  useEffect(() => {
    setDrafts((prev) => {
      const next: Record<string, DraftEdits> = {};
      for (const item of items) {
        next[item.id] = prev[item.id] ?? toDraftEdits(item);
      }
      return next;
    });
  }, [items]);

  function patchDraft(id: string, patch: Partial<DraftEdits>) {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? ({} as DraftEdits)), ...patch }
    }));
  }

  async function handleDistill() {
    if (!threadId || distilling) return;
    setDistilling(true);
    setError(null);
    try {
      const res = await distillThread({ threadId });
      await onRefresh();
      onToast(
        res.items.length > 0
          ? `Distilled ${res.items.length} proposal${res.items.length === 1 ? "" : "s"} (${res.distilledBy})`
          : `Nothing new to capture (${res.distilledBy})`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to distill thread");
    } finally {
      setDistilling(false);
    }
  }

  async function handleEndSession() {
    if (!threadId || retroRunning) return;
    setRetroRunning(true);
    setError(null);
    setRetroNote(null);
    try {
      const res = await runThreadRetro(threadId);
      await onRefresh();
      const n = res.items.length;
      if (n > 0) {
        onToast(`Retro found ${n} practice${n === 1 ? "" : "s"} worth keeping`);
      } else {
        setRetroNote(res.retro.reason ?? "Nothing cleared the playbook bar this time.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retro failed");
    } finally {
      setRetroRunning(false);
    }
  }

  async function handleAcceptRetro(
    item: ReviewItemRecord,
    edits: { trigger: string; rule: string; form: "lesson" | "agents-rule" }
  ) {
    setBusyId(item.id);
    setError(null);
    try {
      await approveReviewItem({
        id: item.id,
        title: edits.trigger,
        payload: {
          mistake: edits.trigger,
          rule: edits.rule,
          form: edits.form,
          // A check or design proposal Luka chose to keep as prose (ADR 0072).
          ...(proposalRung(item) !== "prose" ? { chosen: "lesson-instead" } : {})
        }
      });
      await Promise.all([onRefresh(), loadVersions()]);
      onToast(edits.form === "agents-rule" ? "Added to AGENTS.md in the worktree" : "Added to the lessons file");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed");
    } finally {
      setBusyId(null);
    }
  }

  /** Add this check: the hub starts a session in that project; the card becomes a chip. */
  async function handleBuildCheck(item: ReviewItemRecord) {
    setBusyId(item.id);
    setError(null);
    try {
      const res = await buildLessonCheck(item.id);
      await onRefresh();
      setChecksKey((k) => k + 1);
      if (res.error) setError(res.error);
      else onToast("A session is adding the check");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the check");
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveKickoff(item: ReviewItemRecord) {
    setBusyId(item.id);
    setError(null);
    try {
      const res = await saveDesignKickoff(item.id);
      await onRefresh();
      onToast(`Kickoff saved: ${res.written.path}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the kickoff");
    } finally {
      setBusyId(null);
    }
  }

  async function handleEvaluate(
    item: ReviewItemRecord,
    edits?: { trigger: string; rule: string; form: "lesson" | "agents-rule" }
  ): Promise<LessonEvaluation | null> {
    setEvaluatingId(item.id);
    setError(null);
    try {
      const d = drafts[item.id] ?? toDraftEdits(item);
      const trigger = edits ? edits.trigger : d.mistake.trim() || item.title;
      const rule = edits ? edits.rule : d.rule.trim();
      const form = edits?.form ?? (item.payload.form === "agents-rule" ? "agents-rule" : "lesson");
      const res = await evaluateReviewItem({
        id: item.id,
        title: trigger,
        payload: { mistake: trigger, rule, form }
      });
      setEvals((prev) => ({ ...prev, [item.id]: res.evaluation }));
      return res.evaluation;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evaluation failed");
      return null;
    } finally {
      setEvaluatingId(null);
    }
  }

  async function handleRollback(v: LessonVersionRecord) {
    setRollingBackId(v.id);
    setError(null);
    try {
      const res = await rollbackLessonVersion(v.id, v.rollbackRecommendedReason ?? undefined);
      setVersions(res.versions);
      await onRefresh();
      const restored = res.restored.map((r) => r.versionLabel).join(", ");
      onToast(restored ? `Rolled back ${v.versionLabel} and restored ${restored}` : `Rolled back ${v.versionLabel}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rollback failed");
    } finally {
      setRollingBackId(null);
    }
  }

  async function handleApprove(item: ReviewItemRecord) {
    const d = drafts[item.id] ?? toDraftEdits(item);
    setBusyId(item.id);
    setError(null);
    try {
      let title = d.title.trim() || item.title;
      let payload: Record<string, unknown>;
      if (item.kind === "decision") {
        title = d.topic.trim() || title;
        payload = {
          topic: title,
          decision: d.decision.trim(),
          why: d.why.trim(),
          supersedes: d.supersedes.trim() || null,
          changeSummary: d.changeSummary.trim() || null
        };
      } else if (item.kind === "idea") {
        payload = {
          title,
          body: d.body.trim(),
          agent: typeof item.payload.agent === "string" ? item.payload.agent : item.proposedBy || "luka"
        };
      } else {
        title = d.mistake.trim() || title;
        payload = {
          ...(d.date ? { date: d.date } : {}),
          mistake: title,
          rule: d.rule.trim()
        };
      }
      await approveReviewItem({ id: item.id, title, payload });
      await Promise.all([onRefresh(), loadVersions()]);
      onToast(`Approved ${item.kind}: ${title}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDrop(item: ReviewItemRecord) {
    setBusyId(item.id);
    setError(null);
    try {
      await dropReviewItem(item.id);
      await onRefresh();
      onToast(`Dropped "${item.title}"`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to drop item");
    } finally {
      setBusyId(null);
    }
  }

  async function handleGraduate(item: ReviewItemRecord) {
    setBusyId(item.id);
    setError(null);
    try {
      await graduateReviewItem({ id: item.id, target: "agents-rule" });
      await onRefresh();
      onToast(`Graduated rule to AGENTS.md: ${item.title}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Graduation failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-2xl bg-surface-overlay px-5 pt-2 shadow-[var(--shadow-elevated)] sm:inset-x-auto sm:bottom-auto sm:left-[calc(50%-20rem)] sm:top-[8vh] sm:w-[40rem] sm:rounded-xl sm:pt-5"
        >
          <SheetGrabber className="sm:hidden" />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2 pb-2 pt-2 sm:flex-nowrap sm:pt-0">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-accent-fg" />
              <Dialog.Title className="truncate text-title font-semibold tracking-[-0.01em] text-fg">
                Distill & Review
              </Dialog.Title>
            </div>
            <Dialog.Close asChild>
              <button type="button" aria-label="Close dialog" className="btn-icon btn-icon-sm shrink-0 sm:order-3">
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
            {threadId && (
              <div className="flex w-full flex-wrap items-center gap-1.5 sm:order-2 sm:w-auto sm:flex-nowrap">
                <button
                  type="button"
                  disabled={retroRunning}
                  onClick={() => void handleEndSession()}
                  title="Run the session retro now: a cheap model looks for practices worth keeping"
                  className="btn btn-primary btn-sm min-h-[44px] flex-1 sm:min-h-0 sm:flex-initial"
                >
                  <Flag className={`h-3.5 w-3.5 ${retroRunning ? "animate-pulse" : ""}`} />
                  {retroRunning ? "Looking back…" : "End session"}
                </button>
                <button
                  type="button"
                  disabled={distilling}
                  onClick={() => void handleDistill()}
                  className="btn btn-ghost btn-sm min-h-[44px] flex-1 sm:min-h-0 sm:flex-initial"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${distilling ? "animate-spin" : ""}`} />
                  {distilling ? "Distilling…" : "Distill thread"}
                </button>
              </div>
            )}
          </div>

          <p className="text-meta text-fg-3">
            {workspaceName} · Approve, edit, or drop proposals. An approved lesson is added to the
            repo's lessons file in this thread's worktree, so it's committed with the work.
          </p>

          {error && (
            <div className="mt-3 rounded-lg bg-surface-raised px-3.5 py-2.5 text-meta text-danger-fg">
              {error}
            </div>
          )}

          <div className="safe-pb mt-4 space-y-3 overflow-y-auto thin-scroll pb-5">
            {loadError && items.length === 0 && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-raised px-3.5 py-3 text-meta text-danger-fg">
                <span className="min-w-0 flex-1 break-words">{loadError}</span>
                {onRetryLoad && (
                  <button type="button" onClick={onRetryLoad} className="btn btn-sm min-h-[44px] sm:min-h-0">
                    Retry
                  </button>
                )}
              </div>
            )}
            {retroNote && retroItems.length === 0 && (
              <div className="rounded-lg bg-surface-raised px-3.5 py-2.5 text-meta text-fg-3">
                Retro: {retroNote}
              </div>
            )}
            {open && <CheckBuildChips workspaceId={workspaceId} threadId={threadId} refreshKey={checksKey} />}
            <RetroDeck
              items={retroItems}
              busyId={busyId}
              isRepo={isRepo}
              onAccept={(item, edits) => void handleAcceptRetro(item, edits)}
              onDrop={(item) => void handleDrop(item)}
              onBuildCheck={isRepo ? (item) => void handleBuildCheck(item) : undefined}
              onSaveKickoff={isRepo ? (item) => void handleSaveKickoff(item) : undefined}
              onEvaluate={(item, edits) => handleEvaluate(item, edits)}
              onJumpToMessage={onJumpToMessage}
            />
            {loading && items.length === 0 ? (
              <div role="status" className="rounded-lg bg-surface-raised p-6 text-center text-ui text-fg-3">
                Loading proposals…
              </div>
            ) : loadError && items.length === 0 ? null : listItems.length === 0 && retroItems.length > 0 ? null : listItems.length === 0 ? (
              <div className="rounded-lg bg-surface-raised p-6 text-center text-ui text-fg-3">
                {threadId
                  ? "Nothing pending. End session runs the retro now (it also runs by itself 20 minutes after a finished run); Distill thread drafts decisions and ideas."
                  : "No pending proposals for this workspace."}
              </div>
            ) : (
              listItems.map((item) => {
                const d = drafts[item.id] ?? toDraftEdits(item);
                const isBusy = busyId === item.id;
                return (
                  <article
                    key={item.id}
                    className="space-y-2.5 rounded-lg bg-surface-raised p-4 hairline"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-surface-selected px-2.5 py-0.5 text-caption font-medium uppercase tracking-wide text-fg">
                          {item.kind}
                        </span>
                        <span className="text-caption text-fg-3">
                          {item.origin === "after_turn" ? "After turn" : "Distilled"}
                          {item.proposedBy ? ` · ${item.proposedBy}` : ""}
                        </span>
                        {item.kind === "decision" && d.supersedes && (
                          <span className="rounded-full bg-accent-tint px-2 py-0.5 font-mono text-caption text-fg">
                            Supersedes {d.supersedes}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDrop(item)}
                          className="btn btn-ghost btn-sm min-h-[44px] text-fg-3 sm:min-h-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Drop
                        </button>
                        {item.kind === "lesson" && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleGraduate(item)}
                            title="Graduate this lesson directly into AGENTS.md rule"
                            className="btn btn-sm min-h-[44px] bg-accent-tint text-accent-fg sm:min-h-0"
                          >
                            <GraduationCap className="h-3.5 w-3.5" />
                            Graduate
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApprove(item)}
                          className="btn btn-primary btn-sm min-h-[44px] sm:min-h-0"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {isBusy ? "Saving…" : "Approve"}
                        </button>
                      </div>
                    </div>

                    {item.kind === "decision" && (
                      <div className="space-y-2">
                        <FieldWithCopy value={d.topic} label="decision topic">
                          <input
                            value={d.topic}
                            onChange={(e) => patchDraft(item.id, { topic: e.target.value })}
                            placeholder="Topic"
                            className="field pr-9"
                          />
                        </FieldWithCopy>
                        <FieldWithCopy value={d.decision} label="decision" multiline>
                          <textarea
                            rows={2}
                            value={d.decision}
                            onChange={(e) => patchDraft(item.id, { decision: e.target.value })}
                            placeholder="Decision"
                            className="field resize-none pr-9"
                          />
                        </FieldWithCopy>
                        <FieldWithCopy value={d.why} label="decision reasoning" multiline>
                          <textarea
                            rows={2}
                            value={d.why}
                            onChange={(e) => patchDraft(item.id, { why: e.target.value })}
                            placeholder="Why"
                            className="field resize-none pr-9"
                          />
                        </FieldWithCopy>
                        {d.supersedes && (
                          <FieldWithCopy value={d.changeSummary} label="change summary">
                            <input
                              value={d.changeSummary}
                              onChange={(e) => patchDraft(item.id, { changeSummary: e.target.value })}
                              placeholder="What changed and why?"
                              className="field pr-9"
                            />
                          </FieldWithCopy>
                        )}
                      </div>
                    )}

                    {item.kind === "idea" && (
                      <div className="space-y-2">
                        <FieldWithCopy value={d.title} label="idea title">
                          <input
                            value={d.title}
                            onChange={(e) => patchDraft(item.id, { title: e.target.value })}
                            placeholder="Idea title"
                            className="field pr-9"
                          />
                        </FieldWithCopy>
                        <FieldWithCopy value={d.body} label="idea details" multiline>
                          <textarea
                            rows={3}
                            value={d.body}
                            onChange={(e) => patchDraft(item.id, { body: e.target.value })}
                            placeholder="Idea details"
                            className="field resize-none pr-9"
                          />
                        </FieldWithCopy>
                      </div>
                    )}

                    {item.kind === "lesson" && (
                      <div className="space-y-2">
                        <FieldWithCopy value={d.mistake} label="lesson situation">
                          <input
                            value={d.mistake}
                            onChange={(e) => patchDraft(item.id, { mistake: e.target.value })}
                            placeholder="Mistake (what went wrong)"
                            className="field pr-9"
                          />
                        </FieldWithCopy>
                        <FieldWithCopy value={d.rule} label="lesson rule" multiline>
                          <textarea
                            rows={2}
                            value={d.rule}
                            onChange={(e) => patchDraft(item.id, { rule: e.target.value })}
                            placeholder="Rule (what to do instead)"
                            className="field resize-none pr-9"
                          />
                        </FieldWithCopy>
                        <p className="font-mono text-caption text-fg-3">
                          - {d.date || "today"}: {d.mistake.trim() || "…"} → {d.rule.trim() || "…"}
                        </p>
                        <LessonGovernancePreview
                          provenance={item.payload.provenance as LessonProvenance | undefined}
                          evaluation={evals[item.id] ?? (item.payload.evaluation as LessonEvaluation | undefined)}
                          evaluating={evaluatingId === item.id}
                          onEvaluate={() => void handleEvaluate(item)}
                        />
                      </div>
                    )}
                  </article>
                );
              })
            )}

            {versions.length > 0 && (
              <section aria-label="Versioned lesson history" className="space-y-2 pt-2">
                <div className="flex items-center justify-between">
                  <span className="text-caption font-medium uppercase tracking-wide text-fg-3">
                    Active lesson versions · {versions.filter((v) => v.status === "active").length} of {maxRules}
                  </span>
                </div>
                <ul className="space-y-2">
                  {versions.slice(0, 6).map((v) => (
                    <li key={v.id} className="rounded-lg bg-surface-raised px-3.5 py-2.5 hairline">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-surface-selected px-2 py-0.5 font-mono text-caption font-semibold text-fg">
                            {v.versionLabel}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium ${
                              v.status === "active"
                                ? "bg-diff-add-bg text-fg"
                                : "bg-surface-raised text-fg-3"
                            }`}
                          >
                            {v.status === "active" && (
                              <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden />
                            )}
                            {v.status === "active" ? "Active" : v.status === "rolled_back" ? "Rolled back" : "Superseded"}
                          </span>
                          <span className="text-caption text-fg-3">
                            {v.scope} · {v.hits} hits · {v.contradictions} contradictions
                          </span>
                        </div>
                        {v.status === "active" && (
                          <button
                            type="button"
                            disabled={rollingBackId === v.id}
                            onClick={() => void handleRollback(v)}
                            className="btn btn-ghost btn-sm min-h-[44px] text-attention sm:min-h-0"
                          >
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                            {rollingBackId === v.id ? "Rolling back…" : "Rollback"}
                          </button>
                        )}
                      </div>
                      <p className="mt-1 break-words text-meta font-medium text-fg">{v.rule}</p>
                      <p className="mt-0.5 break-words text-caption text-fg-3">{v.trigger}</p>
                      {v.rollbackRecommendedReason && v.status === "active" && (
                        <p className="mt-1 break-words text-caption font-medium text-attention">
                          Rollback recommended: {v.rollbackRecommendedReason}
                        </p>
                      )}
                      {v.rollbackReason && v.status === "rolled_back" && (
                        <p className="mt-1 break-words text-caption text-fg-3">
                          {v.rollbackReason}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
