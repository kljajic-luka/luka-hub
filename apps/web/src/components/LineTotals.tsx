import { countsKnown } from "../utils/reviewRows.ts";

/** "+84 −21", and "partial" when a file in the total was not read. Never a zero nobody counted. */
export function LineTotals({ additions, deletions, partial, className = "" }: { additions: number; deletions: number; partial: boolean; className?: string }) {
  return <>
    {countsKnown(additions, deletions, partial) && <>
      <span className={`${className} text-diff-add-fg`.trim()}>+{additions}</span>{" "}
      <span className={`${className} text-diff-del-fg`.trim()}>−{deletions}</span>
    </>}
    {partial && <span className="text-caption text-fg-3" data-partial=""> {countsKnown(additions, deletions, partial) ? "partial" : "not counted"}</span>}
  </>;
}
