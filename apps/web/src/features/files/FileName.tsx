import { outputFamily } from "@luka-ai-hub/core/runOutputs";
import { Clock, FileText, Film, Image as ImageIcon, Paperclip, PanelsTopLeft, type LucideIcon } from "lucide-react";
import { useContext, type ReactNode } from "react";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import { FAMILY } from "./families.ts";
import { InReplyContext, OpenFileContext, ThreadFilesContext } from "./filesContext.ts";
import { namedFile } from "./placement.ts";
import { Still } from "./Still.tsx";

const ICON: Record<string, LucideIcon> = { design: PanelsTopLeft, picture: ImageIcon, clip: Film, document: FileText, other: Paperclip };

export function FileIcon({ file, className }: { file: Output; className: string }) {
  const Icon = ICON[outputFamily(file)]!;
  return <Icon aria-hidden className={className} />;
}

export const saysMissing = "File unavailable";

/** The tiny picture has its place in the line before it loads, and an icon has the same one. */
function Tiny({ file }: { file: Output | null }) {
  const icon = file ? <FileIcon file={file} className="file-name-icon" /> : <FileText aria-hidden className="file-name-icon" />;
  const picture = file && (file.kind === "image" || (file.kind === "mockup" && file.version && file.still !== false));
  return <span aria-hidden className="file-name-still">{picture ? <Still output={file} alt="" className="file-name-picture">{icon}</Still> : icon}</span>;
}

/**
 * A file name in a reply is the file (ADR 0082 rule 1): a tiny picture and the name, in the line.
 * `children` is what was written, for a name that is no file of a run.
 */
export function FileName({ path, label, after, children }: { path: string; label: string; after: string; children: ReactNode }) {
  const reply = useContext(InReplyContext);
  const thread = useContext(ThreadFilesContext);
  const onStage = useContext(OpenFileContext)?.id;
  const named = reply && namedFile(path, reply);
  if (!named) return <>{children}{after}</>;
  const { target } = named;
  const file = named.file ?? thread.find((f) => f.runId === target?.runId && f.relPath === target.relPath) ?? null;
  const state = named.state === "elsewhere" && file ? (file.missing ? "missing" : "ready")
    : reply.live && !file ? "making" : named.state;
  const said = file ? `${label}, ${FAMILY[outputFamily(file)]}` : label;
  return (
    <span className="file-name-line">
      {state === "missing" ? (
        <span data-file-name="missing" className="file-name">
          <Tiny file={null} />
          <s className="file-name-text">{label}</s> <span className="file-name-note">{saysMissing}</span>
        </span>
      ) : (
        <button
          type="button"
          data-file-name={state}
          aria-label={state === "making" ? `${said}, not ready yet` : said}
          title={target?.relPath}
          aria-current={(file && file.id === onStage) || undefined}
          onClick={(event) => (file && state === "ready" ? reply.open(file, event.currentTarget) : reply.openPath(path))}
          className="file-name"
        >
          {state === "making" ? <span aria-hidden className="file-name-still"><Clock className="file-name-icon" /></span> : <Tiny file={file} />}
          <span className="file-name-text">{label}</span>
        </button>
      )}
      {after}
    </span>
  );
}
