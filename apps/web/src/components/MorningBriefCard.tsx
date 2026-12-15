import type { MorningOfferHome } from "../hooks/useMorningOffer.ts";
import { Check, ChevronDown, ChevronUp, Pencil, Sunrise, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchMorningBrief, setMorningBriefVerdict } from "../api.ts";
import type { MorningBriefRecord, OutcomeVerdict } from "../types.ts";
import { createAttentionTimer } from "../utils/autoRun.ts";
import {
  levelDotClass,
  lineLevel,
  readDismissedBrief,
  shouldShowBrief,
  verdictLabel,
  writeDismissedBrief
} from "../utils/morningBrief.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";
import { UpdateRollbackButton } from "./UpdateRollbackButton.tsx";
import { VerdictButtons } from "./VerdictButtons.tsx";

/**
 * The 07:15 morning brief card (ADR 0024 decision 9). Shown above the thread while
 * the day's brief waits for a verdict, or when opened from the phone push
 * (`?brief=YYYY-MM-DD`). Approve / Edit / Reject only record Luka's verdict.
 * Lines render as plain text: no Markdown, links or remote images.
 */
type VerdictInput = Parameters<typeof setMorningBriefVerdict>[1];

const savingLabel: Record<VerdictInput["verdict"], string> = {
  approved: "Saving approval…",
  edited: "Saving edit…",
  rejected: "Saving rejection…"
};

export function MorningBriefCard({
  className = "mx-auto mt-3 max-w-3xl",
  openedDate = null,
  homeVerdict,
  onVerdictSaved
}: {
  className?: string;
  openedDate?: string | null;
  homeVerdict?: MorningOfferHome["verdict"];
  onVerdictSaved: (message: string) => void;
}) {
  const [seenRevision, setSeenRevision] = useState<number>();
  const [loadStatus, setLoadStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [brief, setBrief] = useState<MorningBriefRecord | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(() => readDismissedBrief());
  const [expanded, setExpanded] = useState(() => openedDate !== null);
  const [mode, setMode] = useState<"idle" | "edit" | "reject">("idle");
  const [draft, setDraft] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState<VerdictInput["verdict"] | null>(null);
  const busy = saving !== null;
  const savingRef = useRef(false);
  const loadRevision = useRef(0);
  const editField = useRef<HTMLTextAreaElement>(null);
  const rejectField = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<"edit" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verdictOverrides, setVerdictOverrides] = useState<Record<string, OutcomeVerdict>>({});
  const attentionRef = useRef<ReturnType<typeof createAttentionTimer> | null>(null);
  if (!attentionRef.current) attentionRef.current = createAttentionTimer();
  const takeActiveMs = () => attentionRef.current?.take() ?? 0;

  useEffect(() => {
    const timer = attentionRef.current;
    if (!timer || !brief) return;
    timer.start();
    const touch = () => timer.touch();
    document.addEventListener("pointerdown", touch, { passive: true });
    document.addEventListener("keydown", touch);
    return () => {
      timer.pause();
      document.removeEventListener("pointerdown", touch);
      document.removeEventListener("keydown", touch);
    };
  }, [brief]);

  const load = useCallback(async () => {
    if (savingRef.current) return;
    const revision = ++loadRevision.current;
    if (openedDate) setLoadStatus("loading");
    try {
      let res = await fetchMorningBrief(openedDate ?? undefined);
      if (homeVerdict && !openedDate && res.brief) res = await fetchMorningBrief(res.brief.date);
      if (revision !== loadRevision.current) return;
      setSeenRevision(res.revision);
      setBrief(res.enabled ? res.brief : null);
      if (openedDate) setLoadStatus("loaded");
    } catch {
      if (openedDate && revision === loadRevision.current) setLoadStatus("error");
    }
  }, [openedDate,homeVerdict]);

  useEffect(() => {
    void load();
    return () => { loadRevision.current += 1; };
  }, [load]);

  useEffect(() => {
    if (mode !== "idle") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load, mode]);

  useEffect(() => {
    if (mode === "edit") editField.current?.focus();
    else if (mode === "reject") rejectField.current?.focus();
    else {
      if (returnFocus.current === "edit") editButton.current?.focus();
      else if (returnFocus.current === "reject") rejectButton.current?.focus();
      returnFocus.current = null;
    }
  }, [mode]);

  if (!brief && openedDate) {
    return (
      <section
        aria-label={`Morning brief ${openedDate}`}
        className={`${className} flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface-raised px-4 py-3 text-ui hairline`}
      >
        {loadStatus === "error" ? (
          <>
            <p role="alert" className="flex-1 text-danger-fg">Couldn’t load the morning brief for {openedDate}.</p>
            <button type="button" className="btn btn-sm min-h-[44px] md:min-h-0" onClick={() => void load()}>
              Retry
            </button>
          </>
        ) : (
          <p role="status" className="text-fg-2">
            {loadStatus === "loading" ? "Loading morning brief…" : `No morning brief for ${openedDate} on this Hub.`}
          </p>
        )}
      </section>
    );
  }
  if (!brief || !shouldShowBrief(brief, { openedDate, dismissedDate: dismissed })) return null;

  const sections = brief.data?.sections ?? [];
  const verdictDue = brief.data?.snapshot?.autoRuns?.verdictDue ?? [];
  // The last edit is kept after a later Approve or Reject, but only shown while the verdict is Edited.
  const editedText = brief.status === "edited" ? brief.editedMarkdown : null;
  const verdict = verdictLabel(brief);

  const submit = async (input: VerdictInput) => {
    if (savingRef.current) return;
    savingRef.current = true;
    loadRevision.current += 1;
    setSaving(input.verdict);
    setError(null);
    try {
      let saved: MorningBriefRecord;
      if (homeVerdict) {
        if (seenRevision === undefined) throw new Error("Version unavailable. Reopen the brief.");
        const version = { date: brief.date, revision: seenRevision };
        const result = await homeVerdict(input.verdict === "edited"
          ? {...version, verdict:"edited", markdown:input.markdown ?? ""}
          : input.verdict === "rejected"
            ? {...version, verdict:"rejected", reason:input.reason ?? ""}
            : {...version, verdict:"approved"});
        if (result.outcome === "invalid") throw new Error(result.message);
        if (result.outcome === "unknown") throw new Error("No confirmation. Check the brief before retrying.");
        setSeenRevision(result.revision);
        if (result.outcome === "conflict") {
          setBrief(result.brief);
          throw new Error("The brief changed (" + result.brief.status + "). Review the latest version before saving again.");
        }
        saved = result.brief;
      } else saved = await setMorningBriefVerdict(brief.date, input);
      setBrief(saved);
      setMode("idle");
      onVerdictSaved(saved.status === "edited" ? "Morning brief edit saved" : `Morning brief ${saved.status}`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setError(`Couldn’t save your verdict. ${detail}`);
    } finally {
      savingRef.current = false;
      setSaving(null);
    }
  };

  const openForm = (next: "edit" | "reject") => {
    loadRevision.current += 1;
    returnFocus.current = next;
    setError(null);
    setMode(next);
  };

  const cancelForm = () => {
    setError(null);
    setMode("idle");
  };

  return (
    <section
      aria-label={`Morning brief ${brief.date}`}
      className={`${className} rounded-lg bg-surface-raised px-3 py-2.5 text-ui text-fg-2 hairline anim-rise sm:px-4`}
    >
      <header className="flex items-start gap-2">
        <Sunrise className="mt-0.5 h-4 w-4 shrink-0 text-fg-3" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-caption text-fg-3">
            <span className={`dot ${levelDotClass(brief.level)}`} />
            <span>Morning brief · <span className="whitespace-nowrap">{brief.date}</span></span>
          </div>
          <p className="mt-0.5 font-medium text-fg">{brief.headline}</p>
          {verdict && <p className="mt-0.5 break-words text-caption text-fg-3">{verdict}</p>}
        </div>
        <button
          type="button"
          aria-label={expanded ? "Hide details" : "Show details"}
          aria-expanded={expanded && mode === "idle"}
          disabled={mode !== "idle"}
          onClick={() => setExpanded((v) => !v)}
          className="btn-icon btn-icon-sm min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0"
        >
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
        {brief.status === "pending" && !openedDate && (
          <button
            type="button"
            aria-label="Hide the brief for now"
            disabled={busy || mode !== "idle"}
            onClick={() => {
              writeDismissedBrief(brief.date);
              setDismissed(brief.date);
            }}
            className="btn-icon btn-icon-sm min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </header>

      {expanded && mode === "idle" && (
        <div className="mt-2 space-y-2.5">
          {(editedText ? [] : sections).map((s) => (
            <div key={s.projectId ?? s.id}>
              <div className="flex items-center gap-1.5 text-caption font-medium uppercase tracking-wide text-fg-3">
                <span className={`dot ${levelDotClass(s.level)}`} />
                {s.title}
              </div>
              <div className="mt-1 flex items-start gap-3">
                <ul className="min-w-0 flex-1 space-y-0.5">
                  {s.lines.map((line, i) => {
                    const lvl = lineLevel(line);
                    return (
                      <li
                        key={i}
                        className={`break-words leading-snug ${lvl === "fail" ? "text-danger-fg" : lvl === "warn" ? "text-fg" : ""}`}
                      >
                        {line}
                      </li>
                    );
                  })}
                </ul>
                {/* A screenshot the hub took itself, served by the hub: no remote images. */}
                {s.image?.startsWith("/api/company/") && (
                  <img src={s.image} alt={`${s.title} screenshot`} loading="lazy" className="w-16 shrink-0 rounded-md hairline sm:w-20" />
                )}
              </div>
              {s.rollback && <UpdateRollbackButton to={s.rollback} />}
            </div>
          ))}
          {editedText && (
            <pre className="whitespace-pre-wrap break-words font-sans text-meta leading-snug">{editedText}</pre>
          )}
          {brief.pushStatus === "failed" && (
            <p className="text-caption text-fg-3">Phone push failed: {brief.pushError}</p>
          )}
        </div>
      )}

      <div role="status" className="sr-only">{saving && savingLabel[saving]}</div>
      {mode === "edit" && (
        <form className="mt-2 space-y-2" onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim()) void submit({ verdict: "edited", markdown: draft });
        }}>
          <FieldWithCopy value={draft} label="morning brief" multiline>
            <textarea
              ref={editField}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={8}
              readOnly={busy}
              aria-label="Edit the brief"
              className="field w-full pr-9 font-mono text-input md:text-ui"
            />
          </FieldWithCopy>
          {error && <p role="alert" className="break-words text-danger-fg">{error}</p>}
          <div className="flex justify-end gap-1.5">
            <button type="button" className="btn btn-sm btn-ghost min-h-[44px] md:min-h-0" onClick={cancelForm} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-sm min-h-[44px] md:min-h-0" disabled={!draft.trim()} aria-disabled={busy}>
              {saving === "edited" ? savingLabel.edited : <><Check className="h-3.5 w-3.5" aria-hidden /> Save edit</>}
            </button>
          </div>
        </form>
      )}

      {mode === "reject" && (
        <form className="mt-2 space-y-2" onSubmit={(event) => {
          event.preventDefault();
          void submit({ verdict: "rejected", reason: reason.trim() || undefined });
        }}>
          <label className="block">
            <span className="mb-1 block">Reason for rejecting{homeVerdict ? "" : " (optional)"}</span>
            <FieldWithCopy value={reason} label="rejection reason">
              <input
                ref={rejectField}
                required={!!homeVerdict}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                readOnly={busy}
                className="field min-h-[44px] w-full pr-9 text-input md:min-h-0 md:text-ui"
                maxLength={500}
              />
            </FieldWithCopy>
          </label>
          {error && <p role="alert" className="break-words text-danger-fg">{error}</p>}
          <div className="flex justify-end gap-1.5">
            <button type="button" className="btn btn-sm btn-ghost min-h-[44px] md:min-h-0" onClick={cancelForm} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-sm min-h-[44px] md:min-h-0" disabled={!!homeVerdict && !reason.trim()} aria-disabled={busy}>
              {saving === "rejected" ? savingLabel.rejected : <><X className="h-3.5 w-3.5" aria-hidden /> Reject</>}
            </button>
          </div>
        </form>
      )}

      {mode === "idle" && verdictDue.length > 0 && (
        <div className="mt-2.5 space-y-2 border-t border-hairline pt-2" aria-label="Day-14 auto-run verdicts">
          <div className="text-caption font-medium uppercase tracking-wide text-fg-3">
            Day-14 auto-run check ({verdictDue.length})
          </div>
          {verdictDue.map((item) => (
            <div key={item.runId} className="rounded-md bg-surface-raised px-2.5 py-2">
              <div className="text-meta font-medium text-fg">
                <span className="tabular-nums text-fg-3">{item.label}</span> {item.title}
              </div>
              <VerdictButtons
                findingId={item.findingId}
                runId={item.runId}
                currentVerdict={verdictOverrides[item.runId] ?? item.verdict}
                via="brief"
                exposures={item.exposures}
                ageDays={item.ageDays}
                mature={item.mature}
                takeActiveMs={takeActiveMs}
                onSaved={(v, label) => {
                  setVerdictOverrides((prev) => ({ ...prev, [item.runId]: v }));
                  onVerdictSaved(`${item.label}: ${label}`);
                }}
              />
            </div>
          ))}
        </div>
      )}

      {mode === "idle" && (
        <div className="mt-2 space-y-2">
          {error && <p role="alert" className="break-words text-danger-fg">{error}</p>}
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              className="btn btn-sm btn-ghost min-h-[44px] md:min-h-0"
              disabled={busy}
              ref={rejectButton}
              onClick={() => openForm("reject")}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
              Reject
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost min-h-[44px] md:min-h-0"
              disabled={busy}
              ref={editButton}
              onClick={() => {
                setDraft(brief.editedMarkdown ?? brief.markdown);
                openForm("edit");
              }}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden />
              Edit
            </button>
            <button
              type="button"
              className="btn btn-sm min-h-[44px] md:min-h-0"
              aria-disabled={busy}
              onClick={() => void submit({ verdict: "approved" })}
            >
              {saving === "approved" ? savingLabel.approved : <><Check className="h-3.5 w-3.5" aria-hidden /> Approve</>}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
