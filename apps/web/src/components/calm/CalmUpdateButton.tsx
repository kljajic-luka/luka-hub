import { Download, LoaderCircle } from "lucide-react";
import { useSharedHubUpdate } from "../HubUpdateCard.tsx";

export function CalmUpdateButton({ notify }: { notify: (message: string) => void }) {
  const update = useSharedHubUpdate();
  if (!update?.state) return null;
  const { state, applying, apply } = update;

  const busy = applying || state.status === "updating" || state.status === "restarting";
  const available = state.behind > 0;
  const label = available || busy ? "Update available" : "Up to date";
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-busy={busy}
      disabled={busy || !available}
      className="inline-flex size-[44px] shrink-0 items-center justify-center rounded-full"
      onClick={() => {
        if (!state.canApply) return notify(state.blockers[0] ?? "Update unavailable right now.");
        void apply(notify);
      }}
    >
      <span className={`grid size-[34px] place-items-center rounded-full ${
        available || busy ? "bg-white text-black hairline" : "bg-surface-selected text-fg-3"
      }`}>
        {busy ? <LoaderCircle aria-hidden size={18} className="motion-safe:animate-spin" /> : <Download aria-hidden size={18} />}
      </span>
    </button>
  );
}
