import { COMPANION_MODE_HINTS, COMPANION_MODE_LABELS, useCompanionPrefs, writeCompanionMode } from "../utils/companionMode.ts";
import { COMPANION_MODES } from "../utils/companionPolicy.ts";

/**
 * Settings → Companion (ADR 0048 decision 7): On, Quiet or Off. Self-contained so the
 * settings list only has to place it. Picking a mode also brings back a companion that was
 * hidden for the session.
 */
export function CompanionSetting() {
  const { mode, hiddenThisSession } = useCompanionPrefs();
  return (
    <div className="flex w-full items-center justify-between gap-3 border-t border-hairline px-3 py-2.5 text-ui first:border-t-0" data-craft="companion-setting">
      <span className="min-w-0">
        <span className="block text-fg">Companion</span>
        <span className="mt-0.5 block text-meta leading-snug text-fg-3">
          {hiddenThisSession ? "Hidden for this session. Pick a mode to bring it back." : COMPANION_MODE_HINTS[mode]}
        </span>
      </span>
      <div className="segmented shrink-0" role="radiogroup" aria-label="Companion">
        {COMPANION_MODES.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            data-active={mode === m ? "true" : undefined}
            onClick={() => writeCompanionMode(m)}
          >
            {COMPANION_MODE_LABELS[m]}
          </button>
        ))}
      </div>
    </div>
  );
}
