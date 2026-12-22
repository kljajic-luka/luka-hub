import { countFamilies, rowFiles, type FamilyCounts } from "@luka-ai-hub/core/runOutputs";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import { counted as inWords, FAMILIES, number } from "./families.ts";
import type { ReplyFiles } from "./placement.ts";

/** One box of the row: a picture or design, or the count of everything else. */
export interface RowBox {
  key: string;
  file?: Output;
  /** What is counted and ready. Empty: something is on its way. */
  words?: string;
  /** Its name, when only one file is counted. */
  title?: string;
}
export interface LiveRow {
  boxes: RowBox[];
  ready: number;
  found: number;
}

/**
 * The files of a running reply (ADR 0082 slice 05), from the hub's last snapshot alone: a page
 * that reconnects or comes later draws the same row. Null: no file yet, or the saved files of a
 * run that is over.
 */
export function liveRow({ files, totals }: ReplyFiles): LiveRow | null {
  const { pictures, counted } = rowFiles(files);
  const boxes: RowBox[] = pictures.map((file) => ({ key: file.relPath, file }));
  if (!boxes.length && !counted) return null;
  const ready = files.filter((file) => !file.generating);
  if (counted) {
    const kinds = totals?.kinds ?? countFamilies(ready);
    const shown = countFamilies(pictures.filter((file) => !file.generating));
    const rest: FamilyCounts = {};
    for (const family of FAMILIES) rest[family] = (kinds[family] ?? 0) - (shown[family] ?? 0);
    const more = (family: string) => (family === "picture" || family === "design" ? "more " : "");
    const words = FAMILIES.flatMap((family) => (rest[family]! > 0 ? [inWords(rest[family]!, family, more(family))] : [])).join(", ");
    const only = !totals && files.length === pictures.length + 1;
    // It stands where the first of its files started, so nothing after it moves.
    boxes.splice(pictures.filter((file) => file.started! < counted.started!).length, 0, { key: "counted", words, ...(only ? { title: counted.title } : {}) });
  }
  return { boxes, ready: totals?.saved ?? ready.length, found: totals?.found ?? files.length };
}

/** What VoiceOver says for the whole row. It counts, and never reads out each file. */
export function rowWords({ ready, found }: Pick<LiveRow, "ready" | "found">): string {
  return `Files so far: ${number(ready)}${ready < found ? ` of ${number(found)}` : ""} ready`;
}
