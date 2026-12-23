import { countFamilies, folder, outputFamily, type FamilyCounts, type OutputFamily, type OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { ChevronRight } from "lucide-react";
import { lazy, Suspense, useContext, useRef, useState } from "react";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import { FileIcon, saysMissing } from "./FileName.tsx";
import { Tile } from "./Figure.tsx";
import { InReplyContext, OpenFileContext } from "./filesContext.ts";
import { counted, FAMILIES, FAMILY, familyWords, number } from "./families.ts";
import { boxesOf } from "./shape.ts";

const RunFilesPanel = lazy(() => import("../../components/RunFilesPanel.tsx").then((m) => ({ default: m.RunFilesPanel })));

/** "All 106 files", or with the safety limit "500 of 2,310 files". Never a number that hides one. */
export function filesLabel(saved: number, total: number): string {
  if (saved < total) return `${number(saved)} of ${number(total)} files`;
  return total === 1 ? "1 file" : `All ${number(total)} files`;
}

/** Rule 6: what the reply does not show is one line, and the wall behind it. */
export function LastLine({ files, totals, saved, total, kinds }: {
  files: Output[]; totals?: OutputTotals; saved: number; total: number; kinds: FamilyCounts;
}) {
  const [open, setOpen] = useState(false);
  const line = useRef<HTMLButtonElement>(null);
  const reply = useContext(InReplyContext);
  const stage = useContext(OpenFileContext);
  // The wall gives way to a file on the stage. Escape there brings it back, at that file.
  const left = useRef(false);
  const [at, setAt] = useState<string | null>(null);
  const show = (path: string | null) => {
    left.current = false;
    setAt(path);
    setOpen(true);
  };
  const wall = { close: () => { left.current = true; setOpen(false); }, reopen: show };
  const label = filesLabel(saved, total);
  return (
    <>
      <button type="button" ref={line} data-files-line aria-haspopup="dialog" aria-expanded={open} className="file-last-line" onClick={() => show(null)}>
        <span className="shrink-0 font-medium text-fg">{label}</span>
        <span className="min-w-0 flex-1 truncate text-fg-3">{total === 1 && files[0] ? files[0].filename : familyWords(kinds)}</span>
        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-fg-3" />
      </button>
      {open && <Suspense fallback={null}>
        <RunFilesPanel drawn={files} totals={totals} label={label} trigger={() => (left.current ? null : line.current)} at={at} close={() => setOpen(false)}>
          {(all, here) => <Wall files={all} show={stage ? (file) => reply?.open(file, line.current ?? undefined, wall) : here} />}
        </RunFilesPanel>
      </Suspense>}
    </>
  );
}

const isTile = (file: Output) => !file.missing && (file.kind === "image" || file.kind === "mockup");

/** All files of a run, folder by folder. Pictures and designs are tiles, the rest are rows. */
export function Wall({ files, show }: { files: Output[]; show: (file: Output, button: HTMLButtonElement) => void }) {
  const [family, setFamily] = useState<OutputFamily | null>(null);
  const kinds = countFamilies(files);
  const present = FAMILIES.filter((f) => kinds[f]);
  const folders = new Map<string, Output[]>();
  for (const file of files) {
    if (family && outputFamily(file) !== family) continue;
    const key = folder(file);
    folders.set(key, [...(folders.get(key) ?? []), file]);
  }
  return (
    <>
      {present.length > 1 && (
        <div role="group" aria-label="Kind of file" className="file-wall-kinds no-scrollbar">
          {[null, ...present].map((f) => (
            <button key={f ?? "all"} type="button" aria-pressed={family === f} onClick={() => setFamily(f)} className="file-wall-kind hit-44">
              {f ? counted(kinds[f]!, f) : "All"}
            </button>
          ))}
        </div>
      )}
      {[...folders].map(([name, inside]) => {
        const rows = inside.filter((file) => !isTile(file));
        return (
          <section key={name} data-file-folder={name} aria-label={name || "Top level"}>
            {(name || folders.size > 1) && <h3 className="break-all pb-2 pt-3 text-meta font-medium text-fg-2">{name || "Top level"}</h3>}
            {rows.length < inside.length && (
              <div className="file-wall-tiles">
                {inside.filter(isTile).map((file) => (
                  <div key={file.id} data-output-path={file.relPath} className="file-wall-tile">
                    <Tile file={file} box={boxesOf([file], "strip")[0]!} onOpen={show} />
                    <span aria-hidden className="file-caption">{file.title}</span>
                  </div>
                ))}
              </div>
            )}
            {rows.map((file) => (
              <button key={file.id} type="button" data-output-path={file.relPath} disabled={file.missing} aria-label={file.missing ? `${file.filename}, ${saysMissing}` : `Open ${file.filename}, ${FAMILY[outputFamily(file)]}`}
                onClick={(event) => show(file, event.currentTarget)} className="file-wall-row">
                <FileIcon file={file} className="h-4 w-4 shrink-0 text-fg-3" />
                <span className="min-w-0 flex-1 truncate">{file.missing ? <><s>{file.filename}</s> <span className="text-fg-3">{saysMissing}</span></> : file.filename}</span>
              </button>
            ))}
          </section>
        );
      })}
    </>
  );
}
