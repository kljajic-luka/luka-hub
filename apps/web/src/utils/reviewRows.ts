/**
 * What the review draws and how much of it (ADR 0058, slice 4): a large file's lines are cut into
 * blocks, and only the blocks near the screen exist in the page.
 */
import type { DiffHunk, DiffLine } from "./diffParse.ts";

/** Lines in one block. Small enough to draw within a frame, large enough to keep blocks few. */
export const BLOCK_LINES = 80;
/** A file up to this many lines is drawn whole. */
export const WHOLE_LINES = 240;
/** A longer line is cut, with a button that shows the rest: wrapping it costs a whole frame or more. */
export const LONG_LINE = 4000;

/** Part of one hunk. Only the first part carries the hunk's header and actions. */
export interface Segment {
  hunk: DiffHunk;
  rows: DiffLine[];
  first: boolean;
}
export interface Block {
  index: number;
  segments: Segment[];
  lines: number;
}

export function blocksOf(hunks: readonly DiffHunk[], size = BLOCK_LINES): Block[] {
  const blocks: Block[] = [];
  let block: Block = { index: 0, segments: [], lines: 0 };
  const next = () => {
    if (block.segments.length) blocks.push(block);
    block = { index: blocks.length, segments: [], lines: 0 };
  };
  for (const hunk of hunks) {
    const rows = hunk.lines;
    for (let from = 0; from === 0 || from < rows.length;) {
      // A header never sits alone at the end of a block.
      if (block.lines > size - 4) next();
      const to = Math.min(rows.length, from + size - block.lines);
      block.segments.push({ hunk, rows: rows.slice(from, to), first: from === 0 });
      // A header takes about the room of a line, so many tiny hunks stay bounded too.
      block.lines += to - from + (from === 0 ? 1 : 0);
      if (to >= rows.length) break;
      from = to;
    }
  }
  next();
  return blocks;
}

export interface LineMetrics {
  lineHeight: number;
  headerHeight: number;
  /** Characters that fit on one row. */
  columns: number;
}
const rowsFor = (text: string | undefined, columns: number) => Math.max(1, Math.ceil(Math.min(text?.length ?? 0, LONG_LINE) / Math.max(8, columns)));

/** The height of a block that was never drawn. Once drawn, its measured height is used instead. */
export function estimateHeight(block: Block, m: LineMetrics): number {
  let height = 0;
  for (const s of block.segments) {
    if (s.first) height += m.headerHeight;
    for (const row of s.rows) height += rowsFor(row.text, m.columns) * m.lineHeight;
  }
  return Math.round(height);
}

/** The row to return to: the same one, else the closest one after it, else the closest before. */
export function nearestKey(before: readonly string[], key: string, now: ReadonlySet<string>): string | null {
  if (now.has(key)) return key;
  const at = before.indexOf(key);
  if (at < 0) return null;
  for (let step = 1; step < before.length; step++) {
    const after = before[at + step];
    if (after !== undefined && now.has(after)) return after;
    const prior = before[at - step];
    if (prior !== undefined && now.has(prior)) return prior;
  }
  return null;
}

/** What VoiceOver says instead of "@@ -10,7 +10,9 @@". */
export function hunkLabel(hunk: DiffHunk): string {
  let last = 0;
  for (const l of hunk.lines) last = l.newNo ?? l.oldNo ?? last;
  const first = hunk.lines[0] ? hunk.lines[0].newNo ?? hunk.lines[0].oldNo ?? 0 : hunk.newStart;
  const count = (n: number, word: string) => (n ? `, ${n} ${word}` : "");
  return `Lines ${first} to ${Math.max(first, last)}${count(hunk.additions, "added")}${count(hunk.deletions, "removed")}`;
}

const STATUS_WORDS: Record<string, string> = { A: "Added", M: "Modified", D: "Deleted", R: "Renamed", C: "Copied", T: "Type changed", U: "Conflict", "?": "New" };
export const statusWord = (status?: string | null) => (status ? STATUS_WORDS[status[0]!] ?? "Changed" : "Changed");
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A file the hub did not read, because it is protected or too large. Its counts are unknown, not zero. */
export const isUnread = (row: { label?: string | null }) => row.label === "Protected" || row.label === "Too large";
/** A total over these files leaves some out, and has to say so. */
export const isPartial = (files: readonly { label?: string | null }[]) => files.some(isUnread);
/** Nothing counted and something skipped: then "+0 −0" would be made up. */
export const countsKnown = (additions: number, deletions: number, partial: boolean) => !partial || additions > 0 || deletions > 0;
export function totalsText(files: readonly { label?: string | null }[], additions: number, deletions: number): string {
  const partial = isPartial(files);
  return countsKnown(additions, deletions, partial) ? `+${additions} −${deletions}${partial ? ", partial" : ""}` : "not counted";
}

/** A whole row in words: status, path, counts. */
export function rowLabel(f: { path: string; oldPath?: string | null; row: { status?: string | null; label?: string | null; uncertain?: boolean }; additions: number; deletions: number }): string {
  const word = f.row.uncertain ? "May have changed" : statusWord(f.row.status);
  const what = f.row.label === word ? "no text changes" : f.row.label ?? `${plural(f.additions, "addition")}, ${plural(f.deletions, "deletion")}`;
  return `${word} ${f.oldPath ? `${f.oldPath} to ` : ""}${f.path}, ${what}`;
}

export function totalsLabel(v: { files: readonly { label?: string | null }[]; totalAdditions: number; totalDeletions: number }): string {
  const unread = v.files.filter(isUnread).length;
  return [plural(v.files.length, "file"),
    ...(countsKnown(v.totalAdditions, v.totalDeletions, unread > 0) ? [plural(v.totalAdditions, "addition"), plural(v.totalDeletions, "deletion")] : []),
    ...(unread ? [`partial, ${plural(unread, "file")} not counted`] : [])].join(", ");
}

/** Zero-based index of the first added or removed line across hunks, or -1 if none (F50). */
export function firstChangeLineIndex(hunks: readonly DiffHunk[]): number {
  let index = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "add" || line.kind === "del") return index;
      index += 1;
    }
  }
  return -1;
}
