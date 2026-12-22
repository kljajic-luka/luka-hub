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
}

/** What a turn hands to its message, its events and its answer. */
export interface ReplyOutputs<T> {
  outputs: T[];
  outputTotals?: OutputTotals;
}

/** A reply of up to this many files keeps them all, so its list opens without a request. */
export const MAX_REPLY_OUTPUTS = 50;
const STRIP_PICTURES = 3;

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

/**
 * What a reply keeps of its run's files (ADR 0082 decision 6): all of a small run, or the ones
 * it draws and the real totals. `found` counts every file the run left, saved or not.
 */
export function replyOutputs<T extends OutputFile>(runId: string, records: T[], found: number, artifacts: string[] = []): ReplyOutputs<T> {
  if (records.length <= MAX_REPLY_OUTPUTS && found <= records.length) return { outputs: records };
  const { direct, collection, view } = partitionOutputs(records, artifacts);
  return {
    outputs: [...direct, ...collection.filter(raster).slice(0, STRIP_PICTURES)],
    outputTotals: { runId, saved: records.length, found, direct: direct.map(f => f.id), view }
  };
}
