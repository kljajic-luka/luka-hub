import { Check, ChevronDown, ChevronUp, Loader2, Pencil, Sunrise, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { fetchMorningBrief, setMorningBriefVerdict } from "../api.ts";
import type { MorningBriefRecord } from "../types.ts";
import {
  briefDateFromSearch,
  levelDotClass,
  lineLevel,
  readDismissedBrief,
  shouldShowBrief,
  verdictLabel,
  writeDismissedBrief
} from "../utils/morningBrief.ts";

/**
 * The 07:15 morning brief card (ADR 0024 decision 9). Shown above the thread while
 * the day's brief waits for a verdict, or when opened from the phone push
 * (`?brief=YYYY-MM-DD`). Approve / Edit / Reject only record Luka's verdict.
 * Lines render as plain text: no Markdown, links or remote images.
 */
export function MorningBriefCard({ className = "mx-auto mt-3 max-w-3xl" }: { className?: string }) {
  const [openedDate] = useState(() => (typeof window === "undefined" ? null : briefDateFromSearch(window.location.search)));
  const [brief, setBrief] = useState<MorningBriefRecord | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(() => readDismissedBrief());
  const [expanded, setExpanded] = useState(() => openedDate !== null);
  const [mode, setMode] = useState<"idle" | "edit" | "reject">("idle");
  const [draft, setDraft] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchMorningBrief(openedDate ?? undefined);
      setBrief(res.enabled ? res.brief : null);
    } catch {
      // The card is optional; a failed load just hides it.
    }
  }, [openedDate]);

  useEffect(() => {
    void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  if (!brief || !shouldShowBrief(brief, { openedDate, dismissedDate: dismissed })) return null;

  const sections = brief.data?.sections ?? [];
  // The last edit is kept after a later Approve or Reject, but only shown while the verdict is Edited.
  const editedText = brief.status === "edited" ? brief.editedMarkdown : null;
  const verdict = verdictLabel(brief);

  const submit = async (input: Parameters<typeof setMorningBriefVerdict>[1]) => {
    setBusy(true);
    setError(null);
    try {
      setBrief(await setMorningBriefVerdict(brief.date, input));
      setMode("idle");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label={`Morning brief ${brief.date}`}
      className={`${className} rounded-xl bg-[var(--bg-surface)] px-3 py-2.5 text-[13px] text-[var(--text-secondary)] hairline anim-rise sm:px-4`}
    >
      <header className="flex items-start gap-2">
        <Sunrise className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
            <span className={`dot ${levelDotClass(brief.level)}`} />
            <span>Morning brief · {brief.date}</span>
            {verdict && <span className="truncate">· {verdict}</span>}
          </div>
          <p className="mt-0.5 font-medium text-[var(--text-primary)]">{brief.headline}</p>
        </div>
        <button
          type="button"
          aria-label={expanded ? "Hide details" : "Show details"}
          onClick={() => setExpanded((v) => !v)}
          className="btn-icon btn-icon-sm !h-6 !w-6"
        >
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
        {brief.status === "pending" && (
          <button
            type="button"
            aria-label="Hide the brief for now"
            onClick={() => {
              writeDismissedBrief(brief.date);
              setDismissed(brief.date);
            }}
            className="btn-icon btn-icon-sm !h-6 !w-6"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </header>

      {expanded && mode === "idle" && (
        <div className="mt-2 space-y-2.5">
          {(editedText ? [] : sections).map((s) => (
            <div key={s.id}>
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                <span className={`dot ${levelDotClass(s.level)}`} />
                {s.title}
              </div>
              <ul className="mt-1 space-y-0.5">
                {s.lines.map((line, i) => {
                  const lvl = lineLevel(line);
                  return (
                    <li
                      key={i}
                      className={`break-words leading-snug ${lvl === "fail" ? "text-[var(--status-err)]" : lvl === "warn" ? "text-[var(--text-primary)]" : ""}`}
                    >
                      {line}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {editedText && (
            <pre className="whitespace-pre-wrap break-words font-sans text-[12.5px] leading-snug">{editedText}</pre>
          )}
          {brief.pushStatus === "failed" && (
            <p className="text-[11.5px] text-[var(--text-muted)]">Phone push failed: {brief.pushError}</p>
          )}
        </div>
      )}

      {mode === "edit" && (
        <div className="mt-2 space-y-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={12}
            aria-label="Edit the brief"
            className="field w-full font-mono text-[12px]"
          />
          <div className="flex justify-end gap-1.5">
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setMode("idle")} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy || !draft.trim()}
              onClick={() => void submit({ verdict: "edited", markdown: draft })}
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
              Save edit
            </button>
          </div>
        </div>
      )}

      {mode === "reject" && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why? (optional, helps Phase 3 scoring)"
            aria-label="Reason for rejecting"
            className="field min-w-0 flex-1 text-[12.5px]"
            maxLength={500}
          />
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setMode("idle")} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => void submit({ verdict: "rejected", reason: reason.trim() || undefined })}
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <X className="h-3 w-3" />}
            Reject
          </button>
        </div>
      )}

      {mode === "idle" && (
        <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
          {error && <span className="mr-auto text-[11.5px] text-[var(--status-err)]">{error}</span>}
          <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setMode("reject")}>
            <X className="h-3 w-3" />
            Reject
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() => {
              setDraft(brief.editedMarkdown ?? brief.markdown);
              setMode("edit");
            }}
          >
            <Pencil className="h-3 w-3" />
            Edit
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void submit({ verdict: "approved" })}>
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            Approve
          </button>
        </div>
      )}
    </section>
  );
}
