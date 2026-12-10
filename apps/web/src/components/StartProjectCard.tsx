import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { AccountSnapshot, AgentTelemetry } from "../types.ts";
import { pickDefaultTeammate, resolveTeammateChoices, type TeammateId } from "../utils/dayOne.ts";
import { toneDotClass } from "../utils/format.ts";
import { AgentIcon } from "./AgentIcon.tsx";
import { FieldWithCopy } from "./CopyFieldButton.tsx";

const MAX_INTENTION_CHARS = 2000;

interface StartProjectCardProps {
  /** Hero treatment for a Hub with no projects yet; otherwise a compact card opened on demand. */
  prominent: boolean;
  agents?: AgentTelemetry[];
  accounts?: AccountSnapshot[] | null;
  onStart: (intention: string, name?: string, defaultAgent?: string) => Promise<void>;
  onCancel?: () => void;
}

/**
 * Day one: one sentence of intention becomes a project with a ready teammate and a first plan on
 * the way. The words stay in the box if anything fails, and the button says what is happening while
 * the project is made.
 */
export function StartProjectCard({
  prominent,
  agents = [],
  accounts = null,
  onStart,
  onCancel
}: StartProjectCardProps) {
  const [intention, setIntention] = useState("");
  const [name, setName] = useState("");
  const [pickedAgent, setPickedAgent] = useState<TeammateId | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const trimmed = intention.trim();

  const choices = useMemo(() => resolveTeammateChoices(agents, accounts), [agents, accounts]);
  const selectedAgent = pickedAgent ?? pickDefaultTeammate(choices);
  const selectedChoice = choices.find((c) => c.id === selectedAgent) ?? choices[0];

  useEffect(() => {
    if (!prominent) textareaRef.current?.focus();
  }, [prominent]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onStart(trimmed, name.trim() || undefined, selectedAgent);
      setIntention("");
      setName("");
      setPickedAgent(null);
      setBusy(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the project. Your words are still here.");
      setBusy(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    <section
      aria-labelledby="start-project-heading"
      className={`rounded-2xl bg-[var(--bg-surface)] hairline anim-rise ${prominent ? "p-5 sm:p-7" : "p-4 sm:p-5"}`}
    >
      <form onSubmit={submit} className="space-y-3">
        <div>
          <h2
            id="start-project-heading"
            className={`font-semibold text-[var(--text-primary)] ${prominent ? "text-[18px] tracking-[-0.01em]" : "text-[14px]"}`}
          >
            {prominent ? "What do you want to get started?" : "Start a project"}
          </h2>
          <p className="mt-1 text-[13px] leading-5 text-[var(--text-muted)]">
            Say it the way you would to a friend. Luka Hub makes the project, then your first teammate drafts a plan
            and asks only what blocks it.
          </p>
        </div>

        <label className="block">
          <span className="sr-only">Your intention</span>
          <FieldWithCopy value={intention} label="project intention" multiline>
            <textarea
              ref={textareaRef}
              value={intention}
              onChange={(e) => setIntention(e.target.value)}
              onKeyDown={onKeyDown}
              readOnly={busy}
              rows={prominent ? 4 : 3}
              maxLength={MAX_INTENTION_CHARS}
              placeholder="e.g. A small website for my bakery with a menu and pickup orders"
              className="field resize-y pr-9 leading-6"
              aria-describedby={error ? "start-project-error" : undefined}
              aria-invalid={error ? true : undefined}
            />
          </FieldWithCopy>
        </label>

        <label className="block text-[12px] text-[var(--text-secondary)]">
          Name <span className="text-[var(--text-subtle)]">(optional, otherwise picked from your words)</span>
          <FieldWithCopy value={name} label="project name" className="mt-1">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              readOnly={busy}
              maxLength={60}
              placeholder="Tiny Bakery"
              className="field pr-9"
              autoCapitalize="words"
            />
          </FieldWithCopy>
        </label>

        <div>
          <div id="start-teammate-label" className="text-[12px] text-[var(--text-secondary)]">
            First teammate
          </div>
          <div
            role="radiogroup"
            aria-labelledby="start-teammate-label"
            className="mt-1.5 flex flex-wrap gap-1.5"
          >
            {choices.map((choice) => {
              const active = choice.id === selectedAgent;
              return (
                <button
                  key={choice.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy}
                  onClick={() => setPickedAgent(choice.id)}
                  title={choice.reason ?? choice.subtitle}
                  className={`inline-flex min-h-[44px] min-w-0 items-center gap-2 rounded-xl px-3 py-1.5 text-left text-[12.5px] transition-colors sm:min-h-[38px] ${
                    active
                      ? "bg-[var(--bg-card)] text-[var(--text-primary)] ring-1 ring-[var(--accent)]"
                      : "bg-[var(--bg-canvas)]/40 text-[var(--text-secondary)] hairline hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <AgentIcon agentId={choice.id} size={16} />
                  <span className="font-medium">{choice.label}</span>
                  <span className={`dot shrink-0 ${toneDotClass(choice.tone)}`} aria-hidden />
                  <span className="truncate text-[11.5px] text-[var(--text-muted)]">{choice.subtitle}</span>
                </button>
              );
            })}
          </div>
          {selectedChoice?.reason && (
            <p
              className={`mt-1.5 text-[12px] ${
                selectedChoice.tone === "err"
                  ? "text-[var(--status-err)]"
                  : selectedChoice.tone === "warn"
                    ? "text-[var(--status-warn)]"
                    : "text-[var(--text-muted)]"
              }`}
            >
              {selectedChoice.reason}
            </p>
          )}
        </div>

        <div aria-live="polite" className="min-h-[1.25rem]">
          {busy && (
            <p className="text-[12.5px] text-[var(--text-muted)]">
              Creating the project and opening your kickoff with {selectedChoice?.label ?? "your teammate"}…
            </p>
          )}
          {error && (
            <p id="start-project-error" role="alert" className="text-[12.5px] text-[var(--status-err)]">
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {onCancel && (
            <button type="button" onClick={onCancel} disabled={busy} className="btn btn-ghost min-h-[44px] sm:min-h-0">
              Cancel
            </button>
          )}
          <button type="submit" disabled={!trimmed || busy} className="btn btn-primary min-h-[44px] sm:min-h-0">
            {busy ? "Starting…" : "Start project"}
          </button>
        </div>
      </form>
    </section>
  );
}
