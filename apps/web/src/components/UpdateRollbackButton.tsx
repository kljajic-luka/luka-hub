import { LoaderCircle, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchHubUpdate, rollbackHubUpdate } from "../api.ts";
import { reloadAfterRestart } from "./HubUpdateCard.tsx";

/**
 * "Roll back" under the brief's hub update (ADR 0046). Shown only while the update it
 * undoes is still the build that runs; the page reloads once the earlier build is up.
 */
export function UpdateRollbackButton({ to }: { to: string }) {
  const [available, setAvailable] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchHubUpdate()
      .then((s) => !cancelled && setAvailable(s.enabled && !!s.running && to.startsWith(s.running)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [to]);

  const rollBack = async () => {
    setError(null);
    setStep("Rolling back");
    try {
      let state = await rollbackHubUpdate(to);
      // The build takes a minute; a poll that fails means the hub is already restarting.
      while (state.status === "updating") {
        setStep(state.step ?? "Rolling back");
        await new Promise((r) => window.setTimeout(r, 1_200));
        const next = await fetchHubUpdate().catch(() => null);
        if (!next?.enabled) break;
        state = next;
      }
      if (state.status === "failed") throw new Error(state.error ?? "Nothing changed.");
      setStep("Restarting");
      await reloadAfterRestart(state.boot, () => setError("The hub hasn't come back yet. Check .hub/server.log on the Mac."));
    } catch (err) {
      setStep(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!available) return null;
  return (
    <div className="mt-1.5">
      <button type="button" className="btn btn-sm hit-44" disabled={step !== null} onClick={() => void rollBack()}>
        {step ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Undo2 className="h-3.5 w-3.5" aria-hidden />}
        Roll back
      </button>
      {step && (
        <p role="status" className="mt-1 text-[12px] text-[var(--text-muted)]">
          {step}…
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1 break-words text-[12.5px] text-[var(--status-err)]">
          {error}
        </p>
      )}
    </div>
  );
}
