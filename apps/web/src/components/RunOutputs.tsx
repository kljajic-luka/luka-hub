import * as Dialog from "@radix-ui/react-dialog";
import { ChevronRight, Files, FileText, FileCode2, X } from "lucide-react";
import { createContext, lazy, Suspense, useContext, useLayoutEffect, useRef, useState } from "react";
import { getOutputContentUrl, outputAvailable } from "../api.ts";
import type { RunOutputRecord as Output } from "../types.ts";
import { folder, outputRuns, presentRun, raster } from "../utils/outputCollections.ts";
import { OutputCard } from "./OutputCard.tsx";

const Viewer = lazy(() => import("./OutputPreviewModal.tsx").then(m => ({ default: m.OutputPreviewModal })));
export const OutputDelete = createContext<((id: string) => Promise<void>) | undefined>(undefined);

export function RunOutputs({ outputs, live, artifacts, onOpen }: {
  outputs: Output[]; live: boolean; artifacts?: string[]; onOpen: (output: Output) => void;
}) {
  return outputRuns(outputs, live).map(({ runId, outputs: files }) => {
    const group = presentRun(files, artifacts);
    return (
      <div key={runId} className="mt-4 space-y-2.5">
        {group.direct.length > 0 && (
          <div className={group.direct.length === 1 ? "" : "grid grid-cols-2 gap-2.5"}>
            {group.direct.map(o => <OutputCard key={o.id} output={o} onOpen={onOpen} />)}
          </div>
        )}
        {group.collection.length > 0 && <Collection group={group} />}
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
  const { pending, collection: files, label, summary } = group;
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
        <Panel files={files} label={pending ? "Detected paths" : label} trigger={trigger.current} close={() => setOpen(false)} />
      </Suspense>}
    </>
  );
}

function Panel({ files, label, trigger, close }: {
  files: Output[]; label: string; trigger: HTMLButtonElement | null; close: () => void;
}) {
  const remove = useContext(OutputDelete);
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
      {files[0]?.generating && <p className="text-ui text-fg-2">Paths may change. Previews appear after the run.</p>}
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
