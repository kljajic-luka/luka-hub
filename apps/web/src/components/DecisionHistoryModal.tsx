import * as Dialog from "@radix-ui/react-dialog";
import { GitCommitHorizontal, History, Plus, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { createDecision, fetchDecisionHistory } from "../api.ts";
import type { DecisionRecord } from "../types.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";
import { Markdown } from "./Markdown.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";

interface DecisionHistoryModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspaceName: string;
  initialTopic: string | null;
  /** Set when the workspace keeps decisions in one Markdown file: shown read-only. */
  fileSource?: { path: string; markdown: string; truncated: boolean } | null;
  onSaved: (message: string) => Promise<void>;
}

export function DecisionHistoryModal({
  open,
  onOpenChange,
  workspaceId,
  workspaceName,
  initialTopic,
  fileSource = null,
  onSaved
}: DecisionHistoryModalProps) {
  const [records, setRecords] = useState<DecisionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [topic, setTopic] = useState("");
  const [decision, setDecision] = useState("");
  const [why, setWhy] = useState("");
  const [changeSummary, setChangeSummary] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (fileSource) {
      setRecords([]);
      setShowForm(false);
      return;
    }
    if (!initialTopic) {
      setRecords([]);
      setShowForm(true);
      setTopic("");
      setDecision("");
      setWhy("");
      setChangeSummary("");
      return;
    }

    setShowForm(false);
    setLoading(true);
    void fetchDecisionHistory({ workspaceId, topic: initialTopic })
      .then((list) => {
        setRecords(list);
        const current = list.find((r) => r.status === "current") ?? list[0];
        setTopic(current?.topic ?? initialTopic);
        setDecision("");
        setWhy("");
        setChangeSummary("");
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to load decision history");
      })
      .finally(() => setLoading(false));
  }, [open, workspaceId, initialTopic, fileSource]);

  const currentRecord = records.find((r) => r.status === "current") ?? records[0] ?? null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!topic.trim() || !decision.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await createDecision({
        workspaceId,
        topic: topic.trim(),
        decision: decision.trim(),
        why: why.trim() || "Recorded in hub.",
        supersedes: currentRecord?.id ?? null,
        changeSummary: changeSummary.trim() || null
      });
      const updatedHistory = await fetchDecisionHistory({
        workspaceId,
        topic: res.record.topicSlug
      });
      setRecords(updatedHistory);
      setShowForm(false);
      setDecision("");
      setWhy("");
      setChangeSummary("");
      await onSaved(
        res.superseded
          ? `Updated "${res.record.topic}" (superseded prior)`
          : `Saved decision "${res.record.topic}"`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save decision");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-[20px] bg-[var(--bg-elevated)] px-5 pt-2 shadow-[var(--shadow-elevated)] sm:inset-x-auto sm:bottom-auto sm:left-[calc(50%-18rem)] sm:top-[9vh] sm:w-[36rem] sm:rounded-2xl sm:pt-5"
        >
          <SheetGrabber className="sm:hidden" />
          <div className="flex items-center justify-between gap-2 pb-2 pt-2 sm:pt-0">
            <div className="flex min-w-0 items-center gap-2">
              <History className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <Dialog.Title className="truncate text-[17px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                {fileSource ? fileSource.path : currentRecord ? currentRecord.topic : "New Decision"}
              </Dialog.Title>
            </div>
            <div className="flex items-center gap-1">
              {currentRecord && !showForm && (
                <button
                  type="button"
                  onClick={() => setShowForm(true)}
                  className="btn btn-sm"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Supersede
                </button>
              )}
              <Dialog.Close asChild>
                <button type="button" aria-label="Close dialog" className="btn-icon btn-icon-sm">
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
          </div>

          <p className="text-[12.5px] text-[var(--text-muted)]">
            {workspaceName} ·{" "}
            {fileSource
              ? "Read from the repo. Edit the file there; the hub doesn't write it."
              : records.length === 0
                ? "Decision record"
                : `${records.length} revision${records.length === 1 ? "" : "s"}`}
          </p>

          {error && (
            <div className="mt-3 rounded-xl bg-[var(--bg-card)] px-3.5 py-2.5 text-[12.5px] text-[var(--status-err)]">
              {error}
            </div>
          )}

          <div className="safe-pb mt-4 space-y-4 overflow-y-auto thin-scroll pb-5">
            {fileSource && (
              <div className="rounded-xl bg-[var(--bg-card)] px-4 py-3 hairline">
                <Markdown size="sm">{fileSource.markdown}</Markdown>
                {fileSource.truncated && (
                  <p className="mt-2 text-[12px] text-[var(--text-muted)]">
                    Truncated. Open {fileSource.path} in the repo for the rest.
                  </p>
                )}
              </div>
            )}

            {showForm && (
              <form onSubmit={handleSubmit} className="space-y-2.5 rounded-xl bg-[var(--bg-card)] p-4 hairline">
                <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  {currentRecord ? `Supersede "${currentRecord.topic}"` : "Record a decision"}
                </div>
                {!currentRecord && (
                  <FieldWithCopy value={topic} label="decision topic">
                    <input
                      required
                      placeholder="Topic (e.g. Memory Model)"
                      value={topic}
                      onChange={(e) => setTopic(e.target.value)}
                      className="field pr-9"
                    />
                  </FieldWithCopy>
                )}
                <FieldWithCopy value={decision} label="decision" multiline>
                  <textarea
                    required
                    rows={3}
                    placeholder="Decision (what we decided)"
                    value={decision}
                    onChange={(e) => setDecision(e.target.value)}
                    className="field resize-none pr-9"
                  />
                </FieldWithCopy>
                <FieldWithCopy value={why} label="decision reasoning" multiline>
                  <textarea
                    required
                    rows={2}
                    placeholder="Why (reasoning / trade-offs)"
                    value={why}
                    onChange={(e) => setWhy(e.target.value)}
                    className="field resize-none pr-9"
                  />
                </FieldWithCopy>
                {currentRecord && (
                  <FieldWithCopy value={changeSummary} label="change summary">
                    <input
                      placeholder="What changed and why? (optional)"
                      value={changeSummary}
                      onChange={(e) => setChangeSummary(e.target.value)}
                      className="field pr-9"
                    />
                  </FieldWithCopy>
                )}
                <div className="flex justify-end gap-2 pt-1">
                  {currentRecord && (
                    <button
                      type="button"
                      onClick={() => setShowForm(false)}
                      className="btn btn-ghost btn-sm"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={submitting || !topic.trim() || !decision.trim()}
                    className="btn btn-primary btn-sm"
                  >
                    {submitting ? "Saving…" : currentRecord ? "Save & supersede" : "Save decision"}
                  </button>
                </div>
              </form>
            )}

            {loading ? (
              <p className="py-6 text-center text-[13px] text-[var(--text-muted)]">
                Loading history…
              </p>
            ) : (
              records.map((rec) => {
                const isCurrent = rec.status === "current";
                return (
                  <article
                    key={rec.id}
                    className={`rounded-xl p-4 hairline ${
                      isCurrent ? "bg-[var(--bg-card)]" : "bg-[var(--bg-surface)] opacity-80"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          isCurrent
                            ? "bg-[var(--accent-soft)] text-[var(--text-primary)]"
                            : "bg-[var(--bg-active)] text-[var(--text-muted)]"
                        }`}
                      >
                        <GitCommitHorizontal className="h-3 w-3" />
                        {isCurrent ? "Current" : "Superseded"}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--text-subtle)]">
                        {rec.date}
                        {rec.source ? ` · ${rec.source}` : ""}
                      </span>
                    </div>

                    <p className="mt-2.5 text-[13.5px] leading-relaxed text-[var(--text-primary)]">
                      {rec.decision}
                    </p>

                    {rec.why && (
                      <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--text-muted)]">
                        <span className="font-medium text-[var(--text-secondary)]">Why: </span>
                        {rec.why}
                      </p>
                    )}

                    {rec.changeSummary && (
                      <p className="mt-2 rounded-lg bg-[var(--bg-elevated)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                        <span className="font-medium">Changed: </span>
                        {rec.changeSummary}
                      </p>
                    )}

                    {(rec.supersedes || rec.supersededBy) && (
                      <div className="mt-2.5 flex flex-wrap gap-3 font-mono text-[11px] text-[var(--text-subtle)]">
                        {rec.supersedes && <span>supersedes: {rec.supersedes}</span>}
                        {rec.supersededBy && <span>superseded_by: {rec.supersededBy}</span>}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
