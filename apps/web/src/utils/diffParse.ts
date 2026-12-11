/**
 * Unified diff → files → hunks → lines, for the Changes review (ADR 0048 D3, report 5.4).
 * Handles `git diff` output, including renames, binary notes, "\ No newline" markers and the
 * hub's synthetic new-file diffs for untracked files.
 */

export type DiffLineKind = "add" | "del" | "ctx" | "note";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** 1-based line numbers; null on the side the line doesn't exist. */
  oldNo: number | null;
  newNo: number | null;
}

export interface DiffHunk {
  /** Position in its file, 0-based; the server finds the same hunk by index and header. */
  index: number;
  header: string;
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
  additions: number;
  deletions: number;
}

export interface DiffFile {
  path: string;
  oldPath: string | null;
  isNew: boolean;
  isDeleted: boolean;
  isBinary: boolean;
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  /** A short stable fingerprint of the file's diff text, so "Viewed" resets when it changes. */
  fingerprint: string;
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function unquote(p: string): string {
  if (p.startsWith('"') && p.endsWith('"')) {
    try {
      return JSON.parse(p) as string;
    } catch {
      return p.slice(1, -1);
    }
  }
  return p;
}

function stripPrefix(p: string): string {
  const u = unquote(p.trim());
  return u.replace(/^[ab]\//, "");
}

/** FNV-1a over the text, base 36: cheap and stable across reloads. */
export function fingerprintText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  const raw: string[][] = [];
  let current: string[] | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = [line];
      raw.push(current);
    } else if (current) {
      current.push(line);
    }
  }

  for (const chunk of raw) {
    const head = chunk[0]!;
    const m = /^diff --git (".*?"|\S+) (".*?"|\S+)$/.exec(head);
    let path = m ? stripPrefix(m[2]!) : head.slice("diff --git ".length);
    let oldPath: string | null = m ? stripPrefix(m[1]!) : null;
    let isNew = false;
    let isDeleted = false;
    let isBinary = false;
    const hunks: DiffHunk[] = [];
    let hunk: DiffHunk | null = null;
    let oldNo = 0;
    let newNo = 0;

    for (let i = 1; i < chunk.length; i += 1) {
      const line = chunk[i]!;
      if (!hunk) {
        if (line.startsWith("new file mode")) isNew = true;
        else if (line.startsWith("deleted file mode")) isDeleted = true;
        else if (line.startsWith("rename from ")) oldPath = line.slice("rename from ".length);
        else if (line.startsWith("rename to ")) path = line.slice("rename to ".length);
        else if (line.startsWith("Binary files")) isBinary = true;
        else if (line.startsWith("+++ ") && !line.startsWith("+++ /dev/null")) path = stripPrefix(line.slice(4));
      }
      const hm = HUNK_RE.exec(line);
      if (hm) {
        oldNo = Number(hm[1]);
        newNo = Number(hm[3]);
        hunk = { index: hunks.length, header: line, oldStart: oldNo, newStart: newNo, lines: [], additions: 0, deletions: 0 };
        hunks.push(hunk);
        continue;
      }
      if (!hunk) continue;
      if (line.startsWith("+")) {
        hunk.lines.push({ kind: "add", text: line.slice(1), oldNo: null, newNo: newNo++ });
        hunk.additions += 1;
      } else if (line.startsWith("-")) {
        hunk.lines.push({ kind: "del", text: line.slice(1), oldNo: oldNo++, newNo: null });
        hunk.deletions += 1;
      } else if (line.startsWith(" ")) {
        hunk.lines.push({ kind: "ctx", text: line.slice(1), oldNo: oldNo++, newNo: newNo++ });
      } else if (line.startsWith("\\")) {
        hunk.lines.push({ kind: "note", text: line, oldNo: null, newNo: null });
      }
      // A blank line at the very end of the chunk is the split's artefact; skip it.
    }

    files.push({
      path,
      oldPath: oldPath && oldPath !== path ? oldPath : null,
      isNew,
      isDeleted,
      isBinary,
      hunks,
      additions: hunks.reduce((a, h) => a + h.additions, 0),
      deletions: hunks.reduce((a, h) => a + h.deletions, 0),
      fingerprint: fingerprintText(chunk.join("\n"))
    });
  }
  return files;
}

export interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

/**
 * Side-by-side rows for one hunk: context on both sides, and each run of deletions paired
 * line by line with the additions that follow it.
 */
export function splitRows(hunk: DiffHunk): SplitRow[] {
  const rows: SplitRow[] = [];
  const lines = hunk.lines;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.kind === "ctx" || line.kind === "note") {
      rows.push({ left: line, right: line });
      i += 1;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i]!.kind === "del") dels.push(lines[i++]!);
    while (i < lines.length && lines[i]!.kind === "add") adds.push(lines[i++]!);
    for (let k = 0; k < Math.max(dels.length, adds.length); k += 1) {
      rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return rows;
}
