import { useEffect, useState } from "react";
import { fetchOutputs } from "../shared/api/outputs.ts";
import type { RunOutputRecord as Output } from "../shared/types/messages.ts";
import { outputRuns } from "../utils/outputCollections.ts";

/** Every saved file of a run whose reply keeps only the ones it draws. Without a run id it has them all. */
export function useRunFiles(drawn: Output[], runId: string | undefined) {
  const [all, setAll] = useState<{ runId: string; files: Output[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!runId) return;
    let stale = false;
    setFailed(false);
    fetchOutputs({ runId }).then(
      list => { if (!stale) setAll({ runId, files: outputRuns(list, false)[0]?.outputs ?? [] }); },
      () => { if (!stale) setFailed(true); }
    );
    return () => { stale = true; };
  }, [runId, attempt]);
  if (!runId) return { files: drawn };
  const files = all?.runId === runId ? all.files : null;
  return { files: files ?? [], loading: !files && !failed, retry: failed ? () => setAttempt(n => n + 1) : undefined };
}
