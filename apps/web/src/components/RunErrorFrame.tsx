import { ChevronDown, ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { MascotSprite } from "./MascotSprite.tsx";

/** The shared shell of a stopped turn's card: mascot, headline, body, and the raw detail behind Details. */
export function RunErrorFrame({
  headline,
  rawDetail,
  children,
  aside,
  ...rest
}: {
  headline: string;
  rawDetail: string;
  children: ReactNode;
  /** A quiet control on the Details line, at its end (Dismiss, ADR 0075 F14). */
  aside?: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  return (
    <div role="status" className="mt-3 rounded-lg border border-danger/30 bg-surface-raised p-3.5" {...rest}>
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface-raised hairline">
          <MascotSprite state="dizzy" size={40} mode="still" disableBoop />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-ui font-semibold text-fg">{headline}</div>
          {children}
          <div className="mt-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setDetailsOpen((v) => !v)}
                aria-expanded={detailsOpen}
                className="inline-flex items-center gap-1 text-caption text-fg-3 transition-colors hover:text-fg [@media(hover:none)]:min-h-[44px]"
              >
                {detailsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Details
              </button>
              {aside}
            </div>
            {detailsOpen && (
              <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-surface-raised p-2.5 font-mono text-caption leading-snug text-fg-3 hairline [overflow-wrap:anywhere]">
                {rawDetail}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The card's button row. Buttons grow to a 44-point target on touch screens. */
export const RUN_ERROR_BUTTON = "btn btn-sm min-h-[32px] [@media(hover:none)]:min-h-[44px]";
