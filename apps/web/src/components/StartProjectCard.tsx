import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

const MAX_INTENTION_CHARS = 2000;

interface StartProjectCardProps {
  /** Hero treatment for a Hub with no projects yet; otherwise a compact card opened on demand. */
  prominent: boolean;
  onStart: (intention: string, name?: string) => Promise<void>;
  onCancel?: () => void;
}

/**
 * Day one: one sentence of intention becomes a project with a first plan on the way. The words stay
 * in the box if anything fails, and the button says what is happening while the project is made.
 */
export function StartProjectCard({ prominent, onStart, onCancel }: StartProjectCardProps) {
  const [intention, setIntention] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const trimmed = intention.trim();

  useEffect(() => {
    if (!prominent) textareaRef.current?.focus();
  }, [prominent]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onStart(trimmed, name.trim() || undefined);
      setIntention("");
      setName("");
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
          <textarea
            ref={textareaRef}
            value={intention}
            onChange={(e) => setIntention(e.target.value)}
            onKeyDown={onKeyDown}
            readOnly={busy}
            rows={prominent ? 4 : 3}
            maxLength={MAX_INTENTION_CHARS}
            placeholder="e.g. A small website for my bakery with a menu and pickup orders"
            className="field resize-y leading-6"
            aria-describedby={error ? "start-project-error" : undefined}
            aria-invalid={error ? true : undefined}
          />
        </label>

        <label className="block text-[12px] text-[var(--text-secondary)]">
          Name <span className="text-[var(--text-subtle)]">(optional, otherwise picked from your words)</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            readOnly={busy}
            maxLength={60}
            placeholder="Tiny Bakery"
            className="field mt-1"
            autoCapitalize="words"
          />
        </label>

        <div aria-live="polite" className="min-h-[1.25rem]">
          {busy && <p className="text-[12.5px] text-[var(--text-muted)]">Creating the project and opening your kickoff…</p>}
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
