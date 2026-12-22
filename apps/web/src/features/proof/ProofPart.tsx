import type { ProofView } from "../../shared/types/proof.ts";
import { proofLabel } from "./proofText.ts";

const TONES = { good: "text-success-fg", bad: "text-danger-fg", quiet: "text-fg-3" };

/** The hub's own check on the finished line (ADR 0081): one quiet word, and the log one tap away. */
export function ProofPart({ view, onOpen }: { view: ProofView; onOpen: () => void }) {
  const label = proofLabel(view);
  if (!label) return null;
  const changed = view.checkChanged.length > 0;
  return (
    <button
      type="button"
      data-proof={view.state}
      aria-haspopup="dialog"
      aria-label={`${label.spoken}.${changed ? " The check itself changed." : ""} Open the check`}
      onClick={onOpen}
      className="hit-44 flex min-h-8 items-center gap-[7px] rounded-sm text-meta hover:underline pointer-coarse:min-h-11"
    >
      <span className={TONES[label.tone]}>{label.text}</span>
      {changed && <><span aria-hidden className="text-fg-3">·</span><span className="text-fg-2">Check changed</span></>}
    </button>
  );
}
