import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { addAdrDirect, appendIdeaDirect, captureContext, updateStateDirect } from "../api.ts";
import { FieldWithCopy } from "./CopyFieldButton.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";

export interface CaptureDraft {
  kind: "idea" | "adr" | "state";
  title?: string;
  body?: string;
  context?: string;
  decision?: string;
  consequences?: string;
  sourceNote?: string;
}

interface CaptureModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspaceName: string;
  draft: CaptureDraft | null;
  onSaved: (message: string) => Promise<void>;
}

function splitLines(raw: string): string[] {
  return raw
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function CaptureModal({
  open,
  onOpenChange,
  workspaceId,
  workspaceName,
  draft,
  onSaved
}: CaptureModalProps) {
  const kind = draft?.kind ?? "idea";
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [adrContext, setAdrContext] = useState("");
  const [adrDecision, setAdrDecision] = useState("");
  const [adrConsequences, setAdrConsequences] = useState("");
  const [doneLines, setDoneLines] = useState("");
  const [inFlightLines, setInFlightLines] = useState("");
  const [nextLines, setNextLines] = useState("");
  const [questionLines, setQuestionLines] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setTitle(draft?.title ?? "");
    setBody(draft?.body ?? "");
    setAdrContext(draft?.context ?? "");
    setAdrDecision(draft?.decision ?? "");
    setAdrConsequences(draft?.consequences ?? "");
    setDoneLines("");
    setInFlightLines("");
    setNextLines("");
    setQuestionLines("");
  }, [open, draft]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (kind === "idea") {
        await appendIdeaDirect({
          workspaceId,
          agent: "luka",
          title: title.trim(),
          body: body.trim()
        });
        await onSaved(`Saved Idea to ${workspaceName}`);
      } else if (kind === "adr") {
        await addAdrDirect({
          workspaceId,
          title: title.trim(),
          context: adrContext.trim(),
          decision: adrDecision.trim(),
          consequences: adrConsequences.trim() || "None noted."
        });
        await onSaved(`Drafted ADR in ${workspaceName}`);
      } else {
        const done = splitLines(doneLines);
        const inFlight = splitLines(inFlightLines);
        const next = splitLines(nextLines);
        const openQuestions = splitLines(questionLines);
        if (done.length + inFlight.length + next.length + openQuestions.length === 0) {
          throw new Error("Enter at least one STATE item.");
        }
        await captureContext({
          kind: "state",
          workspaceId,
          assist: false,
          mergeState: true,
          done,
          inFlight,
          next,
          openQuestions
        }).catch(async () => {
          await updateStateDirect({
            workspaceId,
            done,
            inFlight,
            next,
            openQuestions
          });
        });
        await onSaved(`Updated STATE.md in ${workspaceName}`);
      }
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-[20px] bg-[var(--bg-elevated)] px-5 pt-2 shadow-[var(--shadow-elevated)] sm:inset-x-auto sm:bottom-auto sm:left-[calc(50%-15rem)] sm:top-[12vh] sm:w-[30rem] sm:rounded-2xl sm:pt-5"
        >
          <SheetGrabber className="sm:hidden" />
          <div className="flex items-center justify-between pb-2 pt-2 sm:pt-0">
            <Dialog.Title className="text-[17px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              {kind === "idea"
                ? "New idea"
                : kind === "adr"
                  ? "Draft ADR"
                  : "Update STATE.md"}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="btn-icon btn-icon-sm"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          <p className="text-[12.5px] text-[var(--text-muted)]">Saved to {workspaceName}</p>

          {draft?.sourceNote && (
            <div className="mt-3 rounded-xl bg-[var(--bg-card)] px-3.5 py-2.5 text-[12.5px] text-[var(--text-secondary)]">
              {draft.sourceNote}
            </div>
          )}

          {error && (
            <div className="mt-3 rounded-xl bg-[var(--bg-card)] px-3.5 py-2.5 text-[12.5px] text-[var(--status-err)]">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="safe-pb mt-4 space-y-2.5 overflow-y-auto thin-scroll">
            {kind === "idea" && (
              <>
                <FieldWithCopy value={title} label="idea title">
                  <input
                    required
                    placeholder="Idea title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="field pr-9"
                  />
                </FieldWithCopy>
                <FieldWithCopy value={body} label="idea details" multiline>
                  <textarea
                    required
                    rows={5}
                    placeholder="Idea details…"
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    className="field resize-none pr-9"
                  />
                </FieldWithCopy>
              </>
            )}

            {kind === "adr" && (
              <>
                <FieldWithCopy value={title} label="ADR title">
                  <input
                    required
                    placeholder="ADR Title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="field pr-9"
                  />
                </FieldWithCopy>
                <FieldWithCopy value={adrContext} label="ADR context" multiline>
                  <textarea
                    required
                    rows={3}
                    placeholder="Context"
                    value={adrContext}
                    onChange={(e) => setAdrContext(e.target.value)}
                    className="field resize-none pr-9"
                  />
                </FieldWithCopy>
                <FieldWithCopy value={adrDecision} label="ADR decision" multiline>
                  <textarea
                    required
                    rows={3}
                    placeholder="Decision"
                    value={adrDecision}
                    onChange={(e) => setAdrDecision(e.target.value)}
                    className="field resize-none pr-9"
                  />
                </FieldWithCopy>
                <FieldWithCopy value={adrConsequences} label="ADR consequences" multiline>
                  <textarea
                    rows={2}
                    placeholder="Consequences (optional)"
                    value={adrConsequences}
                    onChange={(e) => setAdrConsequences(e.target.value)}
                    className="field resize-none pr-9"
                  />
                </FieldWithCopy>
              </>
            )}

            {kind === "state" && (
              <>
                <FieldWithCopy value={doneLines} label="Done items" multiline>
                  <textarea
                    rows={2}
                    placeholder="Done (one bullet per line)"
                    value={doneLines}
                    onChange={(e) => setDoneLines(e.target.value)}
                    className="field resize-none pr-9"
                  />
                </FieldWithCopy>
                <FieldWithCopy value={inFlightLines} label="In flight items" multiline>
                  <textarea
                    rows={2}
                    placeholder="In flight (one bullet per line)"
                    value={inFlightLines}
                    onChange={(e) => setInFlightLines(e.target.value)}
                    className="field resize-none pr-9"
                  />
                </FieldWithCopy>
                <FieldWithCopy value={nextLines} label="Next items" multiline>
                  <textarea
                    rows={2}
                    placeholder="Next (one bullet per line)"
                    value={nextLines}
                    onChange={(e) => setNextLines(e.target.value)}
                    className="field resize-none pr-9"
                  />
                </FieldWithCopy>
                <FieldWithCopy value={questionLines} label="Open questions" multiline>
                  <textarea
                    rows={2}
                    placeholder="Open questions (one bullet per line)"
                    value={questionLines}
                    onChange={(e) => setQuestionLines(e.target.value)}
                    className="field resize-none pr-9"
                  />
                </FieldWithCopy>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="btn btn-ghost"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="btn btn-primary"
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
