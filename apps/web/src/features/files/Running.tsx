import { outputFamily } from "@luka-ai-hub/core/runOutputs";
import { Component, useContext, useRef, type ReactNode, type RefObject } from "react";
import { getOutputStillUrl } from "../../shared/api/outputs.ts";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import { Tile } from "./Figure.tsx";
import { FAMILY } from "./families.ts";
import { InReplyContext } from "./filesContext.ts";
import { landInReply, leaveRow, type LeftRow } from "./flight.ts";
import { rowWords, type RowBox } from "./liveRow.ts";

/** Every box of the row has the same shape, so a file needs no size to have its place. */
const SAME = { ratio: 4 / 3 };

function Picture({ file, open }: { file: Output; open: (file: Output, button: HTMLButtonElement) => void }) {
  // A new version of a design has no poster for a moment. Until then the last one stays.
  const drawn = useRef(file);
  if (file.still === false || getOutputStillUrl(file)) drawn.current = file;
  // Loaded also past the edge of the row, so it is there when it moves into the reply.
  return <Tile file={file} picture={drawn.current} loading="eager" box={SAME} onOpen={open} />;
}

function Box({ box, open }: { box: RowBox; open: (file: Output, button: HTMLButtonElement) => void }) {
  const { file, words } = box;
  return (
    <figure className="file-figure-item">
      {file && !file.generating ? <Picture file={file} open={open} />
        : words ? <div className="file-tile file-row-count">{words.split(", ").map((line) => <span key={line}>{line}</span>)}</div>
        : <div role="img" aria-label={file ? `${file.title}, ${FAMILY[outputFamily(file)]}, not ready yet` : "Other files, not ready yet"} className="file-tile" />}
      <figcaption aria-hidden className="file-caption">{file?.title ?? box.title ?? "\u00a0"}</figcaption>
    </figure>
  );
}

/**
 * The files of a reply that is still written (ADR 0082 slice 05): one row under the words, as
 * high with its first file as with its last. At the end each picture moves into the reply.
 */
export function FilesWhileRunning() {
  const reply = useContext(InReplyContext);
  if (!reply?.row) return null;
  return (
    <div data-files-live ref={reply.rowRef} role="group" aria-label={rowWords(reply.row)} className="file-figure">
      <div className="file-figure-row no-scrollbar">
        {reply.row.boxes.map((box) => <Box key={box.key} box={box} open={reply.open} />)}
      </div>
    </div>
  );
}

/**
 * Sees the last frame of the row and the first one without it. Only a class is asked before the
 * page changes, and by then the words of the finished reply have not moved anything yet.
 */
export class EndOfRow extends Component<{ live: boolean; row: RefObject<HTMLDivElement | null>; children: ReactNode }> {
  private landed?: () => void;

  override getSnapshotBeforeUpdate(before: { live: boolean }): LeftRow | null {
    const row = this.props.row.current;
    return before.live && !this.props.live && row ? leaveRow(row) : null;
  }

  override componentDidUpdate(_props: unknown, _state: unknown, left: LeftRow | null): void {
    if (left) this.landed = landInReply(left);
    else this.landed?.();
  }

  override render() {
    return this.props.children;
  }
}
