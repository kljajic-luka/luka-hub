import { ChevronRight, Files, FileText, FileCode2 } from "lucide-react";
import { folder, raster, type OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { lazy, Suspense, useRef, useState } from "react";
import { Still } from "../features/files/index.ts";
import type { RunOutputRecord as Output } from "../types.ts";
import { outputRuns, presentRun } from "../utils/outputCollections.ts";
import { OutputCard } from "./OutputCard.tsx";

const RunFilesPanel = lazy(() => import("./RunFilesPanel.tsx").then(m => ({ default: m.RunFilesPanel })));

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
  return (
    <Still output={file} alt="" className="h-11 w-7 rounded-md object-cover object-top hairline sm:h-12 sm:w-8">
      <Files aria-hidden className="h-6 w-6" />
    </Still>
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
        <RunFilesPanel drawn={files} totals={totals} label={pending ? "Detected paths" : label} trigger={() => trigger.current} close={() => setOpen(false)}>
          {(all, show) => all.map((file, i) => (
            <div key={file.relPath}>
              {(!i || folder(file) !== folder(all[i - 1]!)) && (folder(file) || i > 0) &&
                <h3 className="break-all py-2 text-meta font-medium text-fg-2">{folder(file) || "Top level"}</h3>}
              {file.generating
                ? <p className="break-all text-ui text-fg">{file.filename}</p>
                : <OutputCard compact output={file} onOpen={show} />}
            </div>
          ))}
        </RunFilesPanel>
      </Suspense>}
    </>
  );
}
