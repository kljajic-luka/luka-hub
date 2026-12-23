import { outputFamily } from "@luka-ai-hub/core/runOutputs";
import { useContext, useState, type CSSProperties } from "react";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import { FileIcon } from "./FileName.tsx";
import { FAMILY } from "./families.ts";
import { InReplyContext, OpenFileContext } from "./filesContext.ts";
import { boxesOf, type Box } from "./shape.ts";
import { Still } from "./Still.tsx";

/**
 * A picture on a surface with a quiet tint of its own colour. Its box never waits for it.
 * `picture`: the version to draw, when the file's own is not there yet.
 */
export function Tile({ file, picture = file, loading, box, onOpen }: { file: Output; picture?: Output; loading?: "eager"; box: Box; onOpen: (file: Output, button: HTMLButtonElement) => void }) {
  const open = useContext(OpenFileContext)?.id === file.id || undefined;
  const style = {
    "--ratio": box.ratio, ...(box.height ? { "--own-height": `${box.height}px` } : {}), ...(picture.tint ? { "--tint": picture.tint } : {})
  } as CSSProperties;
  const drawable = file.kind === "image" || (Boolean(picture.version) && picture.still !== false);
  const title = <span className="file-tile-title"><FileIcon file={file} className="h-5 w-5" />{file.title}</span>;
  return (
    <button type="button" data-file-tile={file.relPath} aria-current={open} aria-label={`Open ${file.title}, ${FAMILY[outputFamily(file)]}`} style={style}
      onClick={(event) => onOpen(file, event.currentTarget)} className="file-tile">
      {drawable ? <Still output={picture} alt="" loading={loading} className="file-tile-picture">{title}</Still> : title}
    </button>
  );
}

const folderOf = (file: Output) => file.relPath.split("/").slice(0, -1).join("/");

/** Rule 2: one large, two or three in a row, four or more in a strip that scrolls sideways. */
export function Figure({ files, shape }: { files: Output[]; shape: "one" | "row" | "strip" }) {
  const reply = useContext(InReplyContext);
  // A size that arrives later is for the next time the reply is drawn, never for this one.
  const [boxes] = useState(() => boxesOf(files, shape));
  const twice = (file: Output) => files.some((other) => other !== file && other.title === file.title) && folderOf(file);
  return (
    <div data-file-figure={shape} role={files.length > 1 ? "group" : undefined} aria-label={files.length > 1 ? `${files.length} files` : undefined} className="file-figure">
      <div className="file-figure-row no-scrollbar">
        {files.map((file, i) => (
          <figure key={file.id} className="file-figure-item" style={{ "--ratio": boxes[i]!.ratio } as CSSProperties}>
            <Tile file={file} box={boxes[i]!} onOpen={(f, button) => reply?.open(f, button)} />
            <figcaption aria-hidden className="file-caption">{file.title}{twice(file) && <span className="text-fg-3"> · {twice(file)}</span>}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

/** Rule 4: a report that is alone shows its title and first lines. */
export function ReportStart({ file }: { file: Output }) {
  const reply = useContext(InReplyContext);
  const lines = (file.previewText ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const heading = /^#{1,6}\s+(.+)/.exec(lines[0] ?? "")?.[1];
  const words = (heading ? lines.slice(1) : lines).join(" ").replace(/[#*_`>|]+|\]\([^)]*\)|\[/g, "").replace(/\s+/g, " ").trim();
  return (
    <button type="button" data-file-report={file.relPath} aria-label={`Open ${heading ?? file.title}, document`} onClick={(event) => reply?.open(file, event.currentTarget)} className="file-report">
      <FileIcon file={file} className="mt-0.5 h-4 w-4 shrink-0 text-fg-3" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-title font-semibold text-fg">{heading?.replace(/[*_`]/g, "") ?? file.title}</span>
        {words && <span className="mt-1 line-clamp-3 text-ui leading-[1.55] text-fg-2">{words}</span>}
      </span>
    </button>
  );
}
