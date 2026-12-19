import { getAgentVisual } from "../utils/format.ts";

/**
 * The thread's engine is known not to run (ADR 0075 F42 A): Send and Start building wait, the
 * draft stays, and one line says why with the fix and the engines that can take the turn. Never
 * switches by itself: each engine is a button he presses (ADR 0066 decision 9).
 */
export function EngineHold({
  reason,
  alternatives,
  onChoose,
  onFix,
  signIn = false,
  note
}: {
  /** One plain sentence: "Codex is not installed on the Mac." */
  reason: string;
  /** Ready engines, in the order they are offered. */
  alternatives: readonly string[];
  onChoose: (engine: string) => void;
  /** Opens Health, where the engine's state on the Mac is explained. */
  onFix?: () => void;
  /** Claude's own sign-in card above has the fix: only the other engines are offered here. */
  signIn?: boolean;
  /** "Your draft stays here." when there is one. */
  note?: string;
}) {
  const btn = "btn btn-sm min-h-[44px] sm:min-h-[34px]";
  if (signIn && alternatives.length === 0) return null;
  return (
    <div data-engine-hold="" className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-raised px-3 py-2 text-meta text-fg">
      <div role="status" className="min-w-0 flex-auto">
        {signIn ? (
          <div className="text-fg-2">Or send this with another engine.</div>
        ) : (
          <>
            <div className="font-medium">{reason}</div>
            {note && <div className="text-caption text-fg-2">{note}</div>}
          </>
        )}
      </div>
      {!signIn && onFix && (
        <button type="button" data-engine-hold-action="health" className={`${btn} btn-ghost`} onClick={onFix}>
          Open Health
        </button>
      )}
      {alternatives.map((id, i) => (
        <button
          key={id}
          type="button"
          data-engine-hold-action={id}
          className={`${btn} ${i === 0 && !signIn && id !== "codex" ? "btn-primary" : "btn-ghost"}`}
          onClick={() => onChoose(id)}
        >
          Use {getAgentVisual(id).shortName}
        </button>
      ))}
    </div>
  );
}
