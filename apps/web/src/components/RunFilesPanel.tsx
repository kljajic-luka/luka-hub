import * as Dialog from "@radix-ui/react-dialog";
import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { X } from "lucide-react";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { fetchOutputs, outputAvailable } from "../api.ts";
import type { RunOutputRecord as Output } from "../types.ts";
import { OutputDelete, outputRuns } from "../utils/outputCollections.ts";
import { OutputPreviewModal } from "./OutputPreviewModal.tsx";

/** Every saved file of a run whose reply keeps only the ones it draws. */
function useRunFiles(drawn: Output[], runId: string | undefined) {
  const [all, setAll] = useState<Output[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!runId) return;
    let stale = false;
    setFailed(false);
    fetchOutputs({ runId }).then(
      list => { if (!stale) setAll(outputRuns(list, false)[0]?.outputs ?? []); },
      () => { if (!stale) setFailed(true); }
    );
    return () => { stale = true; };
  }, [runId, attempt]);
  if (!runId) return { files: drawn };
  return { files: all ?? [], loading: !all && !failed, retry: failed ? () => setAttempt(n => n + 1) : undefined };
}

/** A run's files over the thread. `children` draws the list, and `show` opens one of them here. */
export function RunFilesPanel({ drawn, totals, label, trigger, close, children }: {
  drawn: Output[]; totals?: OutputTotals; label: string; trigger: HTMLButtonElement | null; close: () => void;
  children: (files: Output[], show: (file: Output, button?: HTMLButtonElement) => void) => ReactNode;
}) {
  const remove = useContext(OutputDelete);
  const pending = Boolean(drawn[0]?.generating);
  const { files, loading, retry } = useRunFiles(drawn, pending ? undefined : totals?.runId);
  const shown = pending ? drawn.length : totals?.saved ?? 0;
  const cut = totals && totals.found > shown
    ? `The first ${shown.toLocaleString("en-US")} of ${totals.found.toLocaleString("en-US")} files.${pending ? "" : " The rest are in the run's folder."}` : "";
  const [selected, select] = useState<string | null>(null);
  const [error, setError] = useState("");
  const origin = useRef<HTMLElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const preview = files.find(o => o.id === selected && !o.missing && !o.generating) ?? null;
  useLayoutEffect(() => {
    if (!preview && origin.current) {
      const button = origin.current;
      (button.isConnected && !button.matches(":disabled") ? button : list.current)?.focus({ preventScroll: true });
      origin.current = null;
    }
    return () => { request.current++; };
  }, [preview]);

  async function show(file: Output, button?: HTMLButtonElement) {
    const ticket = ++request.current;
    setError("");
    const ok = await outputAvailable(file.id);
    if (ticket !== request.current) return;
    if (!ok) return setError("File unavailable. Try again or refresh the thread.");
    origin.current = button ?? null;
    select(file.id);
  }

  const rows = <>
    <div className="flex items-center justify-between border-b border-hairline px-4 py-2">
      <span className="text-title font-semibold text-fg">{label}</span>
      <Dialog.Close className="btn-icon hit-44" aria-label="Close files"><X className="h-4 w-4" /></Dialog.Close>
    </div>
    {error && <p role="alert" className="px-4 pt-2 text-ui text-fg-2">{error}</p>}
    <div ref={list} tabIndex={-1} className="min-h-0 space-y-2 overflow-y-auto overscroll-contain p-4">
      {(pending || cut) && <p className="text-ui text-fg-2">{[pending && "Paths may change. Previews appear after the run.", cut].filter(Boolean).join(" ")}</p>}
      {loading && <p role="status" className="text-ui text-fg-2">Loading files…</p>}
      {retry && <div role="alert" className="flex items-center gap-2 text-ui text-fg-2">Couldn’t load the files.
        <button type="button" className="btn btn-sm hit-44" onClick={retry}>Try again</button></div>}
      {children(files, (file, button) => void show(file, button))}
    </div>
  </>;
  return <OutputPreviewModal output={preview} onClose={close} onDelete={remove}
    collection={{ label, list: rows, trigger, back: () => select(null) }} />;
}
