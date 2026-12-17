import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { AccountSnapshot, AgentTelemetry } from "../types.ts";
import { pickDefaultTeammate, resolveTeammateChoices, type TeammateId } from "../utils/dayOne.ts";
import { toneDotClass } from "../utils/format.ts";
import { AgentIcon } from "./AgentIcon.tsx";
import { X } from "lucide-react";

const MAX_INTENTION_CHARS = 2000;

interface StartProjectCardProps {
  /** Hero treatment for a Hub with no projects yet; otherwise a compact card opened on demand. */
  prominent: boolean;
  embedded?: boolean;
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
  embedded = false,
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
  const nameRef = useRef<HTMLInputElement>(null);
  const starting = useRef(false);
  const trimmed = intention.trim();

  const choices = useMemo(() => resolveTeammateChoices(agents, accounts), [agents, accounts]);
  const selectedAgent = pickedAgent ?? pickDefaultTeammate(choices);
  const selectedChoice = choices.find((c) => c.id === selectedAgent);
  const canStart = Boolean(trimmed && selectedChoice?.available && !busy);

  useEffect(() => {
    if (!prominent) textareaRef.current?.focus();
  }, [prominent]);

  // The viewport can shrink after focus (the phone keyboard). Keep the caret, not just
  // the submit button, clear of the sticky controls in a short landscape window.
  useEffect(() => {
    const scroller = textareaRef.current?.closest("section")?.parentElement;
    if (!embedded || !scroller || typeof ResizeObserver === "undefined") return;
    const reveal = () => {
      const field = document.activeElement;
      if (field && (field === textareaRef.current || field === nameRef.current)) {
        field.scrollIntoView({ block: "nearest" });
      }
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(scroller);
    scroller.addEventListener("focusin", reveal);
    return () => {
      observer.disconnect();
      scroller.removeEventListener("focusin", reveal);
    };
  }, [embedded]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!canStart || starting.current) return;
    starting.current = true;
    setBusy(true);
    setError(null);
    try {
      await onStart(trimmed, name.trim() || undefined, selectedAgent);
      setIntention("");
      setName("");
      setPickedAgent(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the project. Your words are still here.");
    } finally {
      starting.current = false;
      setBusy(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.nativeEvent.isComposing || e.repeat) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    <section
      aria-labelledby="start-project-heading"
      className={embedded ? "pb-2" : `rounded-xl bg-surface-raised hairline anim-rise ${prominent ? "p-5 sm:p-7" : "p-4 sm:p-5"}`}
    >
      <form onSubmit={submit} onKeyDown={onKeyDown} className="space-y-3">
        <div>
          <h2
            id="start-project-heading"
            className={embedded ? "sr-only" : `font-semibold text-fg ${prominent ? "text-title tracking-[-0.01em]" : "text-ui"}`}
          >
            {prominent && !embedded ? "What do you want to get started?" : "Start a project"}
          </h2>
          <p className="mt-1 text-ui leading-5 text-fg-3">
            Say it the way you would to a friend. Luka Hub makes the project, then your first teammate drafts a plan
            and asks only what blocks it.
          </p>
        </div>

        <div>
          <label htmlFor="project-intention" className="text-meta text-fg-2">Your intention</label>
          <div className="relative mt-1">
            <textarea
              id="project-intention"
              ref={textareaRef}
              value={intention}
              onChange={(e) => setIntention(e.target.value)}
              readOnly={busy}
              rows={embedded ? 2 : prominent ? 4 : 3}
              maxLength={MAX_INTENTION_CHARS}
              placeholder="A website for my bakery with pickup orders"
              className="field block resize-y border border-hairline pr-12 leading-6"
              aria-describedby={error ? "start-project-error" : undefined}
            />
            {intention && !busy && <ClearField label="project intention" clear={() => {
              setIntention("");
              textareaRef.current?.focus();
            }} />}
          </div>
        </div>

        <div>
          <label htmlFor="project-name" className="text-meta text-fg-2">
            Name <span className="text-fg-3">(optional, otherwise picked from your words)</span>
          </label>
          <div className="relative mt-1">
            <input
              id="project-name"
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              readOnly={busy}
              maxLength={60}
              placeholder="Tiny Bakery"
              className="field min-h-[44px] border border-hairline pr-12"
              autoCapitalize="words"
              enterKeyHint="go"
            />
            {name && !busy && <ClearField label="project name" clear={() => {
              setName("");
              nameRef.current?.focus();
            }} />}
          </div>
        </div>

        <div>
          <div id="start-teammate-label" className="text-meta text-fg-2">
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
                  disabled={busy || !choice.available}
                  onClick={() => { setPickedAgent(choice.id); setError(null); }}
                  title={choice.reason ?? choice.subtitle}
                  className={`inline-flex min-h-[44px] max-w-full min-w-0 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-meta transition-colors ${
                    active
                      ? "bg-surface-raised text-fg ring-1 ring-accent-fg"
                      : "bg-surface-canvas/40 text-fg-2 hairline hover:bg-surface-hover"
                  }`}
                >
                  {!embedded && <AgentIcon agentId={choice.id} size={16} />}
                  <span className="font-medium">{choice.label}</span>
                  <span className={`dot shrink-0 ${toneDotClass(choice.tone)}`} aria-hidden />
                  <span className={embedded && choice.subtitle === "Ready" ? "sr-only" : "truncate text-caption text-fg-3"}>
                    {choice.subtitle}
                  </span>
                </button>
              );
            })}
          </div>
          {selectedChoice?.reason && (
            <p
              className={`mt-1.5 text-meta ${
                selectedChoice.tone === "err"
                  ? "text-danger-fg"
                  : selectedChoice.tone === "warn"
                    ? "text-attention"
                    : "text-fg-3"
              }`}
            >
              {selectedChoice.reason}
            </p>
          )}
        </div>

        <div className={embedded ? "sticky bottom-0 z-10 bg-surface-canvas py-2" : ""}>
          <div aria-live="polite">
            {!selectedChoice && <p className="text-meta text-attention">Teammate unavailable. Choose another.</p>}
            {busy && (
              <p className="text-meta text-fg-3">
                Creating the project and opening your kickoff with {selectedChoice?.label ?? "your teammate"}…
              </p>
            )}
            {error && (
              <p id="start-project-error" role="alert" className="text-meta text-danger-fg">
                {error}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {embedded && <span className="mr-auto truncate text-meta text-fg-2">{selectedChoice?.label}</span>}
            {onCancel && (
              <button type="button" onClick={onCancel} disabled={busy} className="btn btn-ghost min-h-[44px]">
                Cancel
              </button>
            )}
            <button type="submit" disabled={!canStart} className="btn btn-primary min-h-[44px]">
              {busy ? "Starting…" : "Start project"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}

function ClearField({ label, clear }: { label: string; clear: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Clear ${label}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={clear}
      className="absolute right-0 top-0 flex h-[44px] w-[44px] items-center justify-center text-fg-2"
    >
      <X size={16} aria-hidden />
    </button>
  );
}
