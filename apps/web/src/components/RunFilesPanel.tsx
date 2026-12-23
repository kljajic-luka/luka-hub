import * as Dialog from "@radix-ui/react-dialog";
import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { X } from "lucide-react";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { outputAvailable } from "../api.ts";
import { useRunFiles } from "../hooks/useRunFiles.ts";
import type { RunOutputRecord as Output } from "../types.ts";
import { OutputDelete } from "../utils/outputCollections.ts";
import { OutputPreviewModal } from "./OutputPreviewModal.tsx";

/**
 * A run's files over the thread. `children` draws the list, and `show` opens one of them here.
 * `at`: the file the reader comes back from, by its path.
 */
export function RunFilesPanel({ drawn, totals, label, trigger, at, close, children }: {
  drawn: Output[]; totals?: OutputTotals; label: string; trigger: () => HTMLElement | null; at?: string | null; close: () => void;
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

  const back = useRef(at);
  useEffect(() => {
    if (!back.current || !files.length) return;
    // After the dialog has put the focus on its first button.
    const frame = requestAnimationFrame(() => {
      const row = list.current?.querySelector<HTMLElement>(`[data-output-path="${CSS.escape(back.current ?? "")}"]`);
      back.current = null;
      row?.scrollIntoView({ block: "center" });
      (row?.matches("button") ? row : row?.querySelector("button"))?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [files]);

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
