import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { Block, type BlockProps } from "streamdown";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import { outputRuns, safePath } from "../../utils/outputCollections.ts";
import { FileName } from "./FileName.tsx";
import { markFileNames } from "./fileNames.ts";
import { Figure, ReportStart } from "./Figure.tsx";
import { InReplyContext, type InReply } from "./filesContext.ts";
import { liveRow, type LiveRow } from "./liveRow.ts";
import { END, placeFiles, type Placement } from "./placement.ts";
import { Queue } from "./Queue.tsx";
import { EndOfRow } from "./Running.tsx";
import { LastLine } from "./Wall.tsx";

/** Always the same list, so the names of a streaming reply are not drawn again for every word. */
const NONE: Placement[] = [];

/** What is drawn at one place, after the words there. */
function Drawn({ placed, at }: { placed: Placement[]; at: number }) {
  return placed.map((p) => {
    if (p.draw === "report" && p.at === at) return <ReportStart key={p.file.id} file={p.file} />;
    // Another file or another version is another figure, with a box of its own.
    if (p.draw === "figure" && p.at === at) return <Figure key={p.files.map((f) => `${f.id}.${f.version ?? 0}`).join()} files={p.files} shape={p.shape} />;
    return null;
  });
}

/** One block of a reply, and the files whose first words it is. A list of prompts is its queue. */
function ReplyBlock(props: BlockProps) {
  const placed = useContext(InReplyContext)?.placed ?? [];
  const queue = placed.find((p) => p.draw === "queue" && p.at === props.index);
  return (
    <>
      {queue?.draw === "queue" ? <Queue items={queue.items} first={queue.first} /> : <Block {...props} />}
      <Drawn placed={placed} at={props.index} />
    </>
  );
}

function MarkedName(props: { "data-path"?: string; "data-label"?: string; "data-after"?: string; children?: ReactNode }) {
  return <FileName path={props["data-path"] ?? ""} label={props["data-label"] ?? ""} after={props["data-after"] ?? ""}>{props.children}</FileName>;
}

/** What `Markdown` needs to draw files in the words. Handed to it, so it knows nothing of files. */
export const FILES_IN_WORDS = { plugin: markFileNames, components: { "hub-file": MarkedName }, Block: ReplyBlock };

/** Gives a reply its files. Off, it is only its children. */
export function FilesInReply({ on, text, outputs, totals, live, open, openPath, children }: {
  on: boolean; text: string; outputs: Output[]; totals?: OutputTotals; live: boolean;
  open: InReply["open"]; openPath?: (relPath: string, absPath: string) => void; children: ReactNode;
}) {
  const files = useMemo(() => (on ? outputRuns(outputs, live).flatMap((run) => run.outputs) : []), [on, outputs, live]);
  const placed = useMemo(() => (on && !live ? placeFiles({ text, files, totals }) : NONE), [on, live, text, files, totals]);
  // The picture starts to move under the finger, so the first tap must not wait for the stage.
  const some = files.length > 0;
  useEffect(() => {
    if (some && matchMedia("(hover: none)").matches) void import("./Stage.tsx").catch(() => undefined);
  }, [some]);
  const rowRef = useRef<HTMLDivElement>(null);
  const lastRow = useRef<LiveRow | null>(null);
  const seen = useMemo(() => (on && live ? liveRow({ files: outputs.filter((o) => safePath(o.relPath)), totals }) : null), [on, live, outputs, totals]);
  // The saved files come a moment before the end. Until then the row stays as it was.
  if (seen || !live) lastRow.current = seen;
  const row = lastRow.current;
  const value = useMemo<InReply | null>(
    () => (on ? { files, totals, live, placed, row, rowRef, open, openPath: (path) => openPath?.(path, path) } : null),
    [on, files, totals, live, placed, row, open, openPath]
  );
  return <InReplyContext.Provider value={value}><EndOfRow live={live} row={rowRef}>{children}</EndOfRow></InReplyContext.Provider>;
}

/** After the last word: up to three unnamed pictures, and the line for everything else. */
export function FilesAfterWords() {
  const reply = useContext(InReplyContext);
  if (!reply?.placed.length) return null;
  const rest = reply.placed.find((p) => p.draw === "rest");
  return (
    <>
      <Drawn placed={reply.placed} at={END} />
      {rest?.draw === "rest" && <LastLine files={reply.files} totals={reply.totals} saved={rest.saved} total={rest.total} kinds={rest.kinds} />}
    </>
  );
}
