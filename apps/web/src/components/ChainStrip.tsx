import { Check, Loader2, PauseCircle, X } from "lucide-react";
import { useState } from "react";
import type { ActiveChainState } from "../types.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";

interface ChainStripProps {
  chain: ActiveChainState;
  onApproveStep2: (editedPrompt: string) => void;
  onCancel: () => void;
}

export function ChainStrip({ chain, onApproveStep2, onCancel }: ChainStripProps) {
  const [editingPrompt, setEditingPrompt] = useState(false);
  const [promptDraft, setPromptDraft] = useState(chain.step2Prompt);

  const running = chain.phase === "step1_running" || chain.phase === "step2_running";
  const phaseLabel =
    chain.phase === "step1_running"
      ? "Step 1 of 2 running"
      : chain.phase === "awaiting_approval"
        ? "Paused for your review"
        : chain.phase === "step2_running"
          ? "Step 2 of 2 running"
          : chain.phase === "error"
            ? "Paused on an error"
            : "Complete";
  const step2Target = chain.step2Persona ? `@${chain.step2Persona}` : chain.step2Agent;

  return (
    <div className="mb-2 rounded-2xl bg-[var(--bg-surface)] p-3 hairline anim-rise">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5 text-[13px]">
          {running ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--text-muted)]" />
          ) : (
            <PauseCircle className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          )}
          <span className="truncate font-medium text-[var(--text-primary)]">{chain.label}</span>
          <span className="hidden shrink-0 text-[var(--text-muted)] sm:inline">· {phaseLabel}</span>
        </div>
        <button type="button" onClick={onCancel} aria-label="Cancel chain" className="btn-icon btn-icon-sm">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-0.5 pl-[26px] text-[12px] text-[var(--text-muted)] sm:hidden">{phaseLabel}</div>

      {chain.error && <div className="mt-2 pl-[26px] text-[12.5px] text-[var(--status-err)]">{chain.error}</div>}

      {chain.phase === "awaiting_approval" && (
        <div className="mt-3 space-y-2">
          {editingPrompt && (
            <FieldWithCopy value={promptDraft} label="step 2 prompt" multiline>
              <textarea
                rows={4}
                value={promptDraft}
                onChange={(e) => setPromptDraft(e.target.value)}
                className="field resize-none pr-9"
              />
            </FieldWithCopy>
          )}

          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!editingPrompt) setPromptDraft(chain.step2Prompt);
                setEditingPrompt((v) => !v);
              }}
              className="btn btn-ghost btn-sm"
            >
              {editingPrompt ? "Hide prompt" : "Edit prompt"}
            </button>
            <button type="button" onClick={onCancel} className="btn btn-ghost btn-sm">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onApproveStep2(editingPrompt ? promptDraft : chain.step2Prompt)}
              className="btn btn-primary btn-sm"
            >
              <Check className="h-3.5 w-3.5" />
              Continue with {step2Target}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
