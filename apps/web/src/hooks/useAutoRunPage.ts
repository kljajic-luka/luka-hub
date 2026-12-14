import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchAutoRun } from "../api.ts";
import type { AutoRunState, AutoRunView } from "../types.ts";
import { runFrom, runsKey } from "../utils/autoRun.ts";

export interface JobPageState {
  /** Null until the hub answered, and for a run it no longer knows. */
  run: AutoRunView | null;
  /** The hub has no page for it: the thread shows its conversation like any other. */
  missing: boolean;
  /** Details: the technical rows and the conversation. */
  open: boolean;
  setOpen: (open: boolean) => void;
}

/**
 * The run behind a job's thread (ADR 0065, slice 4). The state stream carries today's and
 * yesterday's runs; an older one is fetched, and again when something about the jobs changed.
 * Null when the thread is not a job.
 */
export function useAutoRunPage(runId: string | null, state: AutoRunState | null): JobPageState | null {
  const live = useMemo(() => runFrom(state, runId), [state, runId]);
  const [older, setOlder] = useState<{ id: string; run: AutoRunView | null } | null>(null);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const key = runsKey(state);
  const tries = useRef(0);
  const [again, setAgain] = useState(0);
  const inState = live !== null;
  useEffect(() => {
    if (!runId || inState) return;
    let gone = false;
    let timer = 0;
    fetchAutoRun(runId)
      .then((run) => {
        tries.current = 0;
        if (!gone) setOlder({ id: runId, run });
      })
      .catch(() => {
        // The hub did not answer (it restarts after an update): ask again, a little later each time.
        if (gone) return;
        tries.current += 1;
        timer = window.setTimeout(() => setAgain((n) => n + 1), Math.min(30_000, 1000 * 2 ** tries.current));
      });
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [runId, inState, key, again]);
  const setOpen = useCallback((open: boolean) => setOpenFor(open ? runId : null), [runId]);
  return useMemo(() => {
    if (!runId) return null;
    const fetched = older?.id === runId ? older : null;
    const run = live ?? fetched?.run ?? null;
    const missing = !live && fetched !== null && !fetched.run?.page;
    return { run, missing, open: missing || openFor === runId, setOpen };
  }, [runId, live, older, openFor, setOpen]);
}
