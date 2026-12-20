import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { fetchHandoffPreview } from "../api.ts";
import type { AccountAgentId, HandoffIntentMode, HandoffSeamPayload } from "../types.ts";
import { CopyFieldButton } from "./CopyFieldButton.tsx";

const INTENTS = [
  { value: "continue", label: "Continue" },
  { value: "critique", label: "Critique" },
  { value: "unstick", label: "Unstick" }
] as const;

interface HandoffSeamBarProps {
  threadId: string;
  targetAgent: AccountAgentId;
  intent: HandoffIntentMode;
  briefOverride?: string;
  /** Inside the recovery card (Calm UI): no frame of its own. */
  embedded?: boolean;
  onIntent: (intent: HandoffIntentMode) => void;
  onOverride: (brief?: string) => void;
}

export function HandoffSeamBar({
  threadId, targetAgent, intent, briefOverride, embedded = false, onIntent, onOverride
}: HandoffSeamBarProps) {
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; preview?: HandoffSeamPayload; error?: string }>();
  const previewId = useId();
  const key = `${threadId}:${targetAgent}:${intent}:${retry}`;
  const current = result?.key === key ? result : undefined;
  const preview = current?.preview;

  useEffect(() => {
    const controller = new AbortController();
    void fetchHandoffPreview(threadId, targetAgent, intent, controller.signal)
      .then((next) => setResult({ key, preview: next }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({ key, error: error instanceof Error ? error.message : "Preview could not load." });
        }
      });
    return () => controller.abort();
  }, [key, threadId, targetAgent, intent]);

  return (
    <section aria-label="Agent handoff" className={embedded ? "" : "mb-2 rounded-xl border border-hairline bg-surface-raised px-2.5 sm:px-3"}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
        <div role="group" aria-label="Handoff intent" className="flex min-h-11 items-center gap-1 sm:min-h-9">
          {INTENTS.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={intent === item.value}
              onClick={() => onIntent(item.value)}
              className={`min-h-11 rounded-full px-2.5 text-meta font-medium sm:min-h-8 ${
                intent === item.value
                  ? "bg-accent-tint text-accent-fg"
                  : "text-fg-2 hover:bg-surface-raised"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2">
          {preview && (
            <span className="rounded-full bg-surface-raised px-2 py-1 text-caption text-fg-2">
              {preview.syncMode === "resume_delta" ? "Warm resume" : "Fresh start"}
            </span>
          )}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={previewId}
            onClick={() => setOpen((previous) => !previous)}
            className="inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-left text-meta font-medium text-fg hover:bg-surface-raised sm:min-h-8"
          >
            Preview / Edit handoff brief
            <ChevronDown aria-hidden className={`h-3.5 w-3.5 shrink-0 ${open ? "rotate-180" : ""}`} />
          </button>
        </div>
      </div>
      <div id={previewId} hidden={!open} className="pb-2">
        {preview ? (
          <>
            <label className="sr-only" htmlFor={`${previewId}-markdown`}>Handoff brief</label>
            <textarea
              id={`${previewId}-markdown`}
              value={briefOverride ?? preview.editableBriefMarkdown}
              onChange={(event) => onOverride(event.target.value === preview.editableBriefMarkdown ? undefined : event.target.value)}
              rows={6}
              spellCheck={false}
              className="block max-h-[24dvh] w-full resize-y rounded-md border border-hairline bg-surface-raised px-2.5 py-2 font-mono text-reading text-fg sm:text-meta"
            />
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <CopyFieldButton
                value={briefOverride ?? preview.editableBriefMarkdown}
                label="handoff brief"
                compact
              />
              {briefOverride !== undefined && (
                <button type="button" className="btn btn-ghost btn-sm min-h-11 sm:min-h-8" onClick={() => onOverride()}>
                  Reset brief
                </button>
              )}
              {briefOverride === undefined && (
                <span data-handoff-tokens className="ml-auto text-caption text-fg-3">
                  ~{preview.budget.estimatedTokens} tokens (est.)
                </span>
              )}
            </div>
          </>
        ) : current?.error ? (
          <div className="flex flex-wrap items-center gap-2 text-meta text-fg-2">
            <span role="status">{current.error}</span>
            <button type="button" className="btn btn-ghost btn-sm min-h-11 sm:min-h-8" onClick={() => setRetry((count) => count + 1)}>Retry preview</button>
          </div>
        ) : <p role="status" className="py-1 text-meta text-fg-2">Preparing preview…</p>}
      </div>
    </section>
  );
}
