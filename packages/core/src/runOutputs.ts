/** The page size at which the hub draws the poster of a design (ADR 0082). Its record has no size. */
export const POSTER_SIZE = { width: 1280, height: 800 };

/**
 * What the hub and the page both need to know about the files a run saved (ADR 0076, 0082):
 * their order, and which ones a reply draws. Pure, so the server can decide what a message
 * keeps and the page draws the same thing.
 */
export interface OutputFile {
  id: string;
  relPath: string;
  filename: string;
  kind: "image" | "mockup" | "report" | "file";
  mimeType: string;
  messageId: string | null;
  previewText: string | null;
}

export type OutputView = "visual" | "designs" | "images" | "files";

/** Kept with a reply that draws only some of its run's files. The rest load by run. */
export interface OutputTotals {
  runId: string;
  /** Files with a saved record. Each of them opens. */
  saved: number;
  /** Files the run left in its folder. More than `saved` when the safety limit applied. */
  found: number;
  /** Ids of the files drawn on their own, above the collection. */
  direct: string[];
  view: OutputView;
  /** The run still works: `saved` counts the files that are ready so far. */
  live?: true;
  /** Set with the switch `filesInReply`: the unnamed pictures the reply draws at its end. */
  atEnd?: string[];
  /** The same: all saved files by family. While the run works, those that are ready so far. */
  kinds?: FamilyCounts;
  /** The words name more files than a reply keeps, so one that is not here may still exist. */
  cut?: true;
}

/** What a file is to the reader, by the order the last line counts them in. */
export type OutputFamily = "design" | "picture" | "clip" | "document" | "other";
export type FamilyCounts = Partial<Record<OutputFamily, number>>;

export function outputFamily({ kind, mimeType }: Pick<OutputFile, "kind" | "mimeType">): OutputFamily {
  if (kind === "mockup") return "design";
  if (kind === "image") return "picture";
  if (kind === "report" || mimeType === "application/pdf") return "document";
  return mimeType.startsWith("video/") ? "clip" : "other";
}

export function countFamilies(files: Array<Pick<OutputFile, "kind" | "mimeType">>): FamilyCounts {
  const counts: FamilyCounts = {};
  for (const file of files) {
    const family = outputFamily(file);
    counts[family] = (counts[family] ?? 0) + 1;
  }
  return counts;
}

/** What a turn hands to its message, its events and its answer. */
export interface ReplyOutputs<T> {
  outputs: T[];
  outputTotals?: OutputTotals;
}

/** A reply of up to this many files keeps them all, so its list opens without a request. */
export const MAX_REPLY_OUTPUTS = 50;
const STRIP_PICTURES = 3;
/** A running reply has a box for this many pictures and designs. The others are counted. */
export const ROW_PICTURES = 12;

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** The top folder's files first, then folder by folder, names in natural order (2 before 10). */
export function compareOutputPaths(a: string, b: string): number {
  const left = a.split("/");
  const right = b.split("/");
  for (let i = 0; ; i++) {
    const leftIsFile = i === left.length - 1;
    const rightIsFile = i === right.length - 1;
    if (leftIsFile !== rightIsFile) return leftIsFile ? -1 : 1;
    const [x, y] = [left[i]!, right[i]!];
    const order = natural.compare(x, y) || (x < y ? -1 : x > y ? 1 : 0);
    if (order || leftIsFile) return order;
  }
}

export function raster(file: Pick<OutputFile, "kind" | "mimeType">): boolean {
  return file.kind === "image" && /^image\/(png|jpeg|webp)$/i.test(file.mimeType);
}

export function folder(file: Pick<OutputFile, "relPath">): string {
  return file.relPath.slice(0, Math.max(0, file.relPath.lastIndexOf("/")));
}

// The index classifies by extension. Only a manifest AND sibling capture variants
// establish visual evidence. Never classify every JSON report as a deliverable.
function evidence<T extends OutputFile>(files: T[]): Set<T> {
  const logs = new Set(files.filter(f => f.filename === "shots.json").map(folder));
  const captures = files.filter(f => logs.has(folder(f)) && raster(f) &&
    /[-_]\d+[-_](light|dark)(?:[-_]reduced)?\.[^.]+$/i.test(f.filename));
  const dirs = new Set(captures.map(folder));
  return new Set([...captures, ...files.filter(f => f.filename === "shots.json" && dirs.has(folder(f)))]);
}

function deliverable(file: OutputFile, artifacts: string[]): boolean {
  if (artifacts.includes(file.relPath) || artifacts.includes(file.id)) return true;
  // An indexed HTML mock associated with the reply, or a titled Markdown report.
  if (file.kind === "mockup") return Boolean(file.messageId) && file.mimeType.startsWith("text/html");
  return file.kind === "report" && file.mimeType.startsWith("text/markdown") && /^#\s+\S/m.test(file.previewText ?? "");
}

/** Up to three results stand on their own; everything else is one collection. */
export function partitionOutputs<T extends OutputFile>(files: T[], artifacts: string[] = []): {
  direct: T[]; collection: T[]; view: OutputView;
} {
  const checks = evidence(files);
  const results = files.filter(f => !checks.has(f) && deliverable(f, artifacts));
  const direct = results.length <= 3 ? results : [];
  const collection = files.filter(f => !direct.includes(f));
  const view = checks.size > 0 && checks.size === collection.length ? "visual"
    : collection.length > 3 && collection.every(f => f.kind === "mockup" && deliverable(f, artifacts)) ? "designs"
    : collection.length > 0 && collection.every(f => f.kind === "image") ? "images" : "files";
  return { direct, collection, view };
}

/** Up to three pictures and designs a reply never names. Visual evidence is not among them. */
export function unnamedPictures<T extends OutputFile>(files: T[], named: Set<T>): T[] {
  const checks = evidence(files);
  return files.filter(f => (f.kind === "image" || f.kind === "mockup") && !named.has(f) && !checks.has(f)).slice(0, STRIP_PICTURES);
}

/**
 * What the row of a running reply stands on: its pictures and designs in the order they started,
 * and the first of the files it only counts, which says where the count stands. The hub always
 * names these, so the row is the same for a page that comes later (ADR 0082 slice 05).
 */
export function rowFiles<T extends { kind: OutputFile["kind"]; started?: number }>(files: T[]): { pictures: T[]; counted: T | undefined } {
  const inOrder = files.filter(f => f.started !== undefined).sort((a, b) => a.started! - b.started!);
  const pictures = inOrder.filter(f => f.kind === "image" || f.kind === "mockup").slice(0, ROW_PICTURES);
  return { pictures, counted: inOrder.find(f => !pictures.includes(f)) };
}

/** The words as a file's name is written in them: without escapes, `%20` as a space. */
function plainWords(words: string): string {
  return words.replace(/\\(?=[!-/:-@[-`{-~])/g, "").replace(/(?:%[0-9a-f]{2})+/gi, (hex) => {
    try {
      return decodeURIComponent(hex);
    } catch {
      return hex;
    }
  });
}

/**
 * The files whose name stands in the words. It may take one too many, never one too few: the
 * page reads the links themselves and decides. When they do not all fit, those with a link by
 * path are kept first.
 */
function inWords<T extends OutputFile>(files: T[], words: string): { all: Set<T>; kept: T[]; cut: boolean } {
  const text = plainWords(words);
  const all = files.filter(f => text.includes(f.filename));
  const cut = all.length > MAX_REPLY_OUTPUTS;
  const kept = cut ? all.filter(f => text.includes(`outputs/${f.relPath}`)).slice(0, MAX_REPLY_OUTPUTS) : all;
  return { all: new Set(all), kept, cut };
}

/**
 * What a reply keeps of its run's files (ADR 0082 decision 6): all of a small run, or the ones
 * it draws and the real totals. `found` counts every file the run left, saved or not. `words` is
 * the reply's text, given with the switch `filesInReply`: then the files it names are kept too.
 */
export function replyOutputs<T extends OutputFile>(
  runId: string, records: T[], found: number, artifacts: string[] = [], words?: string
): ReplyOutputs<T> {
  if (records.length <= MAX_REPLY_OUTPUTS && found <= records.length) return { outputs: records };
  const { direct, collection, view } = partitionOutputs(records, artifacts);
  const card = [...direct, ...collection.filter(raster).slice(0, STRIP_PICTURES)];
  const outputTotals: OutputTotals = { runId, saved: records.length, found, direct: direct.map(f => f.id), view };
  if (words === undefined) return { outputs: card, outputTotals };
  const { all, kept, cut } = inWords(records, words);
  const atEnd = unnamedPictures(records, all);
  const drawn = new Set([...card, ...kept, ...atEnd]);
  return {
    outputs: records.filter(f => drawn.has(f)),
    outputTotals: { ...outputTotals, atEnd: atEnd.map(f => f.id), kinds: countFamilies(records), ...(cut ? { cut } : {}) }
  };
}
