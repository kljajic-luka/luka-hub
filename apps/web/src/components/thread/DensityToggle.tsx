import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Rows3 } from "lucide-react";
import { DENSITIES, DENSITY_LABEL, type Density } from "../../utils/turnAnatomy.ts";

const HINT: Record<Density, string> = {
  summary: "Prose and results only",
  normal: "Activity in the footer",
  verbose: "Activity and inspections open"
};

/** "▤ Normal ▾" in the thread header (ADR 0048 C1). ⌃O cycles the same three. */
export function DensityToggle({ density, onChange }: { density: Density; onChange: (d: Density) => void }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`Transcript density: ${DENSITY_LABEL[density]}`}
          aria-keyshortcuts="Control+O"
          title={`Density: ${DENSITY_LABEL[density]} (⌃O)`}
          className="hit-44 inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-meta text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg"
        >
          <Rows3 className="h-3.5 w-3.5" aria-hidden />
          <span className="hidden sm:inline">{DENSITY_LABEL[density]}</span>
          <ChevronDown className="h-3 w-3" aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="bottom" align="end" sideOffset={6} className="menu anim-pop w-60">
          <div className="menu-label">Transcript · ⌃O</div>
          {DENSITIES.map((d) => (
            <Popover.Close asChild key={d}>
              <button type="button" role="menuitemradio" aria-checked={d === density} className="menu-item" onClick={() => onChange(d)}>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span>{DENSITY_LABEL[d]}</span>
                  <span className="text-caption text-fg-3">{HINT[d]}</span>
                </span>
                {d === density && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              </button>
            </Popover.Close>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
