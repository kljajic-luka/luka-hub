import * as Dialog from "@radix-ui/react-dialog";
import { ChevronRight, Files, FileText, FileCode2, X } from "lucide-react";
import { folder, raster, type OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { fetchOutputs, getOutputContentUrl, outputAvailable } from "../api.ts";
import type { RunOutputRecord as Output } from "../types.ts";
import { outputRuns, presentRun } from "../utils/outputCollections.ts";
import { OutputCard } from "./OutputCard.tsx";

const Viewer = lazy(() => import("./OutputPreviewModal.tsx").then(m => ({ default: m.OutputPreviewModal })));
export const OutputDelete = createContext<((id: string) => Promise<void>) | undefined>(undefined);

export function RunOutputs({ outputs, totals, live, artifacts, onOpen }: {
  outputs: Output[]; totals?: OutputTotals; live: boolean; artifacts?: string[]; onOpen: (output: Output) => void;
}) {
  const runs: Array<{ runId: string; outputs: Output[] }> = outputRuns(outputs, live);
  // The files the reply drew are gone, the rest of the run is still there.
  if (totals?.saved && !runs.some(r => r.runId === totals.runId)) runs.push({ runId: totals.runId, outputs: [] });
  return runs.map(({ runId, outputs: files }) => {
    const group = presentRun(files, artifacts, totals?.runId === runId ? totals : undefined);
    return (
      <div key={runId} className="mt-4 space-y-2.5">
        {group.direct.length > 0 && (
          <div className={group.direct.length === 1 ? "" : "grid grid-cols-2 gap-2.5"}>
            {group.direct.map(o => <OutputCard key={o.id} output={o} onOpen={onOpen} />)}
          </div>
        )}
        {(group.collection.length > 0 || group.totals) && <Collection group={group} />}
      </div>
    );
  });
}

function Thumbnail({ file }: { file: Output }) {
  const [failed, setFailed] = useState(false);
  return failed ? <Files aria-hidden className="h-6 w-6" /> : (
    <img alt="" loading="lazy" src={getOutputContentUrl(file.id)}
      onError={() => { setFailed(true); void outputAvailable(file.id); }}
      className="h-11 w-7 rounded-md object-cover object-top hairline sm:h-12 sm:w-8" />
  );
}

export function Collection({ group }: { group: ReturnType<typeof presentRun> }) {
  const { pending, collection: files, totals, label, summary } = group;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const photos = pending ? [] : files.filter(f => !f.missing && raster(f)).slice(0, 3);
  const Icon = pending ? Files : files.every(f => f.kind === "mockup") ? FileCode2
    : files.every(f => f.kind === "report") ? FileText : Files;
  return (
    <>
      <button type="button" ref={trigger} aria-haspopup="dialog" aria-expanded={open}
        data-output-collection={pending ? "pending" : "ready"} onClick={() => setOpen(true)}
        className="flex min-h-[78px] w-full items-center gap-3 rounded-xl bg-surface-raised px-3 py-2 text-left hairline hover:bg-surface-hover">
        <span key={pending ? "pending" : "ready"} aria-hidden className="motion-safe:animate-[fade-in_var(--dur-select)_var(--ease-out)] flex shrink-0 items-center gap-1 text-fg-2">
          {photos.length ? photos.map(f => <Thumbnail key={f.id} file={f} />) : <Icon className="mx-1.5 h-6 w-6" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-ui font-medium text-fg">{label}</span>
          <span className="block text-caption text-fg-3">{summary}</span>
        </span>
        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-fg-3" />
      </button>
      {open && <Suspense fallback={null}>
        <Panel drawn={files} totals={totals} label={pending ? "Detected paths" : label} trigger={trigger.current} close={() => setOpen(false)} />
      </Suspense>}
    </>
  );
}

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

function Panel({ drawn, totals, label, trigger, close }: {
  drawn: Output[]; totals?: OutputTotals; label: string; trigger: HTMLButtonElement | null; close: () => void;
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
      {files.map((file, i) => (
        <div key={file.relPath}>
          {(!i || folder(file) !== folder(files[i - 1]!)) && (folder(file) || i > 0) &&
            <h3 className="break-all py-2 text-meta font-medium text-fg-2">{folder(file) || "Top level"}</h3>}
          {file.generating
            ? <p className="break-all text-ui text-fg">{file.filename}</p>
            : <OutputCard compact output={file} onOpen={show} />}
        </div>
      ))}
    </div>
  </>;
  return <Viewer output={preview} onClose={close} onDelete={remove}
    collection={{ label, list: rows, trigger, back: () => select(null) }} />;
}
